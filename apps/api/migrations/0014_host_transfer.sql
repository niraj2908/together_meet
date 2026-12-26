CREATE TYPE tm.transfer_party AS (
  person uuid, alias uuid, revision integer, account uuid, device uuid, epoch integer,
  session_id uuid, generation bigint, binding bytea, cutoff bigint
);
-- next
CREATE TABLE tm.host_transfer (
  room uuid PRIMARY KEY REFERENCES tm.room ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  request uuid NOT NULL,
  version integer NOT NULL CHECK (version>1),
  sender tm.transfer_party NOT NULL,
  recipient tm.transfer_party NOT NULL,
  issued bigint NOT NULL,
  expires bigint NOT NULL,
  CHECK (sender IS NOT NULL AND recipient IS NOT NULL AND (sender).account<>(recipient).account),
  CHECK (issued>0 AND expires>issued AND expires<=issued+60000
    AND expires<=least((sender).cutoff,(recipient).cutoff))
);
-- next
CREATE TABLE tm.creation_fence (
  room uuid PRIMARY KEY REFERENCES tm.room ON DELETE CASCADE,
  creator bytea NOT NULL CHECK (octet_length(creator)=32),
  request uuid NOT NULL,
  UNIQUE(creator,request)
);
-- next
CREATE FUNCTION tm.transfer_party_at(q tm.room,p uuid,moment bigint)
RETURNS tm.transfer_party LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT m.person,m.alias,m.revision,m.account,d.id,d.epoch,s.id,a.session_epoch,sha256(s.digest),
    least(q.deadline,d.expires,tm.session_until(s),s.issued+300000)
  FROM tm.member m JOIN tm.device d ON d.room=m.room AND d.person=m.person AND d.id=m.device
    JOIN tm.account_session s ON s.id=d.account_session AND s.account=m.account
    JOIN tm.account a ON a.id=m.account
    JOIN tm.email_identity e ON e.account=a.id AND e.verified
    JOIN tm.password_credential c ON c.account=a.id AND c.profile=1
  WHERE m.room=q.id AND m.person=p AND m.state='connected' AND NOT m.away
    AND q.public_ref IS NOT NULL AND q.state='active' AND q.host_role='host' AND NOT q.locked
    AND moment>=q.observed AND moment<q.deadline AND tm.present(q,moment)
    AND (m.person=q.host AND m.role='host' AND q.creator=sha256(uuid_send(m.account))
      OR m.person<>q.host AND m.role='coHost' AND m.contact+20000>moment)
    AND NOT d.revoked AND d.epoch=m.device_epoch AND d.expires>moment
    AND NOT s.federated AND NOT s.via_passkey AND s.issued+300000>moment
    AND tm.session_valid(s,a.session_epoch,moment) AND tm.account_allowed(a.id,a.session_epoch,moment)
    AND NOT EXISTS(SELECT FROM tm.removal WHERE room=m.room AND person=m.person)
$$;
-- next
CREATE FUNCTION tm.transfer_live(q tm.room,x tm.host_transfer,moment bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT x.room=q.id AND x.version=q.version AND (x.sender).person=q.host
    AND moment>=x.issued AND moment<x.expires
    AND x.sender IS NOT DISTINCT FROM tm.transfer_party_at(q,(x.sender).person,moment)
    AND x.recipient IS NOT DISTINCT FROM tm.transfer_party_at(q,(x.recipient).person,moment)
$$;
-- next
CREATE FUNCTION tm.retire_transfer() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- At most one indexed row. Observe loss of contact before a returning host refreshes seen.
  DELETE FROM tm.host_transfer x WHERE x.room=NEW.id AND (
    x.version<>NEW.version OR NEW.state<>'active' OR NEW.locked OR NEW.observed>=x.expires
    OR NEW.observed>=OLD.seen+20000);
  RETURN NULL;
END
$$;
-- next
CREATE TRIGGER retire_transfer AFTER UPDATE OF version,state,locked,observed ON tm.room
  FOR EACH ROW WHEN(NEW.public_ref IS NOT NULL) EXECUTE FUNCTION tm.retire_transfer();
-- next
CREATE OR REPLACE FUNCTION tm.protect_room() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF (NEW.host,NEW.creator,NEW.creation_key) IS DISTINCT FROM (OLD.host,OLD.creator,OLD.creation_key) AND NOT (
      OLD.state='active' AND NEW.state='active' AND OLD.host_role='host' AND NOT OLD.locked
      AND NEW.version=OLD.version+1 AND NEW.creation_key<>OLD.creation_key
      AND EXISTS(SELECT FROM tm.host_transfer x WHERE x.room=OLD.id AND x.version=OLD.version
        AND (x.sender).person=OLD.host AND (x.recipient).person=NEW.host
        AND NEW.creator=sha256(uuid_send((x.recipient).account))
        AND NEW.observed>=x.issued AND NEW.observed<x.expires))
  THEN RAISE EXCEPTION 'unauthorized owner change' USING ERRCODE='23514'; END IF;
  IF (NEW.id,NEW.host_role,NEW.created_ms,NEW.public_ref,NEW.host_digest)
    IS DISTINCT FROM (OLD.id,OLD.host_role,OLD.created_ms,OLD.public_ref,OLD.host_digest)
    OR NEW.observed<OLD.observed OR NEW.host_activity<OLD.host_activity OR NEW.seen<OLD.seen
    OR NEW.version<OLD.version OR (OLD.closed_ms IS NOT NULL AND NEW.closed_ms IS DISTINCT FROM OLD.closed_ms)
    OR (NEW.started IS DISTINCT FROM OLD.started AND NOT
      (OLD.state='waiting' AND NEW.state='active' AND NEW.started=NEW.observed))
    OR (NEW.state<>OLD.state AND NOT (
      OLD.public_ref IS NULL AND OLD.state='active' AND NEW.state IN ('expired','ended')
      OR OLD.public_ref IS NOT NULL AND (
        OLD.state='created' AND NEW.state IN ('waiting','expired')
        OR OLD.state='waiting' AND NEW.state IN ('active','expired')
        OR OLD.state='active' AND NEW.state IN ('ending','expired')
        OR OLD.state='ending' AND NEW.state='ended')))
  THEN RAISE EXCEPTION 'immutable room' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END
$$;
-- next
ALTER FUNCTION tm.instant(text,bytea,bytea,bytea,text,uuid,integer,bytea,bytea) RENAME TO original_instant;
-- next
REVOKE EXECUTE ON FUNCTION tm.original_instant(text,bytea,bytea,bytea,text,uuid,integer,bytea,bytea) FROM tm_runtime;
-- next
CREATE FUNCTION tm.instant(op text, handle bytea, pre bytea, restricted bytea, ref text, k uuid,
  expected integer, lookup bytea, code bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor uuid;
BEGIN
  IF op IN ('create','restricted') AND handle IS NOT NULL THEN
    -- Serialize with the original creation path, then check the original caller's
    -- retry key even after the live quota and invitation authority have moved.
    PERFORM pg_advisory_xact_lock(21871,2);
    SELECT id INTO actor FROM tm.account WHERE id=(
      SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR UPDATE;
    IF EXISTS(SELECT FROM tm.creation_fence WHERE creator=sha256(uuid_send(actor)) AND request=k)
      THEN RETURN '{"error":"invalid_meeting"}'; END IF;
  END IF;
  RETURN tm.original_instant(op,handle,pre,restricted,ref,k,expected,lookup,code);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.instant(text,bytea,bytea,bytea,text,uuid,integer,bytea,bytea) TO tm_runtime;
-- next
CREATE FUNCTION tm.transfer_owner(op text,handle bytea,ref text,room_version integer,
  actor_revision integer,target_alias uuid,target_revision integer,k uuid)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  q tm.room;
  x tm.host_transfer;
  sender tm.transfer_party;
  recipient tm.transfer_party;
  principal uuid;
  target_id uuid;
  moment bigint;
  cutoff bigint;
  contact_limit bigint;
  starting boolean:=op='transfer-offer';
  from_host boolean:=op IN ('transfer-offer','transfer-cancel');
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR handle IS NULL
    OR octet_length(handle)<>32 OR ref IS NULL OR k IS NULL OR target_alias IS NULL
    OR starting<>(target_revision IS NOT NULL) THEN RETURN 'denied'; END IF;
  -- Optimistic discovery only. Never acquire a second account after taking a room lock.
  SELECT * INTO q FROM tm.room WHERE public_ref=ref AND state='active';
  IF NOT FOUND THEN RETURN 'denied'; END IF;
  IF starting THEN
    SELECT person INTO target_id FROM tm.member WHERE room=q.id AND alias=target_alias AND role='coHost';
  ELSE
    SELECT (x0.recipient).person INTO target_id FROM tm.host_transfer x0
      WHERE x0.room=q.id AND x0.id=target_alias;
  END IF;
  IF target_id IS NULL THEN RETURN 'denied'; END IF;
  moment:=tm.now_ms();
  sender:=tm.transfer_party_at(q,q.host,moment);
  recipient:=tm.transfer_party_at(q,target_id,moment);
  IF NOT (sender IS NOT NULL AND recipient IS NOT NULL) THEN RETURN 'denied'; END IF;
  principal:=CASE WHEN from_host THEN sender.account ELSE recipient.account END;
  IF NOT EXISTS(SELECT FROM tm.account_session WHERE account=principal AND digest=sha256(handle)
    AND id=CASE WHEN from_host THEN sender.session_id ELSE recipient.session_id END)
    THEN RETURN 'denied'; END IF;

  PERFORM FROM tm.account WHERE id IN (sender.account,recipient.account) ORDER BY id FOR UPDATE;
  PERFORM FROM tm.email_identity WHERE account IN (sender.account,recipient.account) ORDER BY account FOR SHARE;
  PERFORM FROM tm.password_credential WHERE account IN (sender.account,recipient.account) ORDER BY account FOR SHARE;
  PERFORM FROM tm.account_session WHERE id IN (sender.session_id,recipient.session_id) ORDER BY id FOR SHARE;
  PERFORM FROM tm.device WHERE room=q.id AND id IN (sender.device,recipient.device) ORDER BY id FOR UPDATE;
  PERFORM FROM tm.room WHERE id=q.id FOR UPDATE;
  SELECT * INTO q FROM tm.room WHERE public_ref=ref;
  IF NOT FOUND THEN RETURN 'stale'; END IF;
  moment:=tm.now_ms();
  IF sender IS DISTINCT FROM tm.transfer_party_at(q,q.host,moment)
    OR recipient IS DISTINCT FROM tm.transfer_party_at(q,target_id,moment)
    OR actor_revision IS DISTINCT FROM (CASE WHEN from_host THEN sender.revision ELSE recipient.revision END)
    THEN RETURN 'stale'; END IF;
  SELECT least(q.seen,contact)+20000 INTO contact_limit FROM tm.member
    WHERE room=q.id AND person=target_id;
  SELECT * INTO x FROM tm.host_transfer x0 WHERE x0.room=q.id;
  IF FOUND AND tm.transfer_live(q,x,moment) IS NOT TRUE THEN
    DELETE FROM tm.host_transfer WHERE room=q.id;
    x:=NULL;
  END IF;
  IF starting AND x.id IS NOT NULL AND x.request=k AND x.recipient=recipient AND x.sender=sender
    AND room_version=x.version-1 AND target_revision=recipient.revision THEN RETURN 'ok'; END IF;
  IF room_version IS DISTINCT FROM q.version THEN RETURN 'stale'; END IF;
  IF starting OR op='transfer-accept' THEN
    IF EXISTS(SELECT FROM tm.room WHERE creator=sha256(uuid_send(recipient.account)) AND closed_ms IS NULL)
      THEN RETURN 'denied'; END IF;
  END IF;
  IF starting THEN
    IF x.id IS NOT NULL OR recipient.revision<>target_revision THEN RETURN 'stale'; END IF;
    cutoff:=least(moment+60000,sender.cutoff,recipient.cutoff);
    UPDATE tm.room SET version=version+1 WHERE id=q.id;
    INSERT INTO tm.host_transfer(room,request,version,sender,recipient,issued,expires)
      VALUES(q.id,k,q.version+1,sender,recipient,moment,cutoff);
  ELSE
    IF x.id IS DISTINCT FROM target_alias OR x.sender IS DISTINCT FROM sender
       OR x.recipient IS DISTINCT FROM recipient THEN RETURN 'stale'; END IF;
    cutoff:=x.expires;
    IF op IN ('transfer-cancel','transfer-decline') THEN
      UPDATE tm.room SET version=version+1 WHERE id=q.id;
    ELSIF op='transfer-accept' THEN
      INSERT INTO tm.creation_fence VALUES(q.id,q.creator,q.creation_key) ON CONFLICT(room) DO NOTHING;
      -- Rotation revokes the old approval epochs. Connected people keep their seats.
      PERFORM tm.clear_issued(q.id,sender.device);
      PERFORM tm.clear_issued(q.id,recipient.device);
      UPDATE tm.member SET offered_until=NULL,revision=revision+1
        WHERE room=q.id AND offered_until IS NOT NULL;
      UPDATE tm.device SET epoch=epoch+1 WHERE room=q.id AND id IN (sender.device,recipient.device);
      -- single_host is immediate, current_host is deferred to transaction commit.
      UPDATE tm.member SET role='participant',device_epoch=device_epoch+1,contact=q.seen
        WHERE room=q.id AND person=sender.person;
      UPDATE tm.member SET role='host',device_epoch=device_epoch+1,contact=moment
        WHERE room=q.id AND person=recipient.person;
      UPDATE tm.room SET host=recipient.person,creator=sha256(uuid_send(recipient.account)),
        creation_key=gen_random_uuid(),version=version+1,observed=moment,seen=moment,host_activity=moment
        WHERE id=q.id;
    ELSE RETURN 'denied';
    END IF;
  END IF;
  IF tm.now_ms() NOT BETWEEN moment AND least(cutoff,contact_limit)-1 THEN
    RAISE EXCEPTION 'late transfer' USING ERRCODE='TM001';
  END IF;
  RETURN 'ok';
END
$$;
-- next
CREATE FUNCTION tm.check_transfer_deadline() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Waits later in this same transaction must not commit expired authority.
  IF EXISTS(SELECT FROM tm.room WHERE id=OLD.room AND host=(OLD.recipient).person
      AND version=OLD.version+1 AND state='active') AND tm.now_ms()>=OLD.expires THEN
    RAISE EXCEPTION 'expired transfer' USING ERRCODE='TM001';
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE CONSTRAINT TRIGGER transfer_deadline AFTER DELETE ON tm.host_transfer
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tm.check_transfer_deadline();
-- next
CREATE OR REPLACE FUNCTION tm.participant_view(q tm.room,actor tm.member,moment bigint,can_delegate boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',m.alias,'revision',m.revision,'name',m.label,'role',m.role,
      'state',CASE WHEN m.person=q.host AND NOT tm.present(q,moment) THEN 'reconnecting' ELSE m.state END,
      'eligible',CASE WHEN NOT can_delegate OR m.state<>'connected' THEN false
        WHEN m.role='participant' THEN tm.delegation_target(m.room,m.device,m.account,moment)
        WHEN m.role='coHost' THEN tm.transfer_party_at(q,m.person,moment) IS NOT NULL
          AND tm.transfer_party_at(q,q.host,moment) IS NOT NULL
          AND NOT EXISTS(SELECT FROM tm.room other WHERE other.creator=sha256(uuid_send(m.account))
            AND other.closed_ms IS NULL)
        ELSE false END)
      ORDER BY (m.person=q.host) DESC,m.waiting_until,m.alias),'[]'::jsonb)
    FROM tm.member m WHERE m.room=q.id AND (
      m.state IN ('connected','reconnecting')
      OR actor.role IN ('host','anonymousHost','coHost') AND m.state IN ('waiting','approved','admitted'))
$$;
-- next
ALTER FUNCTION tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)
  RENAME TO peer_control;
-- next
REVOKE EXECUTE ON FUNCTION tm.peer_control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)
  FROM tm_runtime;
-- next
CREATE FUNCTION tm.control(op text,handle bytea,pre bytea,host_handle bytea,guest bytea,ref text,
  room_version integer,actor_revision integer,target_alias uuid,target_revision integer,k uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  x tm.host_transfer;
  q tm.room;
  result jsonb;
  outcome text;
  actor uuid;
BEGIN
  IF op IN ('transfer-offer','transfer-accept','transfer-decline','transfer-cancel') THEN
    IF pre IS NOT NULL OR handle IS NULL THEN RETURN '{"error":"denied"}'; END IF;
    outcome:=tm.transfer_owner(op,handle,ref,room_version,actor_revision,target_alias,target_revision,k);
    IF outcome<>'ok' THEN RETURN jsonb_build_object('error',outcome); END IF;
    op:='sync';
  END IF;
  result:=tm.peer_control(op,handle,pre,host_handle,guest,ref,room_version,actor_revision,target_alias,target_revision,k);
  IF outcome='ok' AND (result->>'kind') IS DISTINCT FROM 'snapshot' THEN
    RAISE EXCEPTION 'invalidated transfer' USING ERRCODE='TM001';
  END IF;
  -- peer_control has already checked the session, swept the room and acquired its lock.
  IF result->>'kind'='snapshot' AND result->>'role' IN ('host','coHost') THEN
    SELECT * INTO q FROM tm.room WHERE public_ref=result->>'room';
    SELECT * INTO x FROM tm.host_transfer WHERE room=q.id;
    IF FOUND THEN
      actor:=(result->>'self')::uuid;
      IF tm.transfer_live(q,x,tm.now_ms()) IS NOT TRUE THEN
        DELETE FROM tm.host_transfer WHERE room=q.id;
      ELSIF actor IN ((x.sender).alias,(x.recipient).alias) THEN
        result:=result||jsonb_build_object('transfer',jsonb_build_object('id',x.id,'until',x.expires,
          'peer',CASE WHEN actor=(x.sender).alias THEN (x.recipient).alias ELSE (x.sender).alias END));
      END IF;
    END IF;
  END IF;
  RETURN result;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)
  TO tm_runtime;
