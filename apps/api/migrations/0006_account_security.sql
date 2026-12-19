ALTER TABLE tm.account_session ADD COLUMN public_ref uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
-- next
CREATE INDEX session_expiry ON tm.account_session
  ((least(activity+1800000,issued+43200000)),id) WHERE digest IS NOT NULL;
-- next
CREATE FUNCTION tm.end_selected(owner_id uuid, target uuid, keep_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  r uuid;
  moment bigint;
BEGIN
  -- Caller holds the account lock. Lock the entire affected device set before rooms.
  UPDATE tm.account_session SET digest=NULL
    WHERE account=owner_id AND (target IS NULL OR id=target) AND id IS DISTINCT FROM keep_id AND digest IS NOT NULL;
  PERFORM FROM tm.device d JOIN tm.account_session s ON s.id=d.account_session
    WHERE s.account=owner_id AND (target IS NULL OR s.id=target) AND s.id IS DISTINCT FROM keep_id AND NOT d.revoked
    ORDER BY d.room,d.id FOR UPDATE OF d;
  FOR r IN SELECT q.id FROM tm.room q WHERE EXISTS (
      SELECT FROM tm.device d JOIN tm.account_session s ON s.id=d.account_session
        WHERE d.room=q.id AND s.account=owner_id AND (target IS NULL OR s.id=target) AND s.id IS DISTINCT FROM keep_id
          AND NOT d.revoked)
    ORDER BY q.id FOR UPDATE OF q
  LOOP
    WITH revoked AS (
      UPDATE tm.device d SET revoked=true,epoch=epoch+1 FROM tm.account_session s
        WHERE d.room=r AND d.account_session=s.id AND s.account=owner_id
          AND (target IS NULL OR s.id=target) AND s.id IS DISTINCT FROM keep_id AND NOT d.revoked
        RETURNING d.id,d.epoch
    )
    INSERT INTO tm.invalidation SELECT r,id,'revoked',epoch FROM revoked;
    SELECT greatest(observed,tm.now_ms()) INTO moment FROM tm.room WHERE id=r;
    UPDATE tm.room SET observed=moment WHERE id=r;
    PERFORM tm.sweep(r,moment);
  END LOOP;
  DELETE FROM tm.account_session s WHERE s.account=owner_id AND s.digest IS NULL
    AND (target IS NULL OR s.id=target) AND s.id IS DISTINCT FROM keep_id
    AND NOT EXISTS (SELECT FROM tm.device WHERE account_session=s.id);
END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.end_sessions(owner_id uuid, target uuid) RETURNS void
LANGUAGE sql SET search_path=pg_catalog AS $$
  SELECT tm.end_selected(owner_id,target,NULL)
$$;
-- next
CREATE FUNCTION tm.security_list(handle bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  actor tm.account_session;
  moment bigint;
BEGIN
  IF handle IS NULL OR octet_length(handle)<>32 THEN RETURN NULL; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO actor FROM tm.account_session WHERE account=a.id AND digest=sha256(handle);
  moment:=tm.now_ms();
  IF NOT FOUND OR NOT tm.session_valid(actor,a.session_epoch,moment) THEN RETURN NULL; END IF;
  RETURN (
    WITH candidates AS (
      SELECT s.public_ref,s.issued,s.activity,tm.session_until(s) AS expires,s.id=actor.id AS here
      FROM tm.account_session s
      WHERE s.account=a.id AND tm.session_valid(s,a.session_epoch,moment)
      ORDER BY here DESC,s.issued DESC,s.public_ref LIMIT 51
    ), visible AS (
      SELECT * FROM candidates ORDER BY here DESC,issued DESC,public_ref LIMIT 50
    )
    SELECT jsonb_build_object('state','sessions','email',e.email,'verified',e.verified,
      'truncated',(SELECT count(*)>50 FROM candidates),
      'sessions',(SELECT jsonb_agg(jsonb_build_object('reference',public_ref,'current',here,
        'created',issued,'activity',activity,'expires',expires)
        ORDER BY here DESC,issued DESC,public_ref) FROM visible))
    FROM tm.email_identity e WHERE e.account=a.id
  );
END
$$;
-- next
CREATE FUNCTION tm.secure_action(handle bytea, op text, target_ref uuid, expected bytea,
  new_salt bytea, new_verifier bytea) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
-- The verifier is a compare-and-swap version, as in password_session.
DECLARE
  a tm.account;
  actor tm.account_session;
  target uuid;
  moment bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed'
    OR handle IS NULL OR octet_length(handle)<>32 OR expected IS NULL OR octet_length(expected)<>32
    OR op IS NULL OR op NOT IN ('revoke','revoke-others','revoke-all','change-password')
    OR (op='revoke')<>(target_ref IS NOT NULL)
    OR (op='change-password')<>(new_salt IS NOT NULL)
    OR (op='change-password')<>(new_verifier IS NOT NULL)
    OR octet_length(new_salt)<>16 OR octet_length(new_verifier)<>32 OR expected=new_verifier
    THEN RETURN 'denied'; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR UPDATE;
  IF NOT FOUND THEN RETURN 'expired'; END IF;
  PERFORM FROM tm.password_credential WHERE account=a.id AND profile=1 AND verifier=expected
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'expired'; END IF;
  SELECT * INTO actor FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR UPDATE;
  moment:=tm.now_ms();
  IF NOT FOUND OR NOT tm.session_valid(actor,a.session_epoch,moment) THEN RETURN 'expired'; END IF;
  IF op='revoke' THEN
    SELECT id INTO target FROM tm.account_session WHERE account=a.id AND public_ref=target_ref
      AND id<>actor.id AND digest IS NOT NULL;
    IF NOT FOUND THEN RETURN 'denied'; END IF;
    PERFORM tm.end_sessions(a.id,target);
  ELSIF op='revoke-others' THEN
    PERFORM tm.end_selected(a.id,NULL,actor.id);
  ELSE
    IF op='change-password' THEN
      UPDATE tm.password_credential SET salt=new_salt,verifier=new_verifier,changed_ms=moment
        WHERE account=a.id;
    END IF;
    UPDATE tm.account SET session_epoch=session_epoch+1 WHERE id=a.id;
    PERFORM tm.end_sessions(a.id,NULL);
  END IF;
  -- A room lock can outlast the authority that requested this operation.
  IF NOT tm.session_valid(actor,a.session_epoch,tm.now_ms()) THEN
    RAISE EXCEPTION 'session expired' USING ERRCODE='TM001';
  END IF;
  RETURN 'updated';
END
$$;
-- next
CREATE FUNCTION tm.clean_one_session() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
-- One candidate per transaction. Never acquire another account after room locks.
DECLARE
  cutoff bigint:=tm.now_ms();
  candidate tm.account_session;
BEGIN
  SELECT s.* INTO candidate FROM tm.account_session s JOIN tm.account a ON s.account=a.id
    WHERE s.digest IS NOT NULL AND least(s.activity+1800000,s.issued+43200000)<=cutoff
    ORDER BY least(s.activity+1800000,s.issued+43200000),s.id
    LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
  IF NOT FOUND THEN
    SELECT s.* INTO candidate FROM tm.account_session s JOIN tm.account a ON s.account=a.id
      WHERE s.digest IS NULL AND NOT EXISTS (SELECT FROM tm.device WHERE account_session=s.id)
      ORDER BY s.id LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
  END IF;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO candidate FROM tm.account_session WHERE id=candidate.id FOR UPDATE;
  IF NOT FOUND OR (candidate.digest IS NOT NULL AND tm.session_until(candidate)>tm.now_ms())
    OR (candidate.digest IS NULL AND EXISTS (SELECT FROM tm.device WHERE account_session=candidate.id))
    THEN RETURN false; END IF;
  PERFORM tm.end_sessions(candidate.account,candidate.id);
  RETURN true;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.security_list(bytea),
  tm.secure_action(bytea,text,uuid,bytea,bytea,bytea),tm.clean_one_session() TO tm_issuer;
