ALTER TABLE tm.device ADD COLUMN meeting_proof bigint
  CHECK (meeting_proof IS NULL OR (account_session IS NOT NULL AND NOT revoked AND meeting_proof>0));
-- next
CREATE FUNCTION tm.forget_meeting_proof() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  NEW.meeting_proof:=NULL;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER forget_meeting_proof BEFORE UPDATE OF account_session,revoked ON tm.device
  FOR EACH ROW EXECUTE FUNCTION tm.forget_meeting_proof();
-- next
CREATE FUNCTION tm.meeting_fresh_until(s tm.account_session,d tm.device) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN s.id=d.account_session AND NOT d.revoked AND NOT (s.federated OR s.via_passkey)
    THEN least(greatest(s.issued,d.meeting_proof)+300000,tm.session_until(s),d.expires)
    ELSE 0 END
$$;
-- next
CREATE FUNCTION tm.meeting_renew_by(s tm.account_session,d tm.device,q tm.room) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  -- Only the idle cap can move. Never turn a shorter independent grant into a longer one.
  SELECT CASE WHEN d.account_session=s.id AND d.expires=s.activity+1800000
    AND d.expires<least(q.deadline,s.issued+43200000,
      (SELECT e.created_ms+86400000 FROM tm.email_identity e WHERE e.account=s.account AND NOT e.verified))
    THEN d.expires END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.delegation_target(room_id uuid,device_id uuid,account_id uuid,moment bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM tm.email_identity e JOIN tm.device d ON d.room=room_id AND d.id=device_id
    JOIN tm.account_session x ON x.id=d.account_session
    WHERE e.account=account_id AND x.account=e.account AND e.verified AND NOT d.revoked
      AND NOT (x.via_passkey OR x.federated) AND tm.meeting_fresh_until(x,d)>moment)
$$;
-- next
CREATE OR REPLACE FUNCTION tm.transfer_party_at(q tm.room,p uuid,moment bigint)
RETURNS tm.transfer_party LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT m.person,m.alias,m.revision,m.account,d.id,d.epoch,s.id,a.session_epoch,sha256(s.digest),
    least(q.deadline,d.expires,tm.session_until(s),tm.meeting_fresh_until(s,d))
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
    AND NOT s.federated AND NOT s.via_passkey AND tm.meeting_fresh_until(s,d)>moment
    AND tm.session_valid(s,a.session_epoch,moment) AND tm.account_allowed(a.id,a.session_epoch,moment)
    AND NOT EXISTS(SELECT FROM tm.removal WHERE room=m.room AND person=m.person)
$$;
-- next
CREATE OR REPLACE FUNCTION tm.root_moderate(q tm.room,actor tm.member,s tm.account_session,op text,
  target_alias uuid,revision_expected integer,k uuid,moment bigint)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  target tm.member;
  cutoff bigint;
BEGIN
  IF op<>'offer' THEN
    RETURN tm.moderate_member(q,actor,s,op,target_alias,revision_expected,k,moment);
  END IF;
  IF actor.role<>'host' OR q.host<>actor.person OR NOT tm.present(q,moment)
    OR actor.away OR actor.state<>'connected' OR k IS NULL THEN RETURN 'denied'; END IF;
  SELECT * INTO target FROM tm.member WHERE room=q.id AND alias=target_alias FOR UPDATE;
  IF NOT FOUND OR target.revision IS DISTINCT FROM revision_expected THEN RETURN 'stale'; END IF;
  IF target.role<>'participant' OR target.state<>'connected' OR target.breakout IS NOT NULL
    OR EXISTS(SELECT FROM tm.removal WHERE room=q.id AND person=target.person)
    OR NOT tm.delegation_target(q.id,target.device,target.account,moment) THEN RETURN 'denied'; END IF;
  SELECT least(q.deadline,moment+60000,tm.meeting_fresh_until(s,src),tm.meeting_fresh_until(x,d))
    INTO cutoff FROM tm.device src JOIN tm.device d ON d.room=src.room
    JOIN tm.account_session x ON x.id=d.account_session
    WHERE src.room=q.id AND src.id=actor.device AND d.id=target.device AND d.epoch=target.device_epoch;
  IF cutoff IS NULL OR cutoff<=tm.now_ms() THEN RETURN 'denied'; END IF;
  UPDATE tm.member SET offered_until=cutoff,revision=revision+1 WHERE room=q.id AND person=target.person;
  RETURN 'ok';
END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.local_control(op text,handle bytea,pre bytea,host_handle bytea,guest bytea,ref text,
  room_version integer,actor_revision integer,target_alias uuid,target_revision integer,k uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
-- Preserve 0008's authenticated inner control path and all outer wrappers.
-- Use the scoped proof for acceptance and projection.
DECLARE
  a tm.account;
  s tm.account_session;
  verified boolean;
  q tm.room;
  d tm.device;
  m tm.member;
  r uuid;
  device_id uuid;
  moment bigint;
  deadline_ms bigint;
  personal bigint;
  owner boolean;
  attending boolean;
  result text:='ok';
  denied constant jsonb:='{"error":"denied"}';
  stale constant jsonb:='{"error":"stale"}';
BEGIN
  IF current_setting('transaction_isolation')<>'read committed'
    OR (handle IS NULL)=(pre IS NULL) OR octet_length(coalesce(handle,pre))<>32
    OR op IS NULL OR (ref IS NULL AND op<>'restore')
    THEN RETURN denied; END IF;
  IF handle IS NOT NULL THEN
    SELECT * INTO a FROM tm.account WHERE id=(SELECT account FROM tm.account_session
      WHERE digest=sha256(handle)) FOR UPDATE;
    SELECT * INTO s FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR SHARE;
    SELECT e.verified INTO verified FROM tm.email_identity e WHERE e.account=a.id FOR SHARE;
    IF verified IS NULL OR tm.session_valid(s,a.session_epoch,tm.now_ms()) IS NOT TRUE
      THEN RETURN '{"error":"expired"}'; END IF;
  END IF;
  SELECT x.id,z.id INTO r,device_id FROM tm.room x JOIN tm.device z ON z.room=x.id
    JOIN tm.member y ON y.room=x.id AND y.person=z.person AND y.device=z.id
    WHERE x.public_ref IS NOT NULL AND z.account_session IS NOT DISTINCT FROM s.id
      AND (ref=x.public_ref OR ref IS NULL AND x.closed_ms IS NULL AND y.state NOT IN ('left','removed'))
      AND ((y.account=a.id AND (y.role NOT IN ('host','coHost') OR verified))
        OR y.role='anonymousHost' AND x.host_digest=sha256(host_handle)
          AND x.creator=coalesce(sha256(uuid_send(a.id)),sha256(pre))
        OR y.role='guest' AND pre IS NOT NULL AND y.anchor=sha256(pre) AND y.guest_key=sha256(guest))
    ORDER BY (y.person=x.host) DESC,x.created_ms DESC LIMIT 1;
  IF NOT FOUND THEN
    IF op='restore' THEN RETURN '{"kind":"idle"}'; END IF;
    RETURN denied;
  END IF;
  PERFORM FROM tm.device WHERE room=r AND id=device_id FOR UPDATE;
  PERFORM FROM tm.room WHERE id=r FOR UPDATE;
  moment:=tm.now_ms();
  IF handle IS NOT NULL AND NOT tm.session_valid(s,a.session_epoch,moment) THEN RETURN '{"error":"expired"}'; END IF;
  SELECT * INTO d FROM tm.device WHERE room=r AND id=device_id;
  IF NOT FOUND OR d.account_session IS DISTINCT FROM s.id OR d.revoked THEN RETURN denied; END IF;
  UPDATE tm.room SET observed=moment WHERE id=r AND closed_ms IS NULL;
  PERFORM tm.sweep(r,moment);
  SELECT * INTO q FROM tm.room WHERE id=r;
  SELECT * INTO m FROM tm.member WHERE room=r AND person=d.person;
  IF NOT FOUND OR d.epoch<>m.device_epoch THEN RETURN denied; END IF;
  IF q.closed_ms IS NOT NULL THEN RETURN jsonb_build_object('kind','terminal','reason',q.state); END IF;
  IF m.state IN ('left','removed') THEN
    RETURN jsonb_build_object('kind','terminal','reason',coalesce(m.departure,'expired'));
  END IF;
  IF d.expires<=moment OR EXISTS(SELECT FROM tm.removal WHERE room=r AND person=m.person)
    THEN RETURN denied; END IF;
  owner:=q.host=m.person;
  deadline_ms:=coalesce(q.deadline,q.created_ms+600000);
  personal:=least(deadline_ms,d.expires,CASE WHEN owner AND q.host_digest IS NOT NULL THEN q.host_activity+600000 END);
  IF op NOT IN ('restore','sync') THEN
    IF actor_revision IS DISTINCT FROM m.revision OR room_version IS DISTINCT FROM q.version OR k IS NULL
      THEN RETURN stale; END IF;
    IF op IN ('withdraw','leave') THEN
      IF owner OR (op='withdraw')<>(m.state IN ('waiting','approved','admitted')) THEN RETURN denied; END IF;
      PERFORM tm.clear_issued(r,m.device);
      UPDATE tm.member SET state='left',departure=CASE WHEN op='leave' THEN 'left' ELSE 'withdrawn' END,
        ticket=NULL,issuer=NULL,issuer_epoch=NULL,until_ms=NULL WHERE room=r AND person=m.person;
      RETURN jsonb_build_object('kind','terminal','reason',CASE WHEN op='leave' THEN 'left' ELSE 'withdrawn' END);
    ELSIF op IN ('redeem','connect','resume','disconnect') THEN
      IF owner AND op='disconnect' AND q.state='active' THEN
        UPDATE tm.member SET state='waiting',issuer=NULL,issuer_epoch=NULL,ticket=NULL,until_ms=NULL
          WHERE room=r AND state='approved';
        UPDATE tm.member SET away=true,revision=revision+1 WHERE room=r AND person=m.person;
        UPDATE tm.member SET offered_until=NULL,revision=revision+1 WHERE room=r AND offered_until IS NOT NULL;
      ELSE
        IF owner OR m.state NOT IN ('connected','approved','admitted','reconnecting') OR q.state<>'active'
          OR op IN ('redeem','connect') AND NOT tm.present(q,moment)
          THEN RETURN denied; END IF;
        result:=tm.apply_command(r,m.device,m.device_epoch,op,m.person,m.revision,m.ticket,NULL)->>'code';
        IF result<>'ok' THEN RETURN denied; END IF;
      END IF;
    ELSIF op='accept' THEN
      IF m.role<>'participant' OR m.state<>'connected' OR NOT verified OR moment>=tm.meeting_fresh_until(s,d)
        OR m.offered_until IS NULL OR m.offered_until<=moment OR NOT tm.present(q,moment)
        OR q.host_role<>'host' THEN RETURN denied; END IF;
      UPDATE tm.member SET role='coHost' WHERE room=r AND person=m.person;
    ELSIF op='stay' THEN
      IF m.role='guest' AND m.state='connected' AND d.expires-moment<=120000 THEN
        UPDATE tm.device SET expires=least(moment+600000,m.entered+3600000) WHERE room=r AND id=m.device;
      ELSIF NOT (owner AND q.host_digest IS NOT NULL) THEN RETURN denied; END IF;
    ELSE
      result:=tm.moderate(q,m,s,op,target_alias,target_revision,k,moment);
      IF result NOT LIKE 'bulk:%' AND result<>'ok' THEN RETURN jsonb_build_object('error',result); END IF;
    END IF;
  END IF;
  IF owner AND op<>'disconnect' THEN
    UPDATE tm.room SET seen=CASE WHEN state='active' THEN moment END,
      host_activity=CASE WHEN op IN ('restore','sync') THEN host_activity ELSE moment END WHERE id=r;
    IF m.away THEN UPDATE tm.member SET away=false,revision=revision+1 WHERE room=r AND person=m.person; END IF;
  END IF;
  IF NOT owner THEN
    UPDATE tm.member SET contact=moment WHERE room=r AND person=m.person AND state='connected';
  END IF;
  SELECT * INTO STRICT q FROM tm.room WHERE id=r;
  SELECT * INTO STRICT m FROM tm.member WHERE room=r AND person=d.person;
  SELECT * INTO STRICT d FROM tm.device WHERE room=r AND id=device_id;
  IF tm.now_ms()>=personal THEN RAISE EXCEPTION 'late operation' USING ERRCODE='TM001'; END IF;
  attending:=m.state='connected' AND NOT m.away;
  RETURN jsonb_build_object('kind','snapshot','room',q.public_ref,'version',q.version,
    'revision',m.revision,'self',m.alias,'role',m.role,
    'status',CASE WHEN m.away THEN 'reconnecting' ELSE m.state END,
    'now',tm.now_ms(),'deadline',deadline_ms,'until',least(deadline_ms,d.expires,m.until_ms,m.waiting_until,
      CASE WHEN owner AND q.host_digest IS NOT NULL THEN q.host_activity+600000 END),
    'offer',coalesce(m.offered_until>moment AND tm.meeting_fresh_until(s,d)>moment AND tm.present(q,moment),false),
    'locked',attending AND q.locked,'present',attending AND tm.present(q,moment),
    'people',CASE WHEN attending THEN tm.participant_view(q,m,moment,
      m.role='host' AND verified AND tm.meeting_fresh_until(s,d)>moment) ELSE '[]'::jsonb END,
    'count',CASE WHEN attending THEN (SELECT count(*) FROM tm.member WHERE room=r AND state IN ('connected','reconnecting')) ELSE 0 END,
    'codeUntil',CASE WHEN owner THEN (SELECT code_until FROM tm.share WHERE room=r AND NOT revoked) END,
    'outcome',result) || CASE WHEN attending AND handle IS NOT NULL THEN
      jsonb_build_object('continuity',jsonb_build_object(
        'proofUntil',CASE WHEN verified AND m.account=s.account AND q.host_role='host'
          AND NOT (s.federated OR s.via_passkey) THEN tm.meeting_fresh_until(s,d) END,
        'renewBy',tm.meeting_renew_by(s,d,q)))
    ELSE '{}'::jsonb END;
END
$$;
-- next
CREATE FUNCTION tm.check_meeting_rotation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  moment bigint:=tm.now_ms();
BEGIN
  IF moment>=OLD.expires OR NOT EXISTS(SELECT FROM tm.room q WHERE q.id=NEW.room
      AND q.state='active' AND moment>=q.observed AND moment<q.deadline
      AND (q.host_digest IS NULL OR moment<q.host_activity+600000)) THEN
    RAISE EXCEPTION 'meeting expired' USING ERRCODE='TM001';
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE CONSTRAINT TRIGGER meeting_rotation_deadline AFTER UPDATE OF expires,meeting_proof ON tm.device
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.account_session IS NOT NULL AND NOT NEW.revoked AND OLD.epoch=NEW.epoch
    AND (NEW.expires>OLD.expires OR (NEW.meeting_proof IS NOT NULL AND NEW.meeting_proof IS DISTINCT FROM OLD.meeting_proof)))
  EXECUTE FUNCTION tm.check_meeting_rotation();
-- next
CREATE FUNCTION tm.continue_meeting(handle bytea,restricted bytea,ref text,alias_expected uuid,
  room_version integer,actor_revision integer,expected bytea,replacement bytea)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  s tm.account_session;
  d tm.device;
  m tm.member;
  q tm.room;
  current_view jsonb;
  moment bigint;
  idle_limit bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR handle IS NULL OR octet_length(handle)<>32
    OR replacement IS NULL OR octet_length(replacement)<>32 OR replacement=handle OR ref IS NULL
    OR (expected IS NOT NULL AND octet_length(expected)<>32) THEN RETURN NULL; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(
    SELECT account FROM tm.account_session WHERE digest=sha256(handle)) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF expected IS NOT NULL THEN
    PERFORM FROM tm.password_credential WHERE account=a.id AND profile=1 AND verifier=expected FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  SELECT * INTO s FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Existing authenticated synchronization locks the device then root, sweeps
  -- stale leases and checks the independent host cookie for sponsored creators.
  current_view:=tm.control('sync',handle,NULL,restricted,NULL,ref,NULL,NULL,NULL,NULL,NULL);
  IF current_view->>'status' IS DISTINCT FROM 'connected' OR current_view->>'kind' IS DISTINCT FROM 'snapshot'
    OR (current_view->>'self')::uuid IS DISTINCT FROM alias_expected
    OR (current_view->>'version')::integer IS DISTINCT FROM room_version
    OR (current_view->>'revision')::integer IS DISTINCT FROM actor_revision THEN RETURN NULL; END IF;
  SELECT * INTO STRICT q FROM tm.room WHERE public_ref=ref;
  SELECT * INTO STRICT m FROM tm.member WHERE room=q.id AND alias=alias_expected;
  SELECT * INTO STRICT d FROM tm.device WHERE room=q.id AND id=m.device;
  moment:=tm.now_ms();
  IF q.state<>'active' OR d.account_session IS DISTINCT FROM s.id OR d.revoked OR d.epoch<>m.device_epoch
    OR moment<q.observed OR moment>=(current_view->>'until')::bigint
    OR NOT tm.session_valid(s,a.session_epoch,moment) OR NOT tm.account_allowed(a.id,s.account_epoch,moment)
    THEN RETURN NULL; END IF;
  idle_limit:=tm.meeting_renew_by(s,d,q);
  IF expected IS NOT NULL THEN
    IF s.federated OR s.via_passkey OR m.account IS DISTINCT FROM a.id
      OR current_view#>>'{continuity,proofUntil}' IS NULL THEN RETURN NULL; END IF;
  ELSIF idle_limit IS NULL OR moment<idle_limit-300000 THEN RETURN NULL;
  END IF;
  -- Keep session ID, account generation, original issue time and device epoch.
  -- 0004's deferred rotation guard rechecks the *old* session at commit.
  UPDATE tm.account_session SET digest=sha256(replacement),activity=moment,observed=moment
    WHERE id=s.id AND digest=sha256(handle) RETURNING * INTO STRICT s;
  UPDATE tm.device SET expires=CASE WHEN idle_limit IS NOT NULL THEN least(q.deadline,tm.session_until(s))
      ELSE expires END,meeting_proof=CASE WHEN expected IS NULL THEN meeting_proof ELSE moment END
    WHERE room=q.id AND id=d.id;
  UPDATE tm.member SET offered_until=NULL,revision=revision+1
    WHERE room=q.id AND (person=m.person OR (q.host=m.person AND offered_until IS NOT NULL));
  DELETE FROM tm.host_transfer x WHERE x.room=q.id
    AND m.person IN ((x.sender).person,(x.recipient).person);
  RETURN tm.session_until(s);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.continue_meeting(bytea,bytea,text,uuid,integer,integer,bytea,bytea) TO tm_issuer;
