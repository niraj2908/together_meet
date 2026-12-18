ALTER TABLE tm.account ADD COLUMN session_epoch bigint NOT NULL DEFAULT 1 CHECK (session_epoch>0);
-- next
CREATE TABLE tm.account_session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account uuid NOT NULL REFERENCES tm.account ON DELETE CASCADE,
  account_epoch bigint NOT NULL CHECK (account_epoch>0),
  digest bytea UNIQUE CHECK (octet_length(digest)=32),
  issued bigint NOT NULL CHECK (issued BETWEEN 0 AND 8639999956800000),
  activity bigint NOT NULL,
  observed bigint NOT NULL,
  CHECK (issued<=activity AND activity<=observed AND observed<issued+43200000)
);
-- next
CREATE INDEX account_sessions ON tm.account_session(account);
-- next
ALTER TABLE tm.device ADD COLUMN account_session uuid REFERENCES tm.account_session ON DELETE RESTRICT;
-- next
CREATE UNIQUE INDEX session_room ON tm.device(account_session,room) WHERE account_session IS NOT NULL;
-- next
CREATE FUNCTION tm.session_until(s tm.account_session) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT least(s.activity+1800000,s.issued+43200000)
$$;
-- next
CREATE FUNCTION tm.session_valid(s tm.account_session, generation bigint, moment bigint)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT s.digest IS NOT NULL AND s.account_epoch=generation AND moment>=s.observed
    AND moment<tm.session_until(s)
$$;
-- next
CREATE FUNCTION tm.check_rotation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  moment bigint:=tm.now_ms();
BEGIN
  IF moment<NEW.observed OR moment>=tm.session_until(OLD) THEN
    RAISE EXCEPTION 'session expired' USING ERRCODE='TM001';
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE CONSTRAINT TRIGGER rotation_deadline AFTER UPDATE ON tm.account_session
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.digest IS NOT NULL AND OLD.digest IS DISTINCT FROM NEW.digest)
  EXECUTE FUNCTION tm.check_rotation();
-- next
CREATE FUNCTION tm.session_view(s tm.account_session, moment bigint) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('account',s.account,'device',s.id,'expires',tm.session_until(s),
    'absolute',s.issued+43200000,'fresh',moment<s.issued+300000)
$$;
-- next
CREATE FUNCTION tm.issue_session(owner_id uuid, handle bytea) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  a tm.account;
  s tm.account_session;
  moment bigint;
BEGIN
  -- Issuance is inaccessible to the runtime. Only synthetic test fixtures
  -- exercise this boundary until a trusted identity verifier exists.
  SELECT * INTO STRICT a FROM tm.account WHERE id=owner_id FOR UPDATE;
  IF handle IS NULL OR octet_length(handle)<>32 THEN
    RAISE EXCEPTION 'invalid handle' USING ERRCODE='22023';
  END IF;
  moment:=tm.now_ms();
  INSERT INTO tm.account_session(account,account_epoch,digest,issued,activity,observed)
    VALUES(a.id,a.session_epoch,sha256(handle),moment,moment,moment) RETURNING * INTO s;
  RETURN tm.session_view(s,moment);
END
$$;
-- next
CREATE FUNCTION tm.bind_session() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  owner_id uuid;
  s tm.account_session;
  moment bigint;
BEGIN
  SELECT account INTO STRICT owner_id FROM tm.member WHERE room=NEW.room AND person=NEW.person;
  IF owner_id IS NULL AND NEW.account_session IS NULL THEN RETURN NEW; END IF;
  SELECT x.* INTO s FROM tm.account_session x JOIN tm.account a ON a.id=x.account
    WHERE x.id=NEW.account_session AND x.account=owner_id AND x.account_epoch=a.session_epoch
      AND x.digest IS NOT NULL FOR SHARE OF x;
  moment:=tm.now_ms();
  IF NOT FOUND OR moment<s.observed OR moment>=tm.session_until(s) THEN
    RAISE EXCEPTION 'invalid binding' USING ERRCODE='23514';
  END IF;
  -- Renewing an account never extends the separate room authorization.
  NEW.expires:=least(NEW.expires,tm.session_until(s));
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER bind_session BEFORE INSERT OR UPDATE OF room,person,account_session,expires ON tm.device
  FOR EACH ROW EXECUTE FUNCTION tm.bind_session();
-- next
CREATE FUNCTION tm.end_sessions(owner_id uuid, target uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  r uuid;
  moment bigint;
BEGIN
  -- Caller holds the account lock. NULL target means every device of that account.
  UPDATE tm.account_session SET digest=NULL
    WHERE account=owner_id AND (target IS NULL OR id=target) AND digest IS NOT NULL;
  PERFORM FROM tm.device d JOIN tm.account_session s ON s.id=d.account_session
    WHERE s.account=owner_id AND (target IS NULL OR s.id=target) AND NOT d.revoked
    ORDER BY d.room,d.id FOR UPDATE OF d;
  FOR r IN SELECT q.id FROM tm.room q WHERE EXISTS (
      SELECT FROM tm.device d JOIN tm.account_session s ON s.id=d.account_session
        WHERE d.room=q.id AND s.account=owner_id AND (target IS NULL OR s.id=target)
          AND NOT d.revoked)
    ORDER BY q.id FOR UPDATE OF q
  LOOP
    WITH revoked AS (
      UPDATE tm.device d SET revoked=true,epoch=epoch+1 FROM tm.account_session s
        WHERE d.room=r AND d.account_session=s.id AND s.account=owner_id
          AND (target IS NULL OR s.id=target) AND NOT d.revoked
        RETURNING d.id,d.epoch
    )
    INSERT INTO tm.invalidation SELECT r,id,'revoked',epoch FROM revoked;
    SELECT greatest(observed,tm.now_ms()) INTO moment FROM tm.room WHERE id=r;
    UPDATE tm.room SET observed=moment WHERE id=r;
    PERFORM tm.sweep(r,moment);
  END LOOP;
  DELETE FROM tm.account_session s WHERE s.account=owner_id AND s.digest IS NULL
    AND NOT EXISTS (SELECT FROM tm.device WHERE account_session=s.id);
END
$$;
-- next
CREATE FUNCTION tm.session_action(op text, handle bytea, replacement bytea, target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  s tm.account_session;
  identity_id uuid;
  owner_id uuid;
  moment bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed'
    OR op IS NULL OR op NOT IN ('lookup','renew','logout','revoke_device','revoke_all')
    OR handle IS NULL OR octet_length(handle)<>32
    OR (op='renew') IS DISTINCT FROM (replacement IS NOT NULL)
    OR (replacement IS NOT NULL AND (octet_length(replacement)<>32 OR replacement=handle))
    OR (op='revoke_device') IS DISTINCT FROM (target IS NOT NULL)
    THEN RETURN NULL; END IF;
  SELECT id,account INTO identity_id,owner_id FROM tm.account_session WHERE digest=sha256(handle);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO a FROM tm.account WHERE id=owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- A logout already in flight when rotation commits still ends this device.
  -- An old credential presented after rotation cannot resolve identity_id.
  SELECT * INTO s FROM tm.account_session WHERE id=identity_id AND account=a.id
    AND digest IS NOT NULL AND (op='logout' OR digest=sha256(handle)) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  moment:=tm.now_ms();
  IF NOT tm.session_valid(s,a.session_epoch,moment) THEN
    PERFORM tm.end_sessions(a.id,s.id);
    RETURN NULL;
  END IF;
  IF op IN ('lookup','renew') THEN
    UPDATE tm.account_session SET observed=moment,
      digest=CASE WHEN op='renew' THEN sha256(replacement) ELSE digest END,
      activity=CASE WHEN op='renew' THEN moment ELSE activity END
      WHERE id=s.id RETURNING * INTO s;
    RETURN tm.session_view(s,moment);
  END IF;
  IF op='revoke_device' THEN
    IF moment>=s.issued+300000 OR NOT EXISTS (
      SELECT FROM tm.account_session WHERE id=target AND account=a.id AND digest IS NOT NULL)
      THEN RETURN NULL; END IF;
    PERFORM tm.end_sessions(a.id,target);
  ELSIF op='logout' THEN
    PERFORM tm.end_sessions(a.id,s.id);
  ELSE
    UPDATE tm.account SET session_epoch=session_epoch+1 WHERE id=a.id;
    PERFORM tm.end_sessions(a.id,NULL);
  END IF;
  RETURN 'true'::jsonb;
END
$$;
-- next
REVOKE EXECUTE ON FUNCTION tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid) FROM tm_runtime;
-- next
ALTER FUNCTION tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid) RENAME TO apply_command;
-- next
CREATE FUNCTION tm.command(r uuid, guest_device uuid, guest_epoch integer, op text, subject uuid,
  expected integer, reference uuid, request_id uuid, handle bytea DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  d tm.device;
  a tm.account;
  s tm.account_session;
  moment bigint;
BEGIN
  -- Legacy registered devices require new trusted bindings. Never infer one
  -- from a room role or allow an unbound issuer to authorize guest redemption.
  IF EXISTS (SELECT FROM tm.device x JOIN tm.member m ON m.room=x.room AND m.person=x.person
    WHERE x.room=r AND m.account IS NOT NULL AND x.account_session IS NULL AND NOT x.revoked)
    THEN RETURN '{"code":"denied"}'; END IF;
  IF handle IS NULL THEN
    SELECT x.* INTO d FROM tm.device x JOIN tm.member m ON m.room=x.room AND m.person=x.person
      WHERE x.room=r AND x.id=guest_device AND x.epoch=guest_epoch
        AND m.account IS NULL AND x.account_session IS NULL;
    IF NOT FOUND THEN RETURN '{"code":"denied"}'; END IF;
  ELSE
    IF guest_device IS NOT NULL OR guest_epoch IS NOT NULL OR octet_length(handle)<>32
      THEN RETURN '{"code":"denied"}'; END IF;
    SELECT * INTO a FROM tm.account WHERE id=(
      SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR SHARE;
    IF NOT FOUND THEN RETURN '{"code":"denied"}'; END IF;
    SELECT * INTO s FROM tm.account_session WHERE account=a.id AND digest=sha256(handle)
      AND account_epoch=a.session_epoch;
    moment:=tm.now_ms();
    IF NOT FOUND OR NOT tm.session_valid(s,a.session_epoch,moment)
      THEN RETURN '{"code":"denied"}'; END IF;
    SELECT x.* INTO d FROM tm.device x JOIN tm.member m ON m.room=x.room AND m.person=x.person
      WHERE x.room=r AND x.account_session=s.id AND m.account=a.id;
    IF NOT FOUND THEN RETURN '{"code":"denied"}'; END IF;
  END IF;
  -- apply_command locks the device then root and checks the capped device
  -- expiry after waiting. The shared account lock fences rotation and logout.
  RETURN tm.apply_command(r,d.id,d.epoch,op,subject,expected,reference,request_id);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid,bytea) TO tm_runtime;
-- next
GRANT EXECUTE ON FUNCTION tm.session_action(text,bytea,bytea,uuid) TO tm_runtime;
