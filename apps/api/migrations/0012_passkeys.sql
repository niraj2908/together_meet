CREATE TABLE tm.passkey_owner (
  account uuid PRIMARY KEY REFERENCES tm.password_credential ON DELETE CASCADE,
  user_handle bytea UNIQUE NOT NULL CHECK (octet_length(user_handle)=32),
  valid_after bigint NOT NULL CHECK (valid_after>0),
  CHECK (current_database()='together_meet_test')
);
-- next
CREATE TABLE tm.passkey (
  credential bytea PRIMARY KEY CHECK (octet_length(credential) BETWEEN 1 AND 1023),
  account uuid NOT NULL REFERENCES tm.passkey_owner ON DELETE CASCADE,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 5),
  UNIQUE(account,slot),
  reference uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  public_key bytea NOT NULL CHECK (octet_length(public_key) BETWEEN 32 AND 1024),
  counter bigint NOT NULL CHECK (counter BETWEEN 0 AND 4294967295),
  eligible boolean NOT NULL,
  backed boolean NOT NULL CHECK (NOT backed OR eligible),
  label text NOT NULL CHECK (char_length(label)<=32 AND label !~ '[[:cntrl:]]'),
  created bigint NOT NULL CHECK (created>0)
);
-- next
CREATE TABLE tm.passkey_attempt (
  challenge bytea PRIMARY KEY CHECK (octet_length(challenge)=32),
  browser bytea NOT NULL CHECK (octet_length(browser)=32),
  ceremony text NOT NULL CHECK (ceremony IN ('enroll','login')),
  origin text NOT NULL DEFAULT 'http://localhost:5219' CHECK (origin='http://localhost:5219'),
  rp text NOT NULL DEFAULT 'localhost' CHECK (rp='localhost'),
  issued bigint NOT NULL CHECK (issued>0),
  actor uuid REFERENCES tm.passkey_owner ON DELETE CASCADE,
  epoch bigint CHECK (epoch>0),
  ticket bytea CHECK (octet_length(ticket)=32),
  selected uuid,
  CHECK ((ceremony='enroll')=(actor IS NOT NULL)),
  CHECK ((epoch IS NOT NULL)=(actor IS NOT NULL OR selected IS NOT NULL)),
  CHECK (selected IS NULL OR (ticket IS NOT NULL AND actor IS NULL)),
  CHECK (current_database()='together_meet_test')
);
-- next
CREATE INDEX passkey_due ON tm.passkey_attempt(issued,challenge);
-- next
CREATE INDEX passkey_actor ON tm.passkey_attempt(actor) WHERE actor IS NOT NULL;
-- next
CREATE FUNCTION tm.invalidate_passkeys() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME='account' THEN
    DELETE FROM tm.passkey_attempt WHERE actor=NEW.id;
    UPDATE tm.passkey_owner SET valid_after=greatest(valid_after,tm.now_ms()) WHERE account=NEW.id;
  ELSE
    DELETE FROM tm.passkey_owner WHERE account=OLD.account;
  END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER passkey_epoch AFTER UPDATE OF session_epoch,external_blocked ON tm.account
  FOR EACH ROW EXECUTE FUNCTION tm.invalidate_passkeys();
-- next
CREATE TRIGGER passkey_password AFTER UPDATE OF salt,verifier ON tm.password_credential
  FOR EACH ROW EXECUTE FUNCTION tm.invalidate_passkeys();
-- next
CREATE TRIGGER passkey_address AFTER UPDATE OF email,verified,offline_verified ON tm.email_identity
  FOR EACH ROW EXECUTE FUNCTION tm.invalidate_passkeys();
-- next
CREATE FUNCTION tm.passkey_begin(kind text,h bytea,browser_handle bytea,expected bytea,opaque bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  u bytea;
  exclusions jsonb;
BEGIN
  IF NOT tm.external_trial() OR kind IS NULL OR kind NOT IN ('login','enroll')
    OR h IS NULL OR octet_length(h)<>32 OR browser_handle IS NULL OR octet_length(browser_handle)<>32
    OR (kind='enroll')<>(expected IS NOT NULL) OR (kind='enroll')<>(opaque IS NOT NULL)
    THEN RETURN NULL; END IF;
  IF kind='enroll' THEN
    -- Same locked, password-backed, verified trial identity as explicit provider linking.
    a:=tm.external_actor(browser_handle,expected);
    IF a.id IS NULL THEN RETURN NULL; END IF;
    SELECT coalesce(jsonb_agg(encode(credential,'hex') ORDER BY slot),'[]') INTO exclusions
      FROM tm.passkey WHERE account=a.id;
    IF jsonb_array_length(exclusions)>=5 THEN RETURN NULL; END IF;
    INSERT INTO tm.passkey_owner VALUES(a.id,opaque,tm.now_ms()) ON CONFLICT(account) DO NOTHING;
    SELECT user_handle INTO STRICT u FROM tm.passkey_owner WHERE account=a.id;
  END IF;
  INSERT INTO tm.passkey_attempt(challenge,browser,ceremony,issued,actor,epoch)
    VALUES(h,sha256(browser_handle),kind,tm.now_ms(),a.id,a.session_epoch);
  RETURN jsonb_build_object('userHandle',encode(u,'hex'),'excluded',exclusions);
END
$$;
-- next
CREATE FUNCTION tm.passkey_claim(kind text,h bytea,browser_handle bytea,t bytea,credential_id bytea,opaque bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  attempt tm.passkey_attempt;
  k tm.passkey;
  matched record;
  generation bigint;
  moment bigint;
BEGIN
  IF NOT tm.external_trial() OR octet_length(browser_handle)<>32 OR octet_length(t)<>32 THEN RETURN NULL; END IF;
  SELECT * INTO attempt FROM tm.passkey_attempt WHERE challenge=h AND browser=sha256(browser_handle)
    AND ceremony=kind AND ticket IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  moment:=tm.now_ms();
  IF t IS NULL OR moment<attempt.issued OR moment>=attempt.issued+120000 THEN
    DELETE FROM tm.passkey_attempt WHERE challenge=h;
    RETURN NULL;
  END IF;
  IF kind='login' THEN
    -- A snapshot only. Never acquire account locks in reverse order during the claim.
    SELECT p,a.session_epoch INTO matched FROM tm.passkey p
      JOIN tm.passkey_owner o USING(account) JOIN tm.account a ON a.id=p.account
      WHERE p.credential=credential_id AND o.user_handle=opaque
        AND greatest(p.created,o.valid_after)<attempt.issued AND NOT a.external_blocked;
    IF NOT FOUND THEN
      DELETE FROM tm.passkey_attempt WHERE challenge=h;
      RETURN NULL;
    END IF;
    k:=matched.p;
    generation:=matched.session_epoch;
  END IF;
  UPDATE tm.passkey_attempt SET ticket=sha256(t),selected=k.reference,epoch=coalesce(generation,epoch)
    WHERE challenge=h;
  RETURN jsonb_build_object('key',encode(k.public_key,'hex'),'counter',k.counter,'eligible',k.eligible);
END
$$;
-- next
CREATE FUNCTION tm.passkey_enroll(h bytea,t bytea,handle bytea,credential_id bytea,material bytea,
  count_value bigint,backup_eligible boolean,backup_state boolean,nickname text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  attempt tm.passkey_attempt;
  free_slot smallint;
  moment bigint;
BEGIN
  a:=tm.external_actor(handle,NULL);
  IF a.id IS NULL THEN RETURN false; END IF;
  DELETE FROM tm.passkey_attempt WHERE challenge=h AND ticket=sha256(t) AND browser=sha256(handle)
    AND actor=a.id AND epoch=a.session_epoch AND ceremony='enroll' RETURNING * INTO attempt;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT i INTO free_slot FROM generate_series(1,5) i WHERE NOT EXISTS
    (SELECT FROM tm.passkey WHERE account=a.id AND slot=i) ORDER BY i LIMIT 1;
  moment:=tm.now_ms();
  IF free_slot IS NULL OR moment<attempt.issued OR moment>=attempt.issued+120000 THEN RETURN false; END IF;
  INSERT INTO tm.passkey(credential,account,slot,public_key,counter,eligible,backed,label,created)
    VALUES(credential_id,a.id,free_slot,material,count_value,backup_eligible,backup_state,nickname,moment)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  IF tm.external_actor(handle,NULL) IS NULL OR tm.now_ms()>=attempt.issued+120000 THEN
    RAISE EXCEPTION 'expired enrollment' USING ERRCODE='TM001';
  END IF;
  RETURN true;
END
$$;
-- next
CREATE FUNCTION tm.passkey_login(h bytea,t bytea,pre bytea,handle bytea,
  count_value bigint,backup_eligible boolean,backup_state boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  k tm.passkey;
  boundary bigint;
  attempt tm.passkey_attempt;
  moment bigint;
BEGIN
  IF NOT tm.external_trial() OR handle IS NULL OR octet_length(handle)<>32 OR handle=pre
    OR count_value IS NULL OR count_value NOT BETWEEN 0 AND 4294967295
    OR backup_eligible IS NULL OR backup_state IS NULL OR (backup_state AND NOT backup_eligible)
    THEN RETURN false; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT p.account FROM tm.passkey_attempt x JOIN tm.passkey p ON p.reference=x.selected
      WHERE x.challenge=h AND x.ticket=sha256(t) AND x.browser=sha256(pre) AND x.ceremony='login') FOR UPDATE;
  IF NOT FOUND OR a.external_blocked THEN RETURN false; END IF;
  SELECT o.valid_after INTO boundary FROM tm.email_identity e JOIN tm.password_credential c USING(account)
    JOIN tm.passkey_owner o USING(account) WHERE e.account=a.id AND e.verified AND e.offline_verified AND c.profile=1
    FOR SHARE OF e,c,o;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT p.* INTO k FROM tm.passkey p JOIN tm.passkey_attempt x ON x.selected=p.reference
    WHERE p.account=a.id AND x.challenge=h AND x.ticket=sha256(t) FOR UPDATE OF p;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM tm.passkey_attempt WHERE challenge=h AND ticket=sha256(t) AND browser=sha256(pre)
    AND selected=k.reference AND ceremony='login' RETURNING * INTO attempt;
  IF NOT FOUND THEN RETURN false; END IF;
  moment:=tm.now_ms();
  IF attempt.epoch<>a.session_epoch OR greatest(boundary,k.created)>=attempt.issued
    OR moment<attempt.issued OR moment>=attempt.issued+120000
    OR NOT tm.account_allowed(a.id,a.session_epoch,moment) OR k.eligible<>backup_eligible
    OR ((count_value>0 OR k.counter>0) AND count_value<=k.counter) THEN RETURN false; END IF;
  UPDATE tm.passkey SET counter=count_value,backed=backup_state WHERE reference=k.reference;
  PERFORM tm.issue_session(a.id,handle);
  IF tm.now_ms()>=attempt.issued+120000 THEN
    RAISE EXCEPTION 'expired assertion' USING ERRCODE='TM001';
  END IF;
  RETURN true;
END
$$;
-- next
CREATE FUNCTION tm.passkey_manage(handle bytea,target uuid,expected bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  cutoff bigint;
BEGIN
  IF (target IS NULL)<>(expected IS NULL) THEN RETURN NULL; END IF;
  a:=tm.external_actor(handle,expected);
  IF a.id IS NULL THEN RETURN NULL; END IF;
  IF target IS NOT NULL THEN
    SELECT tm.session_until(s) INTO cutoff FROM tm.account_session s WHERE digest=sha256(handle);
    DELETE FROM tm.passkey WHERE account=a.id AND reference=target;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE tm.account SET session_epoch=session_epoch+1 WHERE id=a.id;
    PERFORM tm.end_sessions(a.id,NULL);
    IF tm.now_ms()>=cutoff THEN RAISE EXCEPTION 'expired removal' USING ERRCODE='TM001'; END IF;
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('reference',reference,'label',label,'created',created)
    ORDER BY created,reference),'[]') FROM tm.passkey WHERE account=a.id);
END
$$;
-- next
CREATE FUNCTION tm.clean_passkeys() RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM tm.passkey_attempt WHERE challenge IN (
    SELECT challenge FROM tm.passkey_attempt WHERE issued<=tm.now_ms()-120000
      ORDER BY issued,challenge LIMIT 16 FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.passkey_begin(text,bytea,bytea,bytea,bytea),
  tm.passkey_claim(text,bytea,bytea,bytea,bytea,bytea),
  tm.passkey_enroll(bytea,bytea,bytea,bytea,bytea,bigint,boolean,boolean,text),
  tm.passkey_login(bytea,bytea,bytea,bytea,bigint,boolean,boolean),
  tm.passkey_manage(bytea,uuid,bytea) TO tm_issuer;
