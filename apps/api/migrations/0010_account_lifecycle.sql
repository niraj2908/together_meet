CREATE TABLE tm.account_fence (
  account uuid PRIMARY KEY,
  minimum_epoch bigint CHECK (minimum_epoch>0),
  retire_after bigint NOT NULL CHECK (retire_after>0),
  retry_at bigint CHECK (retry_at IS NULL OR minimum_epoch IS NULL)
);
-- next
CREATE INDEX fence_age ON tm.account_fence(retire_after,account);
-- next
CREATE INDEX shell_retry ON tm.account_fence(retry_at,account) WHERE retry_at IS NOT NULL;
-- next
CREATE INDEX pending_signup ON tm.email_identity(created_ms,account) WHERE NOT verified;
-- next
CREATE INDEX member_account ON tm.member(account) WHERE account IS NOT NULL;
-- next
CREATE TABLE tm.recovery_challenge (
  account uuid NOT NULL REFERENCES tm.email_identity ON DELETE CASCADE,
  staged boolean NOT NULL,
  purpose text NOT NULL DEFAULT 'password-reset' CHECK (purpose='password-reset'),
  address text COLLATE "C" NOT NULL CHECK (split_part(address,'@',2)='example.invalid'),
  generation bigint NOT NULL CHECK (generation>0),
  selector bytea UNIQUE CHECK (octet_length(selector)=32),
  digest bytea UNIQUE CHECK (octet_length(digest)=32),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  issued bigint NOT NULL CHECK (issued>0),
  deadline bigint NOT NULL CHECK (deadline=issued+900000),
  window_start bigint NOT NULL CHECK (window_start<=issued AND issued<window_start+900000),
  sends smallint NOT NULL CHECK (sends BETWEEN 1 AND 3),
  PRIMARY KEY(account,staged),
  CHECK ((selector IS NULL)=(digest IS NULL)),
  CHECK (attempts<5 OR digest IS NULL),
  CHECK (digest IS NOT NULL OR staged OR attempts=5)
);
-- next
CREATE INDEX recovery_expiry ON tm.recovery_challenge(deadline,account,staged);
-- next
CREATE FUNCTION tm.account_allowed(a uuid, generation bigint, moment bigint) RETURNS boolean
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $$
  SELECT NOT EXISTS (SELECT FROM tm.account_fence f WHERE f.account=a
      AND (f.minimum_epoch IS NULL OR f.minimum_epoch>generation))
    AND NOT EXISTS (SELECT FROM tm.email_identity e WHERE e.account=a AND NOT e.verified
      AND e.created_ms<=moment-86400000)
$$;
-- next
CREATE OR REPLACE FUNCTION tm.session_until(s tm.account_session) RETURNS bigint
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $$
  SELECT least(s.activity+1800000,s.issued+43200000,
    (SELECT e.created_ms+86400000 FROM tm.email_identity e WHERE e.account=s.account AND NOT e.verified))
$$;
-- next
ALTER FUNCTION tm.session_valid(tm.account_session,bigint,bigint) STABLE;
-- next
ALTER FUNCTION tm.session_view(tm.account_session,bigint) STABLE;
-- next
CREATE OR REPLACE FUNCTION tm.password_for(address text)
RETURNS TABLE(profile smallint,salt bytea,verifier bytea)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT p.profile,p.salt,p.verifier FROM tm.email_identity e
    JOIN tm.password_credential p USING(account) JOIN tm.account a ON a.id=e.account
    WHERE e.email=address AND tm.account_allowed(a.id,a.session_epoch,tm.now_ms())
$$;
-- next
CREATE OR REPLACE FUNCTION tm.password_session(address text, expected bytea, handle bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  issued jsonb;
BEGIN
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.email_identity WHERE email=address) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM FROM tm.email_identity e JOIN tm.password_credential p USING(account)
    WHERE e.email=address AND e.account=a.id AND p.profile=1 AND p.verifier=expected FOR SHARE OF e,p;
  IF NOT FOUND OR NOT tm.account_allowed(a.id,a.session_epoch,tm.now_ms()) THEN RETURN NULL; END IF;
  issued:=tm.issue_session(a.id,handle);
  IF NOT tm.account_allowed(a.id,a.session_epoch,tm.now_ms()) THEN
    RAISE EXCEPTION 'signup expired' USING ERRCODE='TM001';
  END IF;
  RETURN issued;
END
$$;
-- next
CREATE FUNCTION tm.identity_changed() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM tm.recovery_challenge WHERE account=OLD.account;
  IF TG_TABLE_NAME='email_identity' THEN
    IF NOT OLD.verified AND NEW.verified AND tm.now_ms()>=OLD.created_ms+86400000 THEN
      RAISE EXCEPTION 'signup expired' USING ERRCODE='TM002';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER cancel_address_recovery BEFORE UPDATE OF email,verified,offline_verified ON tm.email_identity
  FOR EACH ROW EXECUTE FUNCTION tm.identity_changed();
-- next
CREATE TRIGGER cancel_password_recovery BEFORE UPDATE OF verifier,salt OR DELETE ON tm.password_credential
  FOR EACH ROW EXECUTE FUNCTION tm.identity_changed();
-- next
CREATE FUNCTION tm.epoch_changed() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.session_epoch<=OLD.session_epoch THEN RAISE EXCEPTION 'epoch regression' USING ERRCODE='23514'; END IF;
  DELETE FROM tm.recovery_challenge WHERE account=NEW.id;
  DELETE FROM tm.email_challenge WHERE account=NEW.id;
  -- Keep a minimum safe credential generation independently of identity exports.
  INSERT INTO tm.account_fence(account,minimum_epoch,retire_after)
    VALUES(NEW.id,NEW.session_epoch,tm.now_ms()+604800000)
    ON CONFLICT(account) DO UPDATE SET minimum_epoch=excluded.minimum_epoch,
      retire_after=excluded.retire_after WHERE tm.account_fence.minimum_epoch<excluded.minimum_epoch;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER account_generation AFTER UPDATE OF session_epoch ON tm.account
  FOR EACH ROW EXECUTE FUNCTION tm.epoch_changed();
-- next
CREATE FUNCTION tm.password_recovery(op text, address text, lookup bytea, proof bytea,
  nonce bytea, replacement bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  ch tm.recovery_challenge;
  moment bigint;
BEGIN
  IF current_database()<>'together_meet_test' OR NOT EXISTS (
      SELECT FROM guard.identity WHERE marker=current_setting('cluster_name')
        AND marker ~ '^together_test_[0-9a-f]{32}$')
    OR current_setting('transaction_isolation')<>'read committed'
    OR op IS NULL OR op NOT IN ('request','sent','failed','confirm')
    OR address IS NULL OR split_part(address,'@',2)<>'example.invalid'
    OR lookup IS NULL OR octet_length(lookup)<>32 OR proof IS NULL OR octet_length(proof)<>32
    OR (op='confirm')<>(nonce IS NOT NULL) OR octet_length(nonce)<>16
    OR (op='confirm')<>(replacement IS NOT NULL) OR octet_length(replacement)<>32
    THEN RETURN false; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.email_identity WHERE email=address) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM tm.email_identity e WHERE e.account=a.id AND e.email=address
    AND e.verified AND e.offline_verified FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM tm.password_credential WHERE account=a.id AND profile=1 FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO ch FROM tm.recovery_challenge c WHERE c.account=a.id
    AND (op='request' OR c.staged=(op<>'confirm')) ORDER BY c.issued DESC LIMIT 1 FOR UPDATE;
  moment:=tm.now_ms();
  IF NOT tm.account_allowed(a.id,a.session_epoch,moment) THEN RETURN false; END IF;
  IF op='request' THEN
    IF moment<ch.issued+60000 THEN RETURN false; END IF;
    IF ch.account IS NULL OR moment>=ch.window_start+900000 THEN
      ch.window_start:=moment;
      ch.sends:=0;
    END IF;
    IF ch.sends>=3 THEN RETURN false; END IF;
    DELETE FROM tm.recovery_challenge WHERE account=a.id AND (staged OR deadline<=moment);
    INSERT INTO tm.recovery_challenge(account,staged,address,generation,selector,digest,issued,deadline,window_start,sends)
      VALUES(a.id,true,address,a.session_epoch,lookup,proof,moment,moment+900000,ch.window_start,ch.sends+1);
    RETURN true;
  END IF;
  -- A blind guess cannot exhaust another person's attempts. Compare the independent
  -- high-entropy selector before accounting for an incorrect secret.
  IF ch.account IS NULL OR ch.address<>address OR ch.generation<>a.session_epoch
    OR ch.selector IS DISTINCT FROM lookup OR moment<ch.issued OR moment>=ch.deadline THEN RETURN false; END IF;
  IF op<>'confirm' THEN
    IF ch.digest IS DISTINCT FROM proof OR moment>=ch.issued+10000 THEN RETURN false; END IF;
    IF op='failed' THEN
      UPDATE tm.recovery_challenge SET selector=NULL,digest=NULL WHERE account=a.id AND staged;
    ELSE
      DELETE FROM tm.recovery_challenge WHERE account=a.id AND NOT staged;
      UPDATE tm.recovery_challenge SET staged=false WHERE account=a.id AND staged;
    END IF;
    RETURN true;
  END IF;
  IF ch.digest IS DISTINCT FROM proof THEN
    UPDATE tm.recovery_challenge SET attempts=attempts+1,
      selector=CASE WHEN attempts<4 THEN selector END,digest=CASE WHEN attempts<4 THEN digest END
      WHERE account=a.id AND NOT staged;
    RETURN false;
  END IF;
  UPDATE tm.password_credential SET salt=nonce,verifier=replacement,changed_ms=moment WHERE account=a.id;
  UPDATE tm.account SET session_epoch=session_epoch+1 WHERE id=a.id;
  PERFORM tm.end_sessions(a.id,NULL);
  moment:=tm.now_ms();
  IF moment<ch.issued OR moment>=ch.deadline THEN
    RAISE EXCEPTION 'reset expired' USING ERRCODE='TM002';
  END IF;
  RETURN true;
END
$$;
-- next
CREATE FUNCTION tm.release_account(a uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Retain a bare UUID while removed memberships or device invalidations need their FKs.
  IF EXISTS(SELECT FROM tm.member WHERE account=a) OR EXISTS(
      SELECT FROM tm.account_session s JOIN tm.device d ON d.account_session=s.id WHERE s.account=a) THEN
    UPDATE tm.account_fence SET retry_at=tm.now_ms()+3600000 WHERE account=a;
  ELSE
    DELETE FROM tm.account WHERE id=a;
    UPDATE tm.account_fence SET retry_at=NULL WHERE account=a;
  END IF;
END
$$;
-- next
CREATE FUNCTION tm.erase_account(a uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Caller owns the account and identity locks. End every device before dropping its identity.
  UPDATE tm.account SET session_epoch=session_epoch+1 WHERE id=a;
  PERFORM tm.end_sessions(a,NULL);
  UPDATE tm.account_fence SET minimum_epoch=NULL,retire_after=tm.now_ms()+604800000 WHERE account=a;
  DELETE FROM tm.email_identity WHERE account=a;
  PERFORM tm.release_account(a);
END
$$;
-- next
CREATE FUNCTION tm.delete_account(handle bytea, expected bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  actor tm.account_session;
  cutoff bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR handle IS NULL
    OR octet_length(handle)<>32 OR expected IS NULL OR octet_length(expected)<>32 THEN RETURN false; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM tm.email_identity WHERE account=a.id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM tm.password_credential WHERE account=a.id AND profile=1 AND verifier=expected FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO actor FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR UPDATE;
  IF NOT FOUND OR NOT tm.session_valid(actor,a.session_epoch,tm.now_ms()) THEN RETURN false; END IF;
  cutoff:=tm.session_until(actor);
  PERFORM tm.erase_account(a.id);
  IF tm.now_ms()>=cutoff OR tm.now_ms()<actor.observed THEN
    RAISE EXCEPTION 'session expired' USING ERRCODE='TM001';
  END IF;
  RETURN true;
END
$$;
-- next
CREATE FUNCTION tm.clean_one_account() RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  candidate uuid;
  moment bigint:=tm.now_ms();
BEGIN
  SELECT a.id INTO candidate FROM tm.email_identity e JOIN tm.account a ON a.id=e.account
    WHERE NOT e.verified AND e.created_ms<=moment-86400000
    ORDER BY e.created_ms,e.account LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
  IF FOUND THEN
    PERFORM FROM tm.email_identity WHERE account=candidate AND NOT verified
      AND created_ms<=tm.now_ms()-86400000 FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM tm.erase_account(candidate);
    RETURN true;
  END IF;
  SELECT a.id INTO candidate FROM tm.account_fence f JOIN tm.account a ON a.id=f.account
    WHERE f.retry_at<=moment AND f.minimum_epoch IS NULL
    ORDER BY f.retry_at,f.account LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM tm.release_account(candidate);
  RETURN true;
END
$$;
-- next
CREATE FUNCTION tm.clean_recovery() RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  moment bigint:=tm.now_ms();
  codes integer;
  fences integer;
BEGIN
  DELETE FROM tm.recovery_challenge WHERE (account,staged) IN (
    SELECT account,staged FROM tm.recovery_challenge WHERE deadline<=moment
      ORDER BY deadline,account,staged LIMIT 16 FOR UPDATE SKIP LOCKED
  ) AND deadline<=moment;
  GET DIAGNOSTICS codes=ROW_COUNT;
  DELETE FROM tm.account_fence WHERE account IN (
    SELECT f.account FROM tm.account_fence f WHERE f.retire_after<=moment AND f.retry_at IS NULL
      AND NOT EXISTS(SELECT FROM tm.account a WHERE a.id=f.account
        AND (f.minimum_epoch IS NULL OR a.session_epoch<f.minimum_epoch))
      ORDER BY f.retire_after,f.account LIMIT 16 FOR UPDATE OF f SKIP LOCKED
  ) AND retire_after<=moment;
  GET DIAGNOSTICS fences=ROW_COUNT;
  RETURN codes+fences;
END
$$;
-- next
CREATE FUNCTION tm.reconcile_restored_identity() RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  item record;
  retired integer:=0;
BEGIN
  -- Offline recovery only, after restoring the latest independent fence set.
  IF EXISTS(SELECT FROM tm.account_session) OR EXISTS(SELECT FROM tm.room)
     OR EXISTS(SELECT FROM tm.email_challenge) OR EXISTS(SELECT FROM tm.recovery_challenge) THEN
    RAISE EXCEPTION 'live authority in archive' USING ERRCODE='TM003';
  END IF;
  FOR item IN SELECT a.id,f.minimum_epoch FROM tm.account_fence f JOIN tm.account a ON a.id=f.account
    WHERE f.minimum_epoch IS NULL OR a.session_epoch<f.minimum_epoch ORDER BY a.id LIMIT 16 FOR UPDATE OF a
  LOOP
    IF item.minimum_epoch IS NULL THEN
      DELETE FROM tm.account WHERE id=item.id;
      UPDATE tm.account_fence SET retry_at=NULL WHERE account=item.id;
    ELSE
      -- Never make a superseded verifier current by merely increasing its epoch.
      DELETE FROM tm.password_credential WHERE account=item.id;
      UPDATE tm.account SET session_epoch=item.minimum_epoch WHERE id=item.id;
    END IF;
    retired:=retired+1;
  END LOOP;
  RETURN retired;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.password_recovery(text,text,bytea,bytea,bytea,bytea),
  tm.delete_account(bytea,bytea) TO tm_issuer;
