ALTER TABLE tm.room
  ALTER COLUMN started DROP NOT NULL,
  DROP CONSTRAINT room_state_check,
  ADD COLUMN public_ref text COLLATE "C" UNIQUE CHECK (public_ref ~ '^[A-Za-z0-9_-]{32}$'),
  ADD COLUMN created_ms bigint,
  ADD COLUMN closed_ms bigint,
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version>0),
  ADD COLUMN creator bytea,
  ADD COLUMN creation_key uuid,
  ADD COLUMN host_digest bytea UNIQUE CHECK (octet_length(host_digest)=32),
  ADD COLUMN host_activity bigint,
  ADD COLUMN seen bigint,
  ADD UNIQUE(creator,creation_key),
  ADD CHECK (CASE WHEN public_ref IS NULL THEN
      state IN ('active','ended','expired') AND started IS NOT NULL AND creator IS NULL
    ELSE creation_key IS NOT NULL AND creator IS NOT NULL AND octet_length(creator)=32
      AND created_ms IS NOT NULL AND created_ms>0 AND created_ms<=observed
      AND (host_digest IS NOT NULL)=(host_role='anonymousHost')
      AND host_activity IS NOT NULL AND host_activity BETWEEN created_ms AND observed
      AND (started IS NULL OR started>=created_ms AND started<created_ms+600000)
      AND (started IS NULL)=(seen IS NULL) AND (seen IS NULL OR seen BETWEEN started AND observed)
      AND (closed_ms IS NOT NULL)=(state IN ('ended','expired'))
      AND (closed_ms IS NULL OR closed_ms BETWEEN created_ms AND observed)
      AND (state='expired' OR state IN ('created','waiting') AND started IS NULL
        OR state IN ('active','ending','ended') AND started IS NOT NULL) END);
-- next
CREATE UNIQUE INDEX one_instant_owner ON tm.room(creator) WHERE state IN ('created','waiting','active','ending');
-- next
CREATE INDEX recent_creation ON tm.room(created_ms) WHERE created_ms IS NOT NULL;
-- next
ALTER TABLE tm.member DROP CONSTRAINT member_state_check,
  ADD CHECK (state IN ('waiting','approved','admitted','connected','reconnecting','removed','left')
    OR state='owner' AND role IN ('host','anonymousHost'));
-- next
CREATE TABLE tm.share (
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  link_digest bytea UNIQUE NOT NULL CHECK (octet_length(link_digest)=32),
  code_digest bytea UNIQUE NOT NULL CHECK (octet_length(code_digest)=32 AND code_digest<>link_digest),
  audience text NOT NULL DEFAULT 'registered' CHECK (audience='registered'),
  issued bigint NOT NULL CHECK (issued>0),
  expires bigint NOT NULL CHECK (expires>issued AND expires<=issued+3000000),
  code_until bigint NOT NULL CHECK (code_until>issued AND code_until<=least(expires,issued+600000)),
  uses integer NOT NULL DEFAULT 0 CHECK (uses BETWEEN 0 AND 100),
  revoked boolean NOT NULL DEFAULT false,
  PRIMARY KEY(room,id)
);
-- next
CREATE UNIQUE INDEX current_share ON tm.share(room) WHERE NOT revoked;
-- next
ALTER TABLE tm.invite ADD COLUMN source uuid,
  ADD FOREIGN KEY(room,source) REFERENCES tm.share(room,id);
-- next
CREATE TABLE tm.request_receipt (
  session_id uuid NOT NULL,
  request_key uuid NOT NULL,
  locator bytea NOT NULL CHECK(octet_length(locator)=32),
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  person uuid NOT NULL,
  revision integer NOT NULL,
  PRIMARY KEY(session_id,request_key)
);
-- next
CREATE INDEX room_receipts ON tm.request_receipt(room);
-- next
CREATE TABLE tm.lookup_failure (actor uuid NOT NULL, moment bigint NOT NULL);
-- next
CREATE OR REPLACE FUNCTION tm.protect_room() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF (NEW.id,NEW.host,NEW.host_role,NEW.created_ms,NEW.public_ref,NEW.creator,NEW.creation_key,NEW.host_digest)
    IS DISTINCT FROM (OLD.id,OLD.host,OLD.host_role,OLD.created_ms,OLD.public_ref,OLD.creator,OLD.creation_key,OLD.host_digest)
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
CREATE OR REPLACE FUNCTION tm.bind_session() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  owner_id uuid;
  s tm.account_session;
  moment bigint;
BEGIN
  SELECT account INTO STRICT owner_id FROM tm.member WHERE room=NEW.room AND person=NEW.person;
  IF owner_id IS NULL AND NEW.account_session IS NULL THEN RETURN NEW; END IF;
  -- A signed-in restricted creator has a separate anonymous principal.
  -- Its sponsoring session is an extra revocation dependency, never proof of ownership.
  SELECT x.* INTO s FROM tm.account_session x JOIN tm.account a ON a.id=x.account
    WHERE x.id=NEW.account_session AND x.account_epoch=a.session_epoch AND x.digest IS NOT NULL
      AND (x.account=owner_id OR owner_id IS NULL AND EXISTS (
        SELECT FROM tm.room q WHERE q.id=NEW.room AND q.host=NEW.person AND q.host_role='anonymousHost'
          AND q.creator=sha256(uuid_send(x.account)))) FOR SHARE OF x;
  moment:=tm.now_ms();
  IF NOT FOUND OR moment<s.observed OR moment>=tm.session_until(s) THEN
    RAISE EXCEPTION 'invalid binding' USING ERRCODE='23514';
  END IF;
  NEW.expires:=least(NEW.expires,tm.session_until(s));
  RETURN NEW;
END
$$;
-- next
CREATE FUNCTION tm.unshare(r uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  UPDATE tm.share SET revoked=true WHERE room=r AND NOT revoked;
  UPDATE tm.invite SET revoked=true WHERE room=r AND source IS NOT NULL AND NOT revoked;
  UPDATE tm.member SET state='left',revision=revision+1,until_ms=NULL,ticket=NULL,issuer=NULL,issuer_epoch=NULL
    WHERE room=r AND state IN ('waiting','approved');
END
$$;
-- next
CREATE FUNCTION tm.close_instant(q tm.room, moment bigint) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  final text:='expired';
BEGIN
  IF q.state='active' AND moment<q.deadline THEN
    UPDATE tm.room SET state='ending' WHERE id=q.id;
    final:='ended';
  END IF;
  PERFORM tm.unshare(q.id);
  UPDATE tm.member SET state='left',revision=revision+1,until_ms=NULL,ticket=NULL,issuer=NULL,issuer_epoch=NULL
    WHERE room=q.id AND state NOT IN ('left','removed');
  INSERT INTO tm.invalidation VALUES(q.id,q.id,'closed',1);
  DELETE FROM tm.request_receipt WHERE room=q.id;
  UPDATE tm.room SET state=final,closed_ms=moment,observed=moment,version=version+1 WHERE id=q.id;
END
$$;
-- next
CREATE FUNCTION tm.observe_instant() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Also runs under the root lock during account revocation, before the legacy sweep.
  IF NEW.closed_ms IS NULL THEN
    IF NEW.observed>=least(coalesce(NEW.deadline,NEW.created_ms+600000),NEW.seen+60000,
        CASE WHEN NEW.host_digest IS NOT NULL THEN NEW.host_activity+600000 END)
      OR NOT EXISTS (SELECT FROM tm.device d JOIN tm.member m ON m.room=d.room AND m.device=d.id
        WHERE d.room=NEW.id AND m.person=NEW.host AND d.epoch=m.device_epoch AND NOT d.revoked
          AND d.expires>NEW.observed AND m.state IN ('owner','connected'))
    THEN PERFORM tm.close_instant(NEW,NEW.observed);
    ELSE
      UPDATE tm.member m SET state='left',revision=revision+1 WHERE room=NEW.id AND state='waiting'
        AND NOT EXISTS (SELECT FROM tm.device d WHERE d.room=m.room AND d.id=m.device
          AND d.epoch=m.device_epoch AND NOT d.revoked AND d.expires>NEW.observed);
    END IF;
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE TRIGGER observe_instant AFTER UPDATE OF observed ON tm.room
  FOR EACH ROW WHEN (NEW.public_ref IS NOT NULL) EXECUTE FUNCTION tm.observe_instant();
-- next
REVOKE EXECUTE ON FUNCTION tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid,bytea) FROM tm_runtime;
-- next
ALTER FUNCTION tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid,bytea) RENAME TO trial_command;
-- next
CREATE FUNCTION tm.command(r uuid, guest_device uuid, guest_epoch integer, op text, subject uuid,
  expected integer, reference uuid, request_id uuid, handle bytea DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT FROM tm.room WHERE id=r AND public_ref IS NOT NULL)
    THEN RETURN '{"code":"denied"}'; END IF;
  RETURN tm.trial_command(r,guest_device,guest_epoch,op,subject,expected,reference,request_id,handle);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.command(uuid,uuid,integer,text,uuid,integer,uuid,uuid,bytea) TO tm_runtime;
-- next
CREATE FUNCTION tm.ask(q tm.room,s tm.account_session,lookup bytea,k uuid,moment bigint)
RETURNS tm.member LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  link tm.share;
  m tm.member;
  previous tm.request_receipt;
  grant_id uuid;
  principal uuid;
  terminal bigint;
BEGIN
  IF q.id IS NULL OR q.closed_ms IS NOT NULL OR q.locked OR k IS NULL OR q.creator=sha256(uuid_send(s.account))
    THEN RETURN NULL; END IF;
  SELECT * INTO link FROM tm.share WHERE room=q.id AND NOT revoked AND audience='registered'
    AND issued<=moment AND expires>moment
    AND (link_digest=lookup OR code_digest=lookup AND code_until>moment) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO m FROM tm.member WHERE room=q.id AND account=s.account;
  SELECT * INTO previous FROM tm.request_receipt WHERE session_id=s.id AND request_key=k;
  IF FOUND AND (previous.room,previous.locator,previous.person,previous.revision,'waiting'::text)
      IS DISTINCT FROM (q.id,lookup,m.person,m.revision,m.state) THEN RETURN NULL; END IF;
  IF m.state='removed' OR EXISTS (SELECT FROM tm.removal WHERE room=q.id AND person=m.person)
    THEN RETURN NULL; END IF;
  IF m.state='waiting' THEN
    IF NOT EXISTS (SELECT FROM tm.invite WHERE room=q.id AND id=m.invite AND source=link.id
      AND NOT revoked AND expires>moment) THEN RETURN NULL; END IF;
  ELSE
    IF m.state IS NOT NULL AND m.state<>'left' OR link.uses>=100
      OR (SELECT count(*) FROM tm.member WHERE room=q.id AND state='waiting')>=100 THEN RETURN NULL; END IF;
    principal:=coalesce(m.person,gen_random_uuid());
    grant_id:=gen_random_uuid();
    terminal:=least(link.expires,q.deadline,tm.session_until(s));
    INSERT INTO tm.invite(room,id,person,expires,source) VALUES(q.id,grant_id,principal,terminal,link.id);
    IF m.person IS NULL THEN
      INSERT INTO tm.member(room,person,account,role,device,invite,state)
        VALUES(q.id,principal,s.account,'participant',gen_random_uuid(),grant_id,'waiting') RETURNING * INTO m;
      INSERT INTO tm.device(room,id,person,account_session,expires) VALUES(q.id,m.device,principal,s.id,terminal);
    ELSE
      UPDATE tm.device SET account_session=s.id,expires=terminal,epoch=epoch+1,revoked=false
        WHERE room=q.id AND id=m.device RETURNING epoch INTO m.device_epoch;
      UPDATE tm.member SET state='waiting',invite=grant_id,revision=revision+1,device_epoch=m.device_epoch
        WHERE room=q.id AND person=principal RETURNING * INTO m;
    END IF;
    UPDATE tm.share SET uses=uses+1 WHERE room=q.id AND id=link.id;
  END IF;
  INSERT INTO tm.request_receipt VALUES(s.id,k,lookup,q.id,m.person,m.revision) ON CONFLICT DO NOTHING;
  IF tm.now_ms()>=least(link.expires,m.waiting_until,CASE WHEN link.code_digest=lookup THEN link.code_until END)
    THEN RAISE EXCEPTION 'late request' USING ERRCODE='TM001'; END IF;
  RETURN m;
END
$$;
-- next
CREATE FUNCTION tm.instant(op text, handle bytea, pre bytea, restricted bytea, ref text, k uuid,
  expected integer, lookup bytea, code bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  s tm.account_session;
  q tm.room;
  m tm.member;
  d tm.device;
  link tm.share;
  verified boolean;
  creator_id bytea;
  r uuid;
  moment bigint;
  cutoff bigint;
  owner boolean;
  created boolean:=false;
  creating boolean:=op IN ('create','restricted');
  failures integer;
  last_failure bigint;
  denied constant jsonb:='{"error":"invalid_meeting"}';
BEGIN
  IF op IS NULL OR op NOT IN ('create','restricted','home','state','join','withdraw','start','invite','revoke','end')
    OR (handle IS NULL)=(pre IS NULL) OR octet_length(coalesce(handle,pre))<>32
    OR (pre IS NOT NULL AND op IN ('join','withdraw','create'))
    OR (creating AND (k IS NULL OR ref IS NULL OR op='restricted' AND restricted IS NULL))
    OR (op IN ('start','withdraw','invite','revoke','end') AND expected IS NULL)
    OR (op='invite' AND (lookup IS NULL OR code IS NULL))
    OR octet_length(restricted)<>32 THEN RETURN denied; END IF;
  -- Single local network bucket, no source addresses. Quotas precede account/device/root locks.
  IF creating THEN PERFORM pg_advisory_xact_lock(21871,2);
  ELSIF op='join' THEN PERFORM pg_advisory_xact_lock(21871,3); END IF;
  IF handle IS NOT NULL THEN
    SELECT * INTO a FROM tm.account WHERE id=(SELECT account FROM tm.account_session
      WHERE digest=sha256(handle)) FOR UPDATE;
    SELECT * INTO s FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR SHARE;
    SELECT e.verified INTO verified FROM tm.email_identity e WHERE e.account=a.id FOR SHARE;
    IF verified IS NULL OR tm.session_valid(s,a.session_epoch,tm.now_ms()) IS NOT TRUE
      THEN RETURN '{"error":"expired"}'; END IF;
    creator_id:=sha256(uuid_send(a.id));
  ELSE
    creator_id:=sha256(pre);
  END IF;
  IF creating THEN
    IF op='create' AND verified IS NOT TRUE THEN RETURN denied; END IF;
    SELECT id INTO r FROM tm.room WHERE creator=creator_id AND (creation_key=k OR closed_ms IS NULL)
      ORDER BY (creation_key=k) DESC LIMIT 1;
  ELSIF op='join' THEN
    moment:=tm.now_ms();
    DELETE FROM tm.lookup_failure WHERE tm.lookup_failure.moment<=tm.now_ms()-600000;
    SELECT count(*),max(f.moment) INTO failures,last_failure FROM tm.lookup_failure f WHERE actor=s.id;
    IF failures>=5 OR (SELECT count(*) FROM tm.lookup_failure)>=20
      OR moment<last_failure+250*(1<<failures) THEN RETURN denied; END IF;
    SELECT room INTO r FROM tm.share WHERE link_digest=lookup OR code_digest=lookup;
  ELSIF op='home' THEN
    SELECT x.id INTO r FROM tm.room x JOIN tm.member y ON y.room=x.id
      JOIN tm.device z ON z.room=x.id AND z.id=y.device
      WHERE x.public_ref IS NOT NULL AND x.closed_ms IS NULL AND NOT z.revoked
        AND (x.host=y.person AND z.account_session IS NOT DISTINCT FROM s.id AND x.creator=creator_id AND (x.host_digest IS NULL OR x.host_digest=sha256(restricted))
          OR y.account=a.id AND y.state='waiting')
      ORDER BY (x.host=y.person) DESC,y.waiting_until DESC LIMIT 1;
  ELSE
    SELECT id INTO r FROM tm.room WHERE public_ref=ref;
  END IF;
  -- Reusing a retired participant device also takes this lock before the room.
  PERFORM FROM tm.device z JOIN tm.member y ON y.room=z.room AND y.person=z.person
    WHERE z.room=r AND (y.account=a.id OR z.account_session IS NOT DISTINCT FROM s.id)
    ORDER BY z.id FOR UPDATE OF z;
  PERFORM FROM tm.room WHERE id=r FOR UPDATE;
  moment:=tm.now_ms();
  IF handle IS NOT NULL AND NOT tm.session_valid(s,a.session_epoch,moment) THEN RETURN '{"error":"expired"}'; END IF;
  IF r IS NOT NULL THEN
    UPDATE tm.room SET observed=moment WHERE id=r AND closed_ms IS NULL;
    SELECT * INTO STRICT q FROM tm.room WHERE id=r;
  END IF;

  IF creating THEN
    IF q.creation_key=k THEN
      IF op='restricted' THEN restricted:=code; END IF;
      IF q.closed_ms IS NOT NULL OR (op='restricted')<>(q.host_digest IS NOT NULL) THEN RETURN denied; END IF;
    ELSE
      IF q.id IS NOT NULL AND q.closed_ms IS NULL THEN RETURN '{"error":"limited"}'; END IF;
      IF op='restricted' AND (SELECT count(*) FROM tm.room WHERE created_ms>moment-3600000
          AND host_role='anonymousHost')>=2 THEN RETURN '{"error":"limited"}'; END IF;
      INSERT INTO tm.room(id,host,host_role,started,state,observed,created_ms,public_ref,creator,
          creation_key,host_digest,host_activity)
        VALUES(gen_random_uuid(),gen_random_uuid(),CASE WHEN op='restricted' THEN 'anonymousHost' ELSE 'host' END,
          NULL,'created',moment,moment,ref,creator_id,k,CASE WHEN op='restricted' THEN sha256(restricted) END,moment)
        RETURNING * INTO q;
      INSERT INTO tm.member(room,person,account,role,device,state)
        VALUES(q.id,q.host,CASE WHEN op='create' THEN a.id END,q.host_role,gen_random_uuid(),'owner')
        RETURNING * INTO m;
      INSERT INTO tm.device(room,id,person,account_session,expires)
        VALUES(q.id,m.device,m.person,s.id,moment+3600000);
      UPDATE tm.room SET state='waiting' WHERE id=q.id RETURNING * INTO q;
      created:=true;
    END IF;
  END IF;

  IF op='join' THEN
    m:=tm.ask(q,s,lookup,k,moment);
    IF m.person IS NULL THEN
      INSERT INTO tm.lookup_failure VALUES(s.id,moment);
      RETURN denied;
    END IF;
  ELSE
    IF q.id IS NULL THEN
      IF op='home' THEN RETURN '{"kind":"idle"}'; END IF;
      RETURN denied;
    END IF;
    SELECT y.* INTO m FROM tm.member y JOIN tm.device z ON z.room=y.room AND z.id=y.device
      WHERE y.room=q.id AND
        (y.person<>q.host AND y.account=a.id OR y.person=q.host AND q.creator=creator_id
          AND z.account_session IS NOT DISTINCT FROM s.id)
        AND NOT z.revoked AND z.epoch=y.device_epoch;
  END IF;
  IF m.person IS NULL THEN RETURN denied; END IF;
  SELECT * INTO STRICT d FROM tm.device WHERE room=q.id AND id=m.device;
  owner:=m.person=q.host;
  IF owner AND (q.creator<>creator_id OR q.host_digest IS NOT NULL AND
      q.host_digest IS DISTINCT FROM sha256(restricted) OR q.host_role='host' AND verified IS NOT TRUE)
    THEN RETURN denied; END IF;
  IF q.closed_ms IS NOT NULL THEN
    IF op='home' THEN RETURN '{"kind":"idle"}'; END IF;
    RETURN '{"kind":"closed"}';
  END IF;
  cutoff:=least(coalesce(q.deadline,q.created_ms+600000),q.seen+60000,d.expires,
    CASE WHEN q.host_digest IS NOT NULL THEN q.host_activity+600000 END);
  IF NOT owner THEN
    IF op NOT IN ('join','state','home','withdraw') THEN RETURN denied; END IF;
    IF m.state<>'waiting' AND op='home' THEN RETURN '{"kind":"idle"}'; END IF;
    IF m.state<>'waiting' OR d.expires<=moment
      THEN RETURN '{"kind":"closed"}'; END IF;
    IF op='withdraw' THEN
      IF expected<>m.revision THEN RETURN denied; END IF;
      UPDATE tm.member SET state='left',revision=revision+1 WHERE room=q.id AND person=m.person;
      RETURN '{"kind":"withdrawn"}';
    END IF;
    IF tm.now_ms()>=least(cutoff,m.waiting_until,tm.session_until(s))
      THEN RAISE EXCEPTION 'late wait' USING ERRCODE='TM001'; END IF;
    RETURN jsonb_build_object('kind','pending','room',q.public_ref,'version',m.revision,
      'until',least(m.waiting_until,d.expires,coalesce(q.deadline,q.created_ms+600000)));
  END IF;
  IF op IN ('withdraw','join') OR m.state NOT IN ('owner','connected') OR d.expires<=moment THEN RETURN denied; END IF;
  IF expected IS NOT NULL AND expected<>q.version AND NOT (op='start' AND q.state='active')
    THEN RETURN denied; END IF;
  IF op='end' THEN
    PERFORM tm.close_instant(q,moment);
    RETURN '{"kind":"closed"}';
  END IF;
  IF op='start' AND q.state='active' THEN
    IF expected<>q.version-1 THEN RETURN denied; END IF;
    op:='state';
  END IF;
  IF op='start' AND q.state='waiting' THEN
    UPDATE tm.room SET started=moment,seen=moment,state='active',version=version+1 WHERE id=q.id RETURNING * INTO q;
    UPDATE tm.member SET state='connected',revision=revision+1 WHERE room=q.id AND person=q.host;
  END IF;
  IF op IN ('invite','revoke') THEN
    PERFORM tm.unshare(q.id);
    IF op='invite' THEN
      INSERT INTO tm.share(room,link_digest,code_digest,issued,expires,code_until)
        VALUES(q.id,lookup,code,moment,least(moment+3000000,q.deadline),least(moment+600000,q.deadline));
    END IF;
    UPDATE tm.room SET version=version+1 WHERE id=q.id RETURNING * INTO q;
  END IF;
  UPDATE tm.room SET seen=CASE WHEN state='active' THEN moment END,
    host_activity=CASE WHEN op IN ('start','invite','revoke') THEN moment ELSE host_activity END
    WHERE id=q.id RETURNING * INTO q;
  SELECT * INTO link FROM tm.share WHERE room=q.id AND NOT revoked;
  IF tm.now_ms()>=cutoff THEN RAISE EXCEPTION 'late host' USING ERRCODE='TM001'; END IF;
  RETURN jsonb_build_object('kind','host','room',q.public_ref,'version',q.version,
    'phase',q.state,'restricted',q.host_digest IS NOT NULL,'issued',created,
    'until',least(coalesce(q.deadline,q.created_ms+600000),d.expires,
      CASE WHEN q.host_digest IS NOT NULL THEN q.host_activity+600000 END),
    'sharing',link.id IS NOT NULL,'codeUntil',link.code_until);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.instant(text,bytea,bytea,bytea,text,uuid,integer,bytea,bytea) TO tm_runtime;
-- next
CREATE FUNCTION tm.check_request() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  moment bigint:=tm.now_ms();
BEGIN
  IF NOT EXISTS (
    SELECT FROM tm.room q JOIN tm.member m ON m.room=q.id AND m.person=NEW.person
      JOIN tm.device d ON d.room=q.id AND d.id=m.device
      JOIN tm.invite i ON i.room=q.id AND i.id=m.invite
      JOIN tm.share l ON l.room=q.id AND l.id=i.source
      JOIN tm.device h ON h.room=q.id AND h.person=q.host
      JOIN tm.account_session s ON s.id=NEW.session_id AND s.account=m.account
      JOIN tm.account a ON a.id=s.account
    WHERE q.id=NEW.room AND q.state IN ('waiting','active') AND NOT q.locked AND NOT l.revoked
      AND NOT h.revoked AND NOT d.revoked AND NOT i.revoked AND m.state='waiting' AND m.revision=NEW.revision
      AND moment>=q.observed AND tm.session_valid(s,a.session_epoch,moment)
      AND moment<least(coalesce(q.deadline,q.created_ms+600000),q.seen+60000,
        CASE WHEN q.host_digest IS NOT NULL THEN q.host_activity+600000 END,
        CASE WHEN l.code_digest=NEW.locator THEN l.code_until END,l.expires,
        i.expires,m.waiting_until,d.expires,h.expires))
    THEN RAISE EXCEPTION 'late request' USING ERRCODE='TM001'; END IF;
  RETURN NULL;
END
$$;
-- next
CREATE CONSTRAINT TRIGGER request_deadline AFTER INSERT ON tm.request_receipt
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tm.check_request();
-- next
CREATE FUNCTION tm.clean_instant() RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  r uuid;
  moment bigint:=tm.now_ms();
BEGIN
  -- One bounded unit of local maintenance. Never target legacy admission trials.
  DELETE FROM tm.lookup_failure f WHERE f.moment<=tm.now_ms()-600000;
  SELECT id INTO r FROM tm.room WHERE public_ref IS NOT NULL AND
    (closed_ms IS NOT NULL AND created_ms<=moment-43200000 OR closed_ms IS NULL AND
      least(coalesce(deadline,created_ms+600000),seen+60000,
        CASE WHEN host_digest IS NOT NULL THEN host_activity+600000 END)<=moment)
    ORDER BY created_ms LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM tm.device WHERE room=r ORDER BY id FOR UPDATE;
  PERFORM FROM tm.room WHERE id=r FOR UPDATE;
  UPDATE tm.room SET observed=tm.now_ms() WHERE id=r AND closed_ms IS NULL;
  DELETE FROM tm.room WHERE id=r AND closed_ms IS NOT NULL AND created_ms<=moment-43200000;
  RETURN true;
END
$$;
