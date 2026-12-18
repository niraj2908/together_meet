CREATE TABLE tm.email_identity (
  account uuid PRIMARY KEY REFERENCES tm.account ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  email text COLLATE "C" NOT NULL UNIQUE,
  verified boolean NOT NULL DEFAULT false,
  created_ms bigint NOT NULL DEFAULT tm.now_ms() CHECK (created_ms>0),
  CHECK (octet_length(email) BETWEEN 3 AND 254 AND email=lower(email)
    AND email ~ '^[^@[:space:]]{1,64}@[^@[:space:]]+[.][^@[:space:]]+$')
);
-- next
CREATE TABLE tm.password_credential (
  account uuid PRIMARY KEY REFERENCES tm.email_identity ON DELETE CASCADE,
  profile smallint NOT NULL CHECK (profile=1),
  salt bytea NOT NULL CHECK (octet_length(salt)=16),
  verifier bytea NOT NULL CHECK (octet_length(verifier)=32),
  changed_ms bigint NOT NULL DEFAULT tm.now_ms() CHECK (changed_ms>0)
);
-- next
CREATE FUNCTION tm.enroll(address text, nonce bytea, derived bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  principal uuid:=gen_random_uuid();
BEGIN
  -- Reserve the unique address first. A conflict creates no orphan and
  -- never changes a previous verifier, verification state or live session.
  INSERT INTO tm.email_identity(account,email) VALUES(principal,address)
    ON CONFLICT(email) DO NOTHING;
  IF FOUND THEN
    INSERT INTO tm.account(id) VALUES(principal);
    INSERT INTO tm.password_credential(account,profile,salt,verifier)
      VALUES(principal,1,nonce,derived);
  END IF;
END
$$;
-- next
CREATE FUNCTION tm.password_for(address text)
RETURNS TABLE(profile smallint,salt bytea,verifier bytea)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT p.profile,p.salt,p.verifier FROM tm.email_identity e
    JOIN tm.password_credential p ON p.account=e.account WHERE e.email=address
$$;
-- next
CREATE FUNCTION tm.password_session(address text, expected bytea, handle bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a uuid;
BEGIN
  -- No account ID argument. Recheck the credential after the slow hash
  -- outside the transaction, locking the account before its credential.
  SELECT id INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.email_identity WHERE email=address) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM FROM tm.email_identity e JOIN tm.password_credential p ON p.account=e.account
    WHERE e.email=address AND e.account=a AND p.profile=1 AND p.verifier=expected
    FOR SHARE OF e,p;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN tm.issue_session(a,handle);
END
$$;
-- next
CREATE FUNCTION tm.current_email(handle bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  info jsonb;
BEGIN
  info:=tm.session_action('lookup',handle,NULL,NULL);
  IF info IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('email',email,'verified',verified)
    FROM tm.email_identity WHERE account=(info->>'account')::uuid);
END
$$;
-- next
GRANT USAGE ON SCHEMA tm TO tm_issuer;
-- next
GRANT EXECUTE ON FUNCTION tm.enroll(text,bytea,bytea),tm.password_for(text),
  tm.password_session(text,bytea,bytea),tm.current_email(bytea) TO tm_issuer;
