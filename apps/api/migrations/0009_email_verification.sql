ALTER TABLE tm.email_identity ADD COLUMN offline_verified boolean NOT NULL DEFAULT false
  CHECK (NOT offline_verified OR (verified AND split_part(email,'@',2)='example.invalid'
    AND current_database()='together_meet_test'));
-- next
CREATE TABLE tm.email_challenge (
  account uuid PRIMARY KEY REFERENCES tm.email_identity ON DELETE CASCADE,
  purpose text NOT NULL DEFAULT 'verify-email' CHECK (purpose='verify-email'),
  address text COLLATE "C" NOT NULL,
  binding bytea NOT NULL CHECK (octet_length(binding)=32),
  generation bigint NOT NULL CHECK (generation>0),
  digest bytea UNIQUE CHECK (octet_length(digest)=32),
  delivery text NOT NULL CHECK (delivery IN ('sending','pending','failed','exhausted')),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  issued bigint NOT NULL CHECK (issued>0),
  deadline bigint NOT NULL CHECK (deadline=issued+900000),
  window_start bigint NOT NULL CHECK (window_start<=issued AND issued<window_start+900000),
  sends smallint NOT NULL CHECK (sends BETWEEN 1 AND 3),
  CHECK ((delivery IN ('failed','exhausted'))=(digest IS NULL)),
  CHECK ((delivery='exhausted')=(attempts=5))
);
-- next
CREATE INDEX email_cleanup ON tm.email_challenge(deadline,account);
-- next
CREATE FUNCTION tm.forget_challenge() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM tm.email_challenge WHERE account=OLD.account;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_TABLE_NAME='email_identity' THEN
    NEW.verified:=false;
    NEW.offline_verified:=false;
  END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER address_replaced BEFORE UPDATE OF email ON tm.email_identity
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email) EXECUTE FUNCTION tm.forget_challenge();
-- next
CREATE TRIGGER credential_replaced BEFORE UPDATE OF verifier,salt OR DELETE ON tm.password_credential
  FOR EACH ROW EXECUTE FUNCTION tm.forget_challenge();
-- next
CREATE FUNCTION tm.email_proof(op text, handle bytea, address text, proof bytea,
  expected bytea, nonce bytea, replacement bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  actor tm.account_session;
  e tm.email_identity;
  ch tm.email_challenge;
  moment bigint;
  phase text;
  retry bigint:=0;
  invalid constant jsonb:='"invalid_proof"';
BEGIN
  -- The only delivery channel admitted by this migration is synthetic.
  IF current_database()<>'together_meet_test' OR NOT EXISTS (
      SELECT FROM guard.identity WHERE marker=current_setting('cluster_name')
        AND marker ~ '^together_test_[0-9a-f]{32}$')
    OR current_setting('transaction_isolation')<>'read committed'
    OR op IS NULL OR op NOT IN ('status','request','sent','failed','confirm')
    OR handle IS NULL OR octet_length(handle)<>32
    OR (op='status')<>(proof IS NULL) OR octet_length(proof)<>32
    OR (op IN ('request','confirm'))<>(expected IS NOT NULL) OR octet_length(expected)<>32
    OR (op='confirm')<>(nonce IS NOT NULL) OR octet_length(nonce)<>16
    OR (op='confirm')<>(replacement IS NOT NULL) OR octet_length(replacement)<>32
    THEN RETURN invalid; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR UPDATE;
  IF NOT FOUND THEN RETURN '"expired"'; END IF;
  SELECT * INTO e FROM tm.email_identity WHERE account=a.id FOR UPDATE;
  IF NOT FOUND OR e.email IS DISTINCT FROM address OR split_part(e.email,'@',2)<>'example.invalid'
    THEN RETURN invalid; END IF;
  IF expected IS NOT NULL THEN
    PERFORM FROM tm.password_credential WHERE account=a.id AND profile=1 AND verifier=expected FOR UPDATE;
    IF NOT FOUND THEN RETURN '"expired"'; END IF;
  END IF;
  SELECT * INTO actor FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR UPDATE;
  IF NOT FOUND THEN RETURN '"expired"'; END IF;
  SELECT * INTO ch FROM tm.email_challenge WHERE account=a.id FOR UPDATE;
  moment:=tm.now_ms();
  IF NOT tm.session_valid(actor,a.session_epoch,moment) THEN RETURN '"expired"'; END IF;
  IF e.verified OR moment<ch.issued THEN RETURN invalid; END IF;
  IF ch.account IS NOT NULL THEN
    retry:=greatest(0,ch.issued+60000-moment,
      CASE WHEN ch.sends>=3 THEN ch.window_start+900000-moment ELSE 0 END);
  END IF;
  IF op='request' THEN
    IF retry>0 THEN RETURN '"limited"'; END IF;
    IF ch.account IS NULL OR moment>=ch.window_start+900000 THEN
      ch.window_start:=moment;
      ch.sends:=0;
    END IF;
    DELETE FROM tm.email_challenge WHERE account=a.id;
    INSERT INTO tm.email_challenge(account,address,binding,generation,digest,delivery,
        issued,deadline,window_start,sends)
      VALUES(a.id,e.email,actor.digest,a.session_epoch,proof,'sending',
        moment,moment+900000,ch.window_start,ch.sends+1);
    RETURN '"dispatch"';
  END IF;
  IF ch.account IS NULL THEN phase:='ready';
  ELSIF moment>=ch.deadline OR ch.address<>e.email OR ch.generation<>a.session_epoch
      OR ch.binding<>actor.digest OR ch.delivery='exhausted' THEN phase:='expired';
  ELSIF ch.delivery='sending' AND moment>=ch.issued+10000 THEN phase:='failed';
  ELSE phase:=ch.delivery;
  END IF;
  IF op IN ('sent','failed') THEN
    -- A late acknowledgment cannot change a newer delivery.
    IF phase<>'sending' OR ch.digest IS DISTINCT FROM proof THEN RETURN invalid; END IF;
    phase:=CASE WHEN op='sent' THEN 'pending' ELSE 'failed' END;
    UPDATE tm.email_challenge SET delivery=phase,
      digest=CASE WHEN phase='pending' THEN proof ELSE NULL END WHERE account=a.id;
  ELSIF op='confirm' THEN
    IF phase<>'pending' THEN RETURN invalid; END IF;
    IF ch.digest IS DISTINCT FROM proof THEN
      UPDATE tm.email_challenge SET attempts=attempts+1,
        delivery=CASE WHEN attempts=4 THEN 'exhausted' ELSE delivery END,
        digest=CASE WHEN attempts=4 THEN NULL ELSE digest END WHERE account=a.id;
      RETURN invalid;
    END IF;
    -- Rotating the verifier also erases the challenge. Any failure rolls back both.
    IF tm.secure_action(handle,'change-password',NULL,expected,nonce,replacement)
        IS DISTINCT FROM 'updated' THEN RETURN '"expired"'; END IF;
    UPDATE tm.email_identity SET verified=true,offline_verified=true WHERE account=a.id;
    moment:=tm.now_ms();
    IF moment>=ch.deadline OR moment<ch.issued OR NOT tm.session_valid(actor,a.session_epoch,moment) THEN
      RAISE EXCEPTION 'proof expired' USING ERRCODE='TM002';
    END IF;
    RETURN '"confirmed"';
  END IF;
  RETURN jsonb_build_object('state','verification','phase',phase,'retryMs',retry,
    'remainingMs',CASE WHEN phase='pending' THEN ch.deadline-moment ELSE 0 END);
END
$$;
-- next
CREATE FUNCTION tm.clean_email_challenges() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  cutoff bigint:=tm.now_ms();
  removed integer;
BEGIN
  DELETE FROM tm.email_challenge WHERE account IN (
    SELECT account FROM tm.email_challenge WHERE deadline<=cutoff
    ORDER BY deadline,account LIMIT 16 FOR UPDATE SKIP LOCKED
  ) AND deadline<=cutoff;
  GET DIAGNOSTICS removed=ROW_COUNT;
  RETURN removed;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.email_proof(text,bytea,text,bytea,bytea,bytea,bytea),
  tm.clean_email_challenges() TO tm_issuer;
