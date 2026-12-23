ALTER TABLE tm.account ADD COLUMN external_blocked boolean NOT NULL DEFAULT false;
-- next
ALTER TABLE tm.account_session ADD COLUMN federated boolean NOT NULL DEFAULT false;
-- next
CREATE TABLE tm.external_identity (
  issuer text COLLATE "C" NOT NULL CHECK (issuer IN ('https://accounts.google.com','https://github.com')),
  subject text COLLATE "C" NOT NULL CHECK (
    CASE WHEN issuer='https://github.com' THEN subject ~ '^[1-9][0-9]{0,15}$'
      ELSE subject ~ '^[!-~]{1,255}$' END),
  account uuid NOT NULL REFERENCES tm.password_credential ON DELETE CASCADE,
  valid_after bigint NOT NULL CHECK (valid_after>0),
  PRIMARY KEY(issuer,subject),
  UNIQUE(account,issuer),
  CHECK (current_database()='together_meet_test')
);
-- next
CREATE TABLE tm.external_attempt (
  state_hash bytea PRIMARY KEY CHECK (octet_length(state_hash)=32),
  issuer text COLLATE "C" NOT NULL CHECK (issuer IN ('https://accounts.google.com','https://github.com')),
  browser bytea NOT NULL CHECK (octet_length(browser)=32),
  issued bigint NOT NULL CHECK (issued>0),
  ticket bytea CHECK (octet_length(ticket)=32),
  actor bytea CHECK (octet_length(actor)=32),
  account uuid REFERENCES tm.email_identity ON DELETE CASCADE,
  generation bigint,
  CHECK ((account IS NULL)=(actor IS NULL) AND (actor IS NULL)=(generation IS NULL)),
  CHECK (actor IS NULL OR issuer='https://accounts.google.com'),
  CHECK (current_database()='together_meet_test')
);
-- next
CREATE INDEX external_expiry ON tm.external_attempt(issued,state_hash);
-- next
CREATE INDEX external_link_account ON tm.external_attempt(account) WHERE account IS NOT NULL;
-- next
CREATE FUNCTION tm.external_trial() RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT current_database()='together_meet_test' AND current_setting('transaction_isolation')='read committed'
    AND EXISTS (SELECT FROM guard.identity WHERE marker=current_setting('cluster_name')
      AND marker ~ '^together_test_[0-9a-f]{32}$')
$$;
-- next
CREATE FUNCTION tm.invalidate_external() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME='account' THEN
    DELETE FROM tm.external_attempt WHERE account=NEW.id;
    UPDATE tm.external_identity SET valid_after=greatest(valid_after,tm.now_ms()) WHERE account=NEW.id;
  ELSE
    DELETE FROM tm.external_attempt WHERE account=OLD.account;
    DELETE FROM tm.external_identity WHERE account=OLD.account;
  END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER external_generation AFTER UPDATE OF session_epoch,external_blocked ON tm.account
  FOR EACH ROW EXECUTE FUNCTION tm.invalidate_external();
-- next
CREATE TRIGGER external_password AFTER UPDATE OF verifier,salt ON tm.password_credential
  FOR EACH ROW EXECUTE FUNCTION tm.invalidate_external();
-- next
CREATE TRIGGER external_address AFTER UPDATE OF email,verified,offline_verified ON tm.email_identity
  FOR EACH ROW EXECUTE FUNCTION tm.invalidate_external();
-- next
CREATE FUNCTION tm.external_actor(handle bytea,expected bytea) RETURNS tm.account
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  a tm.account;
  s tm.account_session;
  moment bigint;
BEGIN
  IF NOT tm.external_trial() OR handle IS NULL OR octet_length(handle)<>32 THEN RETURN NULL; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR UPDATE;
  IF NOT FOUND OR a.external_blocked THEN RETURN NULL; END IF;
  PERFORM FROM tm.email_identity e JOIN tm.password_credential p USING(account)
    WHERE e.account=a.id AND e.verified AND e.offline_verified AND p.profile=1
      AND (expected IS NULL OR p.verifier=expected) FOR SHARE OF e,p;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO s FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR UPDATE;
  moment:=tm.now_ms();
  IF s.id IS NULL OR NOT tm.session_valid(s,a.session_epoch,moment)
    OR NOT tm.account_allowed(a.id,a.session_epoch,moment) THEN RETURN NULL; END IF;
  RETURN a;
END
$$;
-- next
CREATE FUNCTION tm.external_begin(provider text,h bytea,b bytea,handle bytea,expected bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
BEGIN
  IF NOT tm.external_trial() OR (handle IS NULL)<>(expected IS NULL) THEN RETURN false; END IF;
  IF handle IS NOT NULL THEN
    a:=tm.external_actor(handle,expected);
    IF a.id IS NULL OR provider<>'https://accounts.google.com' THEN RETURN false; END IF;
  END IF;
  INSERT INTO tm.external_attempt(state_hash,issuer,browser,issued,actor,account,generation)
    VALUES(h,provider,b,tm.now_ms(),sha256(handle),a.id,a.session_epoch);
  RETURN true;
END
$$;
-- next
CREATE FUNCTION tm.external_claim(provider text,h bytea,b bytea,t bytea)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  attempt tm.external_attempt;
  moment bigint;
BEGIN
  IF NOT tm.external_trial() THEN RETURN NULL; END IF;
  SELECT * INTO attempt FROM tm.external_attempt WHERE state_hash=h AND browser=b
    AND issuer=provider AND ticket IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  moment:=tm.now_ms();
  IF t IS NULL OR moment<attempt.issued OR moment>=attempt.issued+300000 THEN
    DELETE FROM tm.external_attempt WHERE state_hash=h;
    RETURN NULL;
  END IF;
  UPDATE tm.external_attempt SET ticket=sha256(t) WHERE state_hash=h;
  RETURN attempt.issued;
END
$$;
-- next
CREATE FUNCTION tm.external_finish(h bytea,t bytea,sub text,handle bytea,authenticated bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  attempt tm.external_attempt;
  a tm.account;
  moment bigint;
  linking boolean;
BEGIN
  IF NOT tm.external_trial() OR handle IS NULL OR octet_length(handle)<>32 THEN RETURN false; END IF;
  SELECT * INTO attempt FROM tm.external_attempt WHERE state_hash=h AND ticket=sha256(t);
  IF NOT FOUND THEN RETURN false; END IF;
  linking:=attempt.account IS NOT NULL;
  IF linking THEN
    a:=tm.external_actor(handle,NULL);
  ELSE
    SELECT * INTO a FROM tm.account WHERE id=(SELECT account FROM tm.external_identity
      WHERE issuer=attempt.issuer AND subject=sub) FOR UPDATE;
    PERFORM FROM tm.email_identity e JOIN tm.password_credential p USING(account)
      WHERE e.account=a.id AND e.verified AND e.offline_verified AND p.profile=1 FOR SHARE OF e,p;
    IF NOT FOUND THEN a.id:=NULL; END IF;
  END IF;
  DELETE FROM tm.external_attempt WHERE state_hash=h AND ticket=sha256(t) RETURNING * INTO attempt;
  IF NOT FOUND OR a.id IS NULL OR a.external_blocked THEN RETURN false; END IF;
  moment:=tm.now_ms();
  IF moment<attempt.issued OR moment>=attempt.issued+300000 OR NOT tm.account_allowed(a.id,a.session_epoch,moment)
    THEN RETURN false; END IF;
  IF linking THEN
    IF attempt.actor<>sha256(handle) OR a.id<>attempt.account OR a.session_epoch<>attempt.generation
      OR authenticated IS NULL OR authenticated<attempt.issued/1000 OR authenticated>moment/1000
      OR attempt.issuer<>'https://accounts.google.com' THEN RETURN false; END IF;
    INSERT INTO tm.external_identity(issuer,subject,account,valid_after)
      VALUES(attempt.issuer,sub,a.id,moment) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    IF tm.external_actor(handle,NULL) IS NULL THEN
      RAISE EXCEPTION 'late link' USING ERRCODE='TM001';
    END IF;
  ELSE
    IF NOT EXISTS(SELECT FROM tm.external_identity WHERE account=a.id AND issuer=attempt.issuer
      AND subject=sub AND valid_after<attempt.issued) THEN RETURN false; END IF;
    PERFORM tm.issue_session(a.id,handle);
    UPDATE tm.account_session SET federated=true WHERE account=a.id AND digest=sha256(handle);
  END IF;
  moment:=tm.now_ms();
  IF moment<attempt.issued OR moment>=attempt.issued+300000 THEN
    RAISE EXCEPTION 'late exchange' USING ERRCODE='TM001';
  END IF;
  RETURN true;
END
$$;
-- next
CREATE FUNCTION tm.external_links(handle bytea,provider text,expected bytea)
RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  cutoff bigint;
BEGIN
  IF (provider IS NULL)<>(expected IS NULL) THEN RETURN NULL; END IF;
  a:=tm.external_actor(handle,expected);
  IF a.id IS NULL THEN RETURN NULL; END IF;
  IF provider IS NOT NULL THEN
    SELECT tm.session_until(s) INTO cutoff FROM tm.account_session s WHERE digest=sha256(handle);
    DELETE FROM tm.external_identity WHERE account=a.id AND issuer=provider;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE tm.account SET session_epoch=session_epoch+1 WHERE id=a.id;
    PERFORM tm.end_sessions(a.id,NULL);
    IF tm.now_ms()>=cutoff THEN RAISE EXCEPTION 'late unlink' USING ERRCODE='TM001'; END IF;
  END IF;
  RETURN ARRAY(SELECT issuer FROM tm.external_identity WHERE account=a.id ORDER BY issuer);
END
$$;
-- next
CREATE FUNCTION tm.clean_external() RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM tm.external_attempt WHERE state_hash IN (
    SELECT state_hash FROM tm.external_attempt WHERE issued<=tm.now_ms()-300000
    ORDER BY issued,state_hash LIMIT 16 FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.external_begin(text,bytea,bytea,bytea,bytea),
  tm.external_claim(text,bytea,bytea,bytea),tm.external_finish(bytea,bytea,text,bytea,bigint),
  tm.external_links(bytea,text,bytea) TO tm_issuer;
-- next
CREATE OR REPLACE FUNCTION tm.session_view(s tm.account_session,moment bigint) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('account',s.account,'device',s.id,'expires',tm.session_until(s),
    'absolute',s.issued+43200000,'fresh',NOT s.federated AND moment<s.issued+300000)
$$;
-- next
ALTER FUNCTION tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)
  RENAME TO local_control;
-- next
REVOKE EXECUTE ON FUNCTION tm.local_control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid) FROM tm_runtime;
-- next
CREATE FUNCTION tm.control(op text,handle bytea,pre bytea,host_handle bytea,guest bytea,ref text,
  room_version integer,actor_revision integer,target_alias uuid,target_revision integer,k uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  external_actor boolean;
  result jsonb;
BEGIN
  external_actor:=handle IS NOT NULL AND EXISTS(SELECT FROM tm.account_session
    WHERE digest=sha256(handle) AND federated);
  IF external_actor AND op IN ('offer','accept') THEN RETURN jsonb_build_object('error','denied'); END IF;
  result:=tm.local_control(op,handle,pre,host_handle,guest,ref,room_version,actor_revision,target_alias,target_revision,k);
  IF external_actor AND result->>'kind'='snapshot' THEN
    result:=jsonb_set(result,'{offer}','false');
    result:=jsonb_set(result,'{people}',(SELECT coalesce(jsonb_agg(jsonb_set(x,'{eligible}','false')),'[]')
      FROM jsonb_array_elements(result->'people') x));
  END IF;
  RETURN result;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid) TO tm_runtime;
