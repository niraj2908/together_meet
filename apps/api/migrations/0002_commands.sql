CREATE FUNCTION tm.reserve(q tm.room, actor tm.member, applicant tm.member, link uuid,
  expected integer, request_id uuid, moment bigint) RETURNS jsonb LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
DECLARE
  prior tm.operation;
  payload bytea;
  valid_to bigint;
  held uuid;
  taken integer;
BEGIN
  IF q.locked THEN RETURN '{"code":"locked"}'; END IF;
  IF NOT EXISTS (SELECT FROM tm.member WHERE room=q.id AND person=q.host AND state='connected')
    THEN RETURN '{"code":"host_absent"}'; END IF;
  payload := sha256(convert_to(jsonb_build_array(actor.device,actor.device_epoch,
    applicant.person,link,expected)::text,'UTF8'));
  SELECT * INTO prior FROM tm.operation o WHERE o.room=q.id AND o.actor=actor.person
    AND action='reserve' AND request=request_id;
  IF FOUND AND prior.digest<>payload THEN RETURN '{"code":"key_conflict"}'; END IF;
  IF applicant.revision<>expected OR applicant.invite IS DISTINCT FROM link
    OR applicant.role NOT IN ('participant','guest') OR applicant.state NOT IN ('waiting','approved')
    THEN RETURN '{"code":"stale"}'; END IF;
  IF prior.ticket IS NOT NULL AND prior.ticket IS DISTINCT FROM applicant.ticket
    THEN RETURN '{"code":"stale"}'; END IF;
  SELECT least(moment+30000,q.deadline,i.expires,d.expires,a.expires) INTO valid_to
    FROM tm.invite i JOIN tm.device d ON d.room=i.room AND d.person=i.person
    JOIN tm.device a ON a.room=i.room AND a.id=actor.device
    WHERE i.room=q.id AND i.id=link AND i.person=applicant.person
      AND NOT i.revoked AND i.expires>moment AND d.id=applicant.device
      AND d.epoch=applicant.device_epoch AND NOT d.revoked AND d.expires>moment;
  IF NOT FOUND THEN RETURN '{"code":"ineligible"}'; END IF;
  IF applicant.state='approved' THEN
    IF applicant.issuer<>actor.device OR applicant.issuer_epoch<>actor.device_epoch
      THEN RETURN '{"code":"stale"}'; END IF;
    held:=applicant.ticket;
    valid_to:=applicant.until_ms;
  ELSE
    SELECT count(*) INTO taken FROM tm.member WHERE room=q.id
      AND state IN ('approved','admitted','connected','reconnecting');
    IF taken>100 THEN RAISE EXCEPTION 'corrupt occupancy'; END IF;
    IF taken=100 THEN RETURN '{"code":"capacity_full"}'; END IF;
    held:=gen_random_uuid();
    UPDATE tm.member SET state='approved',ticket=held,issuer=actor.device,
      issuer_epoch=actor.device_epoch,until_ms=valid_to
      WHERE room=q.id AND person=applicant.person;
  END IF;
  IF prior.ticket IS NULL THEN
    INSERT INTO tm.operation VALUES(q.id,actor.person,'reserve',request_id,payload,held);
  END IF;
  RETURN jsonb_build_object('code','reserved','ticket',held,'until',valid_to);
END
$$;
-- next
CREATE FUNCTION tm.command(r uuid, device_id uuid, session_epoch integer, op text,
  subject uuid, expected integer, reference uuid, request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  q tm.room;
  d tm.device;
  actor tm.member;
  target tm.member;
  moment bigint;
  check_time bigint;
  valid_to bigint;
  result jsonb:='{"code":"ok"}';
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
    OR r IS NULL OR device_id IS NULL OR session_epoch IS NULL OR subject IS NULL
    OR expected IS NULL OR op IS NULL OR op NOT IN ('reserve','redeem','connect','disconnect',
        'resume','companion','remove','revoke','revoke_invite','lock','sweep')
    OR (op='reserve') IS DISTINCT FROM (request_id IS NOT NULL)
    OR (op IN ('reserve','redeem','connect','revoke_invite')) IS DISTINCT FROM (reference IS NOT NULL)
    THEN RETURN '{"code":"denied"}'; END IF;
  -- Only self-revocation mutates a device. Other device reads are protected
  -- by the root lock since no device mutation can commit ahead of that lock.
  IF op='revoke' THEN
    PERFORM FROM tm.device WHERE room=r AND id=device_id FOR UPDATE;
  ELSE
    PERFORM FROM tm.device WHERE room=r AND id=device_id FOR SHARE;
  END IF;
  IF NOT FOUND THEN RETURN '{"code":"denied"}'; END IF;
  PERFORM FROM tm.room WHERE id=r FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"code":"denied"}'; END IF;
  -- Fresh statements after the lock. Never rely on a pre-wait snapshot.
  SELECT * INTO q FROM tm.room WHERE id=r;
  SELECT * INTO d FROM tm.device WHERE room=r AND id=device_id;
  moment:=tm.now_ms();
  IF moment<greatest(q.observed,q.started) THEN RETURN '{"code":"clock_error"}'; END IF;
  IF d.revoked OR d.epoch<>session_epoch OR d.expires<=moment
    THEN RETURN '{"code":"denied"}'; END IF;
  UPDATE tm.room SET observed=moment WHERE id=r;
  PERFORM tm.sweep(r,moment);
  SELECT * INTO q FROM tm.room WHERE id=r;
  IF q.state<>'active' THEN RETURN '{"code":"closed"}'; END IF;
  SELECT * INTO actor FROM tm.member WHERE room=r AND person=d.person;
  SELECT * INTO target FROM tm.member WHERE room=r AND person=subject;
  IF NOT FOUND OR actor.person IS NULL OR EXISTS
    (SELECT FROM tm.removal WHERE room=r AND person IN (actor.person,subject))
    THEN RETURN '{"code":"denied"}'; END IF;
  IF op NOT IN ('companion','revoke') AND
    (actor.device<>device_id OR actor.device_epoch<>session_epoch)
    THEN RETURN '{"code":"denied"}'; END IF;
  IF op IN ('reserve','remove','revoke_invite','lock','sweep') THEN
    IF actor.role NOT IN ('host','anonymousHost','coHost') OR actor.state<>'connected'
      THEN RETURN '{"code":"denied"}'; END IF;
  ELSIF subject<>actor.person THEN RETURN '{"code":"denied"}';
  END IF;
  IF op<>'reserve' AND expected<>target.revision THEN RETURN '{"code":"stale"}'; END IF;
  valid_to:=least(q.deadline,d.expires);
  CASE op
    WHEN 'reserve' THEN
      result:=tm.reserve(q,actor,target,reference,expected,request_id,moment);
      IF result->>'code'='reserved' THEN valid_to:=(result->>'until')::bigint; END IF;
    WHEN 'lock' THEN
      IF subject<>actor.person THEN RETURN '{"code":"denied"}'; END IF;
      IF NOT q.locked THEN
        UPDATE tm.room SET locked=true WHERE id=r;
        UPDATE tm.member SET state='waiting',revision=revision+1,ticket=NULL,until_ms=NULL,
          issuer=NULL,issuer_epoch=NULL WHERE room=r AND state='approved';
        INSERT INTO tm.invalidation VALUES(r,r,'locked',1);
      END IF;
    WHEN 'remove' THEN
      IF target.role NOT IN ('guest','participant') THEN RETURN '{"code":"denied"}'; END IF;
      INSERT INTO tm.removal VALUES(r,subject,target.revision+1);
      UPDATE tm.member SET state='removed',revision=revision+1,until_ms=NULL,ticket=NULL,
        issuer=NULL,issuer_epoch=NULL WHERE room=r AND person=subject;
      INSERT INTO tm.invalidation VALUES(r,subject,'removed',target.revision+1);
    WHEN 'revoke_invite' THEN
      UPDATE tm.invite SET revoked=true WHERE room=r AND person=subject AND id=reference;
      IF NOT FOUND THEN RETURN '{"code":"denied"}'; END IF;
      INSERT INTO tm.invalidation VALUES(r,reference,'invite',1) ON CONFLICT DO NOTHING;
      PERFORM tm.sweep(r,moment);
    WHEN 'revoke' THEN
      UPDATE tm.device SET revoked=true,epoch=epoch+1 WHERE room=r AND id=device_id;
      INSERT INTO tm.invalidation VALUES(r,device_id,'revoked',session_epoch+1);
      PERFORM tm.sweep(r,moment);
    WHEN 'redeem' THEN
      IF q.locked OR actor.state<>'approved' OR actor.ticket<>reference
        OR NOT EXISTS (SELECT FROM tm.member WHERE room=r AND person=q.host AND state='connected')
        THEN RETURN '{"code":"denied"}'; END IF;
      valid_to:=least(valid_to,actor.until_ms,moment+15000);
      UPDATE tm.member SET state='admitted',until_ms=valid_to WHERE room=r AND person=subject;
    WHEN 'connect' THEN
      IF actor.state<>'admitted' OR actor.ticket<>reference THEN RETURN '{"code":"denied"}'; END IF;
      valid_to:=least(valid_to,actor.until_ms);
      UPDATE tm.member SET state='connected',until_ms=NULL,ticket=NULL,issuer=NULL,
        issuer_epoch=NULL,revision=revision+1 WHERE room=r AND person=subject;
    WHEN 'disconnect' THEN
      IF actor.state<>'connected' THEN RETURN '{"code":"denied"}'; END IF;
      UPDATE tm.member SET state='reconnecting',until_ms=least(valid_to,moment+60000),
        revision=revision+1 WHERE room=r AND person=subject;
    WHEN 'resume' THEN
      IF actor.state<>'reconnecting' THEN RETURN '{"code":"denied"}'; END IF;
      valid_to:=least(valid_to,actor.until_ms);
      UPDATE tm.member SET state='connected',until_ms=NULL,revision=revision+1
        WHERE room=r AND person=subject;
    WHEN 'companion' THEN
      IF q.locked OR NOT d.paired OR actor.role='anonymousHost' OR actor.device=d.id
        OR actor.state<>'connected' THEN RETURN '{"code":"denied"}'; END IF;
    WHEN 'sweep' THEN NULL;
  END CASE;
  check_time:=tm.now_ms();
  IF check_time<moment OR check_time>=valid_to THEN
    RAISE EXCEPTION 'deadline crossed' USING ERRCODE='TM001';
  END IF;
  RETURN result;
END
$$;
-- next
GRANT USAGE ON SCHEMA tm TO tm_runtime;
-- next
GRANT EXECUTE ON FUNCTION tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid) TO tm_runtime;
