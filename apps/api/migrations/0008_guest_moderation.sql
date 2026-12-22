ALTER TABLE tm.share ADD COLUMN allow_guests boolean NOT NULL DEFAULT false;
-- next
ALTER TABLE tm.share ALTER COLUMN allow_guests SET DEFAULT true;
-- next
ALTER TABLE tm.member
  ADD COLUMN alias uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  ADD COLUMN label text CHECK (label IS NULL OR role='guest' AND char_length(label) BETWEEN 1 AND 48
    AND label=btrim(label) AND label !~ '[[:cntrl:]]'),
  ADD COLUMN guest_key bytea UNIQUE CHECK(guest_key IS NULL OR role='guest' AND octet_length(guest_key)=32),
  ADD COLUMN anchor bytea CHECK (anchor IS NULL OR role='guest' AND octet_length(anchor)=32),
  ADD COLUMN entry_key uuid,
  ADD COLUMN request_hash bytea,
  ADD COLUMN entered bigint,
  ADD COLUMN queued_until bigint,
  ADD COLUMN contact bigint,
  ADD COLUMN away boolean NOT NULL DEFAULT false,
  ADD COLUMN offered_until bigint,
  ADD COLUMN departure text CHECK(departure IN ('rejected','expired','left','removed','withdrawn')),
  ADD UNIQUE(anchor,entry_key),
  ADD CHECK (guest_key IS NULL OR (anchor IS NOT NULL AND entry_key IS NOT NULL AND entered IS NOT NULL
    AND request_hash IS NOT NULL AND octet_length(request_hash)=32));
-- next
CREATE UNIQUE INDEX active_guest_browser ON tm.member(anchor)
  WHERE anchor IS NOT NULL AND state NOT IN ('left','removed');
-- next
CREATE INDEX account_room_recovery ON tm.device(account_session) WHERE account_session IS NOT NULL;
-- next
CREATE FUNCTION tm.member_transition() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NOT EXISTS(SELECT FROM tm.room WHERE id=NEW.room AND public_ref IS NOT NULL) THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND (OLD.state,OLD.role) IS DISTINCT FROM (NEW.state,NEW.role) THEN
    NEW.revision:=greatest(OLD.revision+1,NEW.revision);
    NEW.offered_until:=NULL;
  END IF;
  IF NEW.state='waiting' THEN
    IF TG_OP='INSERT' OR OLD.state='left' THEN
      NEW.queued_until:=NEW.waiting_until;
      NEW.departure:=NULL;
    ELSE
      NEW.waiting_until:=least(NEW.waiting_until,OLD.queued_until);
    END IF;
  ELSIF NEW.state='approved' THEN
    -- Include requests that predate this migration. Requeue never buys another five minutes.
    NEW.queued_until:=coalesce(OLD.queued_until,OLD.waiting_until);
    NEW.until_ms:=least(NEW.until_ms,NEW.queued_until);
  ELSIF NEW.state IN ('removed','left') THEN
    NEW.label:=NULL;
    IF NEW.role='coHost' THEN NEW.role:='participant'; END IF;
    IF NEW.request_hash IS NOT NULL THEN NEW.request_hash:=sha256(uuid_send(NEW.alias)); END IF;
    NEW.departure:=CASE WHEN NEW.state='removed' THEN 'removed' ELSE coalesce(NEW.departure,'expired') END;
  END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER zz_member_transition BEFORE INSERT OR UPDATE OF role,state ON tm.member
  FOR EACH ROW EXECUTE FUNCTION tm.member_transition();
-- next
CREATE FUNCTION tm.expire_control() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Bound the contact gap from the last successful request, never from a retry.
  UPDATE tm.member SET state='reconnecting',until_ms=least(contact+60000,NEW.deadline)
    WHERE room=NEW.id AND person<>NEW.host AND state='connected' AND contact+20000<=NEW.observed;
  UPDATE tm.member m SET state='left',ticket=NULL,issuer=NULL,issuer_epoch=NULL,until_ms=NULL
    WHERE room=NEW.id AND person<>NEW.host AND state NOT IN ('left','removed') AND (
      state='reconnecting' AND until_ms<=NEW.observed
      OR state IN ('waiting','approved') AND queued_until<=NEW.observed
      OR NOT EXISTS(SELECT FROM tm.device d WHERE d.room=m.room AND d.id=m.device
        AND NOT d.revoked AND d.epoch=m.device_epoch AND d.expires>NEW.observed));
  -- A lost host connection cannot leave outstanding approvals redeemable after recovery.
  IF NEW.seen+20000<=NEW.observed THEN
    UPDATE tm.member SET state='waiting',issuer=NULL,issuer_epoch=NULL,ticket=NULL,until_ms=NULL
      WHERE room=NEW.id AND state='approved';
    UPDATE tm.member SET offered_until=NULL,revision=revision+1 WHERE room=NEW.id AND offered_until IS NOT NULL;
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE TRIGGER expire_control AFTER UPDATE OF observed ON tm.room
  FOR EACH ROW WHEN(NEW.public_ref IS NOT NULL AND NEW.closed_ms IS NULL)
  EXECUTE FUNCTION tm.expire_control();
-- next
CREATE FUNCTION tm.guest_request(pre bytea,previous bytea,grant_bytes bytea,lookup bytea,k uuid,display_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  r uuid;
  previous_room uuid;
  q tm.room;
  link tm.share;
  m tm.member;
  moment bigint;
  who bytea:=sha256(pre);
  browser_id uuid:=encode(substring(who for 16),'hex')::uuid;
  payload bytea:=sha256(lookup||convert_to(display_name,'UTF8'));
  failures integer;
  last_failure bigint;
  denied constant jsonb:='{"error":"invalid_meeting"}';
BEGIN
  IF pre IS NULL OR octet_length(pre)<>32 OR grant_bytes IS NULL OR octet_length(grant_bytes)<>32
    OR lookup IS NULL OR octet_length(lookup)<>32 OR k IS NULL OR display_name IS NULL OR
    char_length(display_name) NOT BETWEEN 1 AND 48 OR display_name<>btrim(display_name)
    OR display_name ~ '[[:cntrl:]]' THEN RETURN denied; END IF;
  PERFORM pg_advisory_xact_lock(21871,3);
  moment:=tm.now_ms();
  DELETE FROM tm.lookup_failure f WHERE f.moment<=tm.now_ms()-600000;
  SELECT count(*),max(f.moment) INTO failures,last_failure FROM tm.lookup_failure f WHERE f.actor=browser_id;
  IF failures>=5 OR (SELECT count(*) FROM tm.lookup_failure)>=20 OR moment<last_failure+250*(1<<failures)
    THEN RETURN denied; END IF;
  SELECT room INTO r FROM tm.share WHERE link_digest=lookup OR code_digest=lookup;
  -- Retire a stale binding even if its old room has no other observers.
  SELECT room INTO previous_room FROM tm.member WHERE anchor=who AND state NOT IN ('left','removed');
  PERFORM FROM tm.room WHERE id IN (r,previous_room) ORDER BY id FOR UPDATE;
  moment:=tm.now_ms();
  UPDATE tm.room SET observed=moment WHERE id IN (r,previous_room) AND closed_ms IS NULL;
  SELECT * INTO q FROM tm.room WHERE id=r;
  SELECT * INTO link FROM tm.share WHERE room=r AND allow_guests AND NOT revoked AND issued<=moment
    AND expires>moment AND (link_digest=lookup OR code_digest=lookup AND code_until>moment) FOR UPDATE;
  IF NOT FOUND OR q.locked OR q.closed_ms IS NOT NULL OR q.creator=who THEN
    INSERT INTO tm.lookup_failure VALUES(browser_id,moment);
    RETURN denied;
  END IF;
  SELECT * INTO m FROM tm.member WHERE anchor=who AND entry_key=k;
  IF FOUND THEN
    IF m.room=r AND m.request_hash=payload AND m.guest_key=sha256(previous)
      AND m.state='waiting' THEN RETURN jsonb_build_object('kind','lobby','room',q.public_ref,'issued',false); END IF;
    RETURN denied;
  END IF;
  IF link.uses>=100 OR (SELECT count(*) FROM tm.member WHERE room=r AND state='waiting')>=100
    OR EXISTS(SELECT FROM tm.member WHERE anchor=who AND
       (state NOT IN ('left','removed') OR room=r AND state='removed'))
    OR (SELECT count(*) FROM tm.member WHERE anchor=who AND entered>moment-600000)>=4
    THEN RETURN denied; END IF;
  m.person:=gen_random_uuid();
  m.invite:=gen_random_uuid();
  INSERT INTO tm.invite(room,id,person,expires,source)
    VALUES(r,m.invite,m.person,least(link.expires,q.deadline),link.id);
  INSERT INTO tm.member(room,person,device,role,invite,state,label,guest_key,anchor,entry_key,request_hash,entered)
    VALUES(r,m.person,gen_random_uuid(),'guest',m.invite,'waiting',display_name,sha256(grant_bytes),who,k,payload,moment)
    RETURNING * INTO m;
  INSERT INTO tm.device(room,id,person,expires) VALUES(r,m.device,m.person,moment+600000);
  UPDATE tm.share SET uses=uses+1 WHERE room=r AND id=link.id;
  IF tm.now_ms()>=least(link.expires,CASE WHEN lookup=link.code_digest THEN link.code_until END,
      coalesce(q.deadline,q.created_ms+600000),q.seen+60000)
    THEN RAISE EXCEPTION 'late request' USING ERRCODE='TM001'; END IF;
  RETURN jsonb_build_object('kind','lobby','room',q.public_ref,'issued',true);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.guest_request(bytea,bytea,bytea,bytea,uuid,text) TO tm_runtime;
-- next
CREATE FUNCTION tm.present(q tm.room, moment bigint) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT q.state='active' AND q.seen+20000>moment AND EXISTS (
    SELECT FROM tm.member WHERE room=q.id AND person=q.host AND state='connected' AND NOT away)
$$;
-- next
CREATE FUNCTION tm.clear_issued(r uuid, device_id uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  UPDATE tm.member SET state=CASE WHEN state='approved' THEN 'waiting' ELSE 'left' END,
    ticket=NULL,issuer=NULL,issuer_epoch=NULL,until_ms=NULL
    WHERE room=r AND issuer=device_id AND state IN ('approved','admitted');
END
$$;
-- next
CREATE FUNCTION tm.moderate(q tm.room,actor tm.member,s tm.account_session,op text,
  target_alias uuid,revision_expected integer,k uuid,moment bigint)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  target tm.member;
  result jsonb;
  done integer:=0;
  skipped integer:=0;
  present boolean:=tm.present(q,moment);
BEGIN
  IF q.state<>'active' OR actor.role NOT IN ('host','anonymousHost','coHost')
    OR actor.state<>'connected' OR actor.away OR k IS NULL OR op IS NULL
    OR (NOT present AND op NOT IN ('remove','lock'))
    THEN RETURN 'denied'; END IF;
  IF op IN ('lock','unlock') THEN
    IF q.locked=(op='lock') THEN RETURN 'stale'; END IF;
    UPDATE tm.room SET locked=(op='lock'),version=version+1 WHERE id=q.id;
    IF op='lock' THEN
      UPDATE tm.member SET state='waiting',ticket=NULL,issuer=NULL,issuer_epoch=NULL,until_ms=NULL
        WHERE room=q.id AND state='approved';
      INSERT INTO tm.invalidation VALUES(q.id,q.id,'locked',q.version+1);
    END IF;
    RETURN 'ok';
  END IF;
  IF op='all' THEN
    IF q.locked THEN RETURN 'locked'; END IF;
    -- Room version fences repeated bulk submissions. Stable order and at most 100 candidates.
    UPDATE tm.room SET version=version+1 WHERE id=q.id;
    FOR target IN SELECT * FROM tm.member WHERE room=q.id AND state='waiting'
      ORDER BY waiting_until,alias LIMIT 100 FOR UPDATE
    LOOP
      IF target.waiting_until<=tm.now_ms() OR EXISTS(SELECT FROM tm.removal WHERE room=q.id AND person=target.person)
        THEN skipped:=skipped+1; CONTINUE; END IF;
      result:=tm.reserve(q,actor,target,target.invite,target.revision,gen_random_uuid(),moment);
      IF result->>'code'='reserved' THEN done:=done+1; ELSE skipped:=skipped+1; END IF;
    END LOOP;
    RETURN 'bulk:'||done||':'||skipped;
  END IF;
  SELECT * INTO target FROM tm.member WHERE room=q.id AND alias=target_alias FOR UPDATE;
  IF NOT FOUND OR target.person=actor.person OR target.revision IS DISTINCT FROM revision_expected
    OR target.state IN ('removed','left') OR target.person=q.host
    OR EXISTS(SELECT FROM tm.removal WHERE room=q.id AND person=target.person)
    THEN RETURN 'stale'; END IF;
  IF op='demote' AND actor.role='host' AND target.role='coHost' THEN
    PERFORM tm.clear_issued(q.id,target.device);
    UPDATE tm.member SET role='participant',revision=revision+1 WHERE room=q.id AND person=target.person;
    RETURN 'ok';
  END IF;
  IF target.role NOT IN ('participant','guest') THEN RETURN 'denied'; END IF;
  CASE op
    WHEN 'offer' THEN
      IF actor.role<>'host' OR target.role<>'participant' OR target.state<>'connected'
        OR moment>=s.issued+300000 OR NOT EXISTS (
          SELECT FROM tm.email_identity e JOIN tm.device d ON d.room=q.id AND d.id=target.device
            JOIN tm.account_session x ON x.id=d.account_session
          WHERE e.account=target.account AND e.verified AND x.issued+300000>moment)
        THEN RETURN 'denied'; END IF;
      UPDATE tm.member SET offered_until=least(moment+60000,s.issued+300000,q.deadline),revision=revision+1
        WHERE room=q.id AND person=target.person;
    WHEN 'admit' THEN
      IF target.state<>'waiting' THEN RETURN 'stale'; END IF;
      result:=tm.reserve(q,actor,target,target.invite,revision_expected,k,moment);
      IF result->>'code' IN ('locked','capacity_full') THEN RETURN result->>'code'; END IF;
      IF result->>'code'<>'reserved' THEN RETURN 'denied'; END IF;
    WHEN 'reject' THEN
      IF target.state NOT IN ('waiting','approved') THEN RETURN 'stale'; END IF;
      UPDATE tm.member SET state='left',departure='rejected',ticket=NULL,issuer=NULL,issuer_epoch=NULL,until_ms=NULL
        WHERE room=q.id AND person=target.person;
    WHEN 'remove' THEN
      result:=tm.apply_command(q.id,actor.device,actor.device_epoch,'remove',target.person,revision_expected,NULL,NULL);
      IF result->>'code'<>'ok' THEN RETURN 'denied'; END IF;
    ELSE RETURN 'denied';
  END CASE;
  RETURN 'ok';
END
$$;
-- next
CREATE FUNCTION tm.participant_view(q tm.room,actor tm.member,moment bigint,can_delegate boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',m.alias,'revision',m.revision,'name',m.label,'role',m.role,
      'state',CASE WHEN m.person=q.host AND NOT tm.present(q,moment) THEN 'reconnecting' ELSE m.state END,
      'eligible',can_delegate AND m.role='participant' AND m.state='connected'
        AND EXISTS(SELECT FROM tm.email_identity e JOIN tm.device d ON d.room=m.room AND d.id=m.device
          JOIN tm.account_session x ON x.id=d.account_session
          WHERE e.account=m.account AND e.verified AND x.issued+300000>moment))
      ORDER BY (m.person=q.host) DESC,m.waiting_until,m.alias),'[]'::jsonb)
    FROM tm.member m WHERE m.room=q.id AND (
      m.state IN ('connected','reconnecting')
      OR actor.role IN ('host','anonymousHost','coHost') AND m.state IN ('waiting','approved','admitted'))
$$;
-- next
CREATE FUNCTION tm.control(op text,handle bytea,pre bytea,host_handle bytea,guest bytea,ref text,
  room_version integer,actor_revision integer,target_alias uuid,target_revision integer,k uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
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
      IF m.role<>'participant' OR m.state<>'connected' OR NOT verified OR moment>=s.issued+300000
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
    'offer',coalesce(m.offered_until>moment AND s.issued+300000>moment AND tm.present(q,moment),false),
    'locked',attending AND q.locked,'present',attending AND tm.present(q,moment),
    'people',CASE WHEN attending THEN tm.participant_view(q,m,moment,
      m.role='host' AND verified AND s.issued+300000>moment) ELSE '[]'::jsonb END,
    'count',CASE WHEN attending THEN (SELECT count(*) FROM tm.member WHERE room=r AND state IN ('connected','reconnecting')) ELSE 0 END,
    'codeUntil',CASE WHEN owner THEN (SELECT code_until FROM tm.share WHERE room=r AND NOT revoked) END,
    'outcome',result);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid) TO tm_runtime;
