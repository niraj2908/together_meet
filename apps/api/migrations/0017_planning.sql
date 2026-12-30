ALTER TABLE tm.room DROP CONSTRAINT room_check,
  ADD COLUMN scheduled_ms bigint,
  ADD COLUMN title text CHECK (char_length(title) BETWEEN 1 AND 80 AND title !~ '[[:cntrl:]]'),
  ADD COLUMN zone text CHECK (char_length(zone) BETWEEN 1 AND 64),
  ADD CONSTRAINT scheduled_shape CHECK (CASE WHEN scheduled_ms IS NULL THEN title IS NULL AND zone IS NULL
    ELSE public_ref IS NOT NULL AND host_role='host' AND scheduled_ms>created_ms
      AND scheduled_ms<=8639999996700000
      AND ((closed_ms IS NULL AND title IS NOT NULL AND zone IS NOT NULL)
        OR (closed_ms IS NOT NULL AND title IS NULL AND zone IS NULL)) END),
  ADD CHECK (CASE WHEN public_ref IS NULL THEN
      state IN ('active','ended','expired') AND started IS NOT NULL AND creator IS NULL
    ELSE creation_key IS NOT NULL AND creator IS NOT NULL AND octet_length(creator)=32
      AND created_ms IS NOT NULL AND created_ms>0 AND created_ms<=observed
      AND (host_digest IS NOT NULL)=(host_role='anonymousHost')
      AND host_activity IS NOT NULL AND host_activity BETWEEN created_ms AND observed
      AND (started IS NULL OR started>=coalesce(scheduled_ms,created_ms) AND started<coalesce(scheduled_ms+900000,created_ms+600000))
      AND (started IS NULL)=(seen IS NULL) AND (seen IS NULL OR seen BETWEEN started AND observed)
      AND (closed_ms IS NOT NULL)=(state IN ('ended','expired'))
      AND (closed_ms IS NULL OR closed_ms BETWEEN created_ms AND observed)
      AND (state='expired' OR state IN ('created','waiting') AND started IS NULL
        OR state IN ('active','ending','ended') AND started IS NOT NULL) END);
-- next
DROP INDEX tm.one_instant_owner;
-- next
CREATE UNIQUE INDEX one_instant_owner ON tm.room(creator) WHERE closed_ms IS NULL
  AND (scheduled_ms IS NULL OR started IS NOT NULL);
-- next
CREATE INDEX upcoming ON tm.room(creator,scheduled_ms,public_ref) WHERE scheduled_ms IS NOT NULL
  AND started IS NULL AND closed_ms IS NULL;
-- next
CREATE TABLE tm.blueprint(
  owner uuid NOT NULL REFERENCES tm.email_identity(account) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80 AND title !~ '[[:cntrl:]]'),
  zone text NOT NULL CHECK (char_length(zone) BETWEEN 1 AND 64),
  wall_time text NOT NULL CHECK(wall_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  PRIMARY KEY(owner,id)
);
-- next
CREATE TABLE tm.plan_receipt(
  session_id uuid NOT NULL REFERENCES tm.account_session ON DELETE CASCADE,
  request uuid NOT NULL,
  PRIMARY KEY(session_id,request)
);
-- next
ALTER TABLE tm.share DROP CONSTRAINT share_check1, DROP CONSTRAINT share_check2, DROP CONSTRAINT share_audience_check,
  ALTER COLUMN code_digest DROP NOT NULL, ALTER COLUMN code_until DROP NOT NULL,
  ALTER COLUMN link_digest DROP NOT NULL,
  ADD CHECK(revoked OR link_digest IS NOT NULL),
  ADD COLUMN code_reissued bigint,
  ADD COLUMN recipient bytea,
  ADD CHECK(code_reissued IS NULL OR code_reissued>=issued AND code_until IS NOT NULL),
  ADD CHECK(code_until>coalesce(code_reissued,issued)
    AND code_until<=least(expires,coalesce(code_reissued,issued)+600000)),
  ADD CHECK(expires>issued AND expires<=issued+3900000),
  ADD CHECK((audience='registered' AND recipient IS NULL AND (code_digest IS NULL)=(code_until IS NULL))
    OR (audience='target' AND NOT allow_guests AND (revoked OR recipient IS NOT NULL) AND octet_length(recipient)=32
      AND code_digest IS NULL AND code_until IS NULL AND uses<=1));
-- next
CREATE FUNCTION tm.retire_share() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Keep the foreign key for admission evidence. No retired locator or target is needed.
  NEW.recipient:=NULL;
  NEW.link_digest:=NULL;
  NEW.code_digest:=NULL;
  NEW.code_until:=NULL;
  NEW.code_reissued:=NULL;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER retire_share BEFORE UPDATE OF revoked ON tm.share
  FOR EACH ROW WHEN (NEW.revoked) EXECUTE FUNCTION tm.retire_share();
-- next
DROP INDEX tm.current_share;
-- next
CREATE UNIQUE INDEX current_share ON tm.share(room) WHERE NOT revoked AND audience='registered';
-- next
CREATE UNIQUE INDEX scoped_recipient ON tm.share(room,recipient) WHERE NOT revoked AND recipient IS NOT NULL;
-- next
CREATE INDEX share_room ON tm.share(room) WHERE NOT revoked;
-- next
CREATE FUNCTION tm.start_by(q tm.room) RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(q.deadline,q.scheduled_ms+900000,q.created_ms+600000)
$$;
-- next
CREATE FUNCTION tm.plan_window() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.scheduled_ms IS DISTINCT FROM OLD.scheduled_ms AND
    (OLD.scheduled_ms IS NULL OR NEW.scheduled_ms IS NULL OR OLD.state<>'created'
     OR NEW.observed>=OLD.scheduled_ms-600000 OR NEW.scheduled_ms<=NEW.observed)
    THEN RAISE EXCEPTION 'schedule frozen' USING ERRCODE='TM001'; END IF;
  IF NEW.closed_ms IS NOT NULL THEN NEW.title:=NULL; NEW.zone:=NULL; END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER plan_window BEFORE UPDATE OF scheduled_ms,closed_ms ON tm.room
  FOR EACH ROW EXECUTE FUNCTION tm.plan_window();
-- next
CREATE FUNCTION tm.cancel_plans() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE item tm.room;
BEGIN
  FOR item IN SELECT * FROM tm.room WHERE creator=sha256(uuid_send(OLD.account))
    AND scheduled_ms IS NOT NULL AND started IS NULL AND closed_ms IS NULL ORDER BY id FOR UPDATE
  LOOP
    PERFORM tm.close_instant(item,tm.now_ms());
  END LOOP;
  RETURN OLD;
END
$$;
-- next
CREATE TRIGGER cancel_plans BEFORE DELETE ON tm.email_identity FOR EACH ROW EXECUTE FUNCTION tm.cancel_plans();
-- next
CREATE FUNCTION tm.plan_start_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF tm.now_ms()>=NEW.scheduled_ms+900000 THEN
    RAISE EXCEPTION 'missed start' USING ERRCODE='TM001';
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE CONSTRAINT TRIGGER plan_start_guard AFTER UPDATE ON tm.room DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.scheduled_ms IS NOT NULL AND OLD.started IS NULL AND NEW.started IS NOT NULL)
  EXECUTE FUNCTION tm.plan_start_guard();
-- next
CREATE OR REPLACE FUNCTION tm.bind_session() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  owner_id uuid;
  s tm.account_session;
  moment bigint;
BEGIN
  SELECT account INTO STRICT owner_id FROM tm.member WHERE room=NEW.room AND person=NEW.person;
  -- A scheduled owner's empty slot cannot authenticate any browser.
  IF NEW.account_session IS NULL AND EXISTS(SELECT FROM tm.room q WHERE q.id=NEW.room
    AND q.scheduled_ms IS NOT NULL AND q.host=NEW.person AND q.started IS NULL
    AND NEW.expires=q.scheduled_ms+900000 AND NOT NEW.revoked) THEN RETURN NEW; END IF;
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
CREATE OR REPLACE FUNCTION tm.observe_instant() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Also runs under the root lock during account revocation, before the legacy sweep.
  IF NEW.closed_ms IS NULL THEN
    IF NEW.observed>=least(tm.start_by(NEW),NEW.seen+60000,
        CASE WHEN NEW.host_digest IS NOT NULL THEN NEW.host_activity+600000 END)
      OR NOT EXISTS (SELECT FROM tm.device d JOIN tm.member m ON m.room=d.room AND m.device=d.id
        WHERE d.room=NEW.id AND m.person=NEW.host AND d.epoch=m.device_epoch AND NOT d.revoked
          AND d.expires>NEW.observed AND m.state IN ('owner','connected'))
    THEN PERFORM tm.close_instant(NEW,NEW.observed);
    ELSE
      IF NEW.state='created' AND NEW.observed>=NEW.scheduled_ms-600000 THEN
        UPDATE tm.room SET state='waiting' WHERE id=NEW.id;
      END IF;
      UPDATE tm.member m SET state='left',revision=revision+1 WHERE room=NEW.id AND state='waiting'
        AND NOT EXISTS (SELECT FROM tm.device d WHERE d.room=m.room AND d.id=m.device
          AND d.epoch=m.device_epoch AND NOT d.revoked AND d.expires>NEW.observed);
    END IF;
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.check_request() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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
    WHERE q.id=NEW.room AND q.state IN ('waiting','active') AND NOT q.locked AND NOT l.revoked AND d.account_session=s.id AND l.issued<=moment
      AND NOT h.revoked AND NOT d.revoked AND NOT i.revoked AND m.state='waiting' AND m.revision=NEW.revision
      AND moment>=q.observed AND tm.session_valid(s,a.session_epoch,moment)
      AND moment<least(tm.start_by(q),q.seen+60000,
        CASE WHEN q.host_digest IS NOT NULL THEN q.host_activity+600000 END,
        CASE WHEN l.code_digest=NEW.locator THEN l.code_until END,l.expires,
        i.expires,m.waiting_until,d.expires,h.expires))
    THEN RAISE EXCEPTION 'late request' USING ERRCODE='TM001'; END IF;
  RETURN NULL;
END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.clean_instant() RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  r uuid;
  moment bigint:=tm.now_ms();
BEGIN
  -- One bounded unit of local maintenance. Never target legacy admission trials.
  DELETE FROM tm.lookup_failure f WHERE f.moment<=tm.now_ms()-600000;
  SELECT id INTO r FROM tm.room WHERE public_ref IS NOT NULL AND
    (closed_ms IS NOT NULL AND created_ms<=moment-43200000 OR closed_ms IS NULL AND
      least(coalesce(deadline,scheduled_ms+900000,created_ms+600000),seen+60000,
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

-- next
CREATE OR REPLACE FUNCTION tm.ask(q tm.room,s tm.account_session,lookup bytea,k uuid,moment bigint)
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
  SELECT * INTO link FROM tm.share WHERE room=q.id AND NOT revoked AND (audience='registered' OR (audience='target'
      AND recipient=sha256(uuid_send(s.account)) AND EXISTS(SELECT FROM tm.email_identity WHERE account=s.account AND verified)))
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
    IF NOT EXISTS(SELECT FROM tm.device WHERE room=q.id AND id=m.device AND account_session=s.id
      AND NOT revoked AND epoch=m.device_epoch AND expires>moment) THEN RETURN NULL; END IF;
    IF NOT EXISTS (SELECT FROM tm.invite WHERE room=q.id AND id=m.invite AND source=link.id
      AND NOT revoked AND expires>moment) THEN RETURN NULL; END IF;
  ELSE
    IF m.state IS NOT NULL AND m.state<>'left' OR link.uses>=(CASE WHEN link.recipient IS NULL THEN 100 ELSE 1 END)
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
  IF previous.session_id IS NULL AND (SELECT count(*) FROM tm.request_receipt WHERE session_id=s.id)>=256
    THEN RAISE EXCEPTION 'receipt limit' USING ERRCODE='TM001'; END IF;
  INSERT INTO tm.request_receipt VALUES(s.id,k,lookup,q.id,m.person,m.revision) ON CONFLICT DO NOTHING;
  IF tm.now_ms()>=least(link.expires,m.waiting_until,CASE WHEN link.code_digest=lookup THEN link.code_until END)
    THEN RAISE EXCEPTION 'late request' USING ERRCODE='TM001'; END IF;
  RETURN m;
END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.original_instant(op text, handle bytea, pre bytea, restricted bytea, ref text, k uuid,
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
    SELECT id INTO r FROM tm.room WHERE creator=creator_id AND (creation_key=k OR closed_ms IS NULL AND (scheduled_ms IS NULL OR started IS NOT NULL))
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
      IF q.scheduled_ms IS NOT NULL THEN RETURN denied; END IF;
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
  cutoff:=least(tm.start_by(q),q.seen+60000,d.expires,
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
      'until',least(m.waiting_until,d.expires,tm.start_by(q)));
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
    IF op='invite' AND EXISTS(SELECT FROM tm.share WHERE room=q.id AND NOT revoked AND recipient IS NOT NULL)
      THEN RETURN denied; END IF;
    PERFORM tm.unshare(q.id);
    IF op='invite' THEN
      INSERT INTO tm.share(room,link_digest,code_digest,issued,expires,code_until)
        VALUES(q.id,lookup,code,moment,least(coalesce(q.scheduled_ms+3300000,q.created_ms+3000000),q.deadline),least(moment+600000,q.deadline,coalesce(q.scheduled_ms+3300000,q.created_ms+3000000)));
    END IF;
    UPDATE tm.room SET version=version+1 WHERE id=q.id RETURNING * INTO q;
  END IF;
  UPDATE tm.room SET seen=CASE WHEN state='active' THEN moment END,
    host_activity=CASE WHEN op IN ('start','invite','revoke') THEN moment ELSE host_activity END
    WHERE id=q.id RETURNING * INTO q;
  SELECT * INTO link FROM tm.share WHERE room=q.id AND NOT revoked AND audience='registered';
  IF tm.now_ms()>=cutoff THEN RAISE EXCEPTION 'late host' USING ERRCODE='TM001'; END IF;
  RETURN jsonb_build_object('kind','host','room',q.public_ref,'version',q.version,
    'phase',q.state,'restricted',q.host_digest IS NOT NULL,'issued',created,
    'until',least(tm.start_by(q),d.expires,
      CASE WHEN q.host_digest IS NOT NULL THEN q.host_activity+600000 END),
    'sharing',link.code_until IS NOT NULL,'codeUntil',link.code_until);
END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.guest_request(pre bytea,previous bytea,grant_bytes bytea,lookup bytea,k uuid,display_name text)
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
      tm.start_by(q),q.seen+60000)
    THEN RAISE EXCEPTION 'late request' USING ERRCODE='TM001'; END IF;
  RETURN jsonb_build_object('kind','lobby','room',q.public_ref,'issued',true);
END
$$;
-- next
CREATE OR REPLACE FUNCTION tm.transfer_owner(op text,handle bytea,ref text,room_version integer,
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
    IF EXISTS(SELECT FROM tm.room WHERE creator=sha256(uuid_send(recipient.account)) AND closed_ms IS NULL AND (scheduled_ms IS NULL OR started IS NOT NULL))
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
CREATE OR REPLACE FUNCTION tm.participant_view(q tm.room,actor tm.member,moment bigint,can_delegate boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',m.alias,'revision',m.revision,'name',m.label,'role',m.role,
      'state',CASE WHEN m.person=q.host AND NOT tm.present(q,moment) THEN 'reconnecting' ELSE m.state END,
      'eligible',CASE WHEN NOT can_delegate OR m.state<>'connected' OR m.breakout IS NOT NULL THEN false
        WHEN m.role='participant' THEN tm.delegation_target(m.room,m.device,m.account,moment)
        WHEN m.role='coHost' THEN tm.transfer_party_at(q,m.person,moment) IS NOT NULL
          AND tm.transfer_party_at(q,q.host,moment) IS NOT NULL
          AND NOT EXISTS(SELECT FROM tm.room other WHERE other.creator=sha256(uuid_send(m.account))
            AND other.closed_ms IS NULL AND (other.scheduled_ms IS NULL OR other.started IS NOT NULL))
        ELSE false END)
      || CASE WHEN actor.role='host' AND m.breakout IS NOT NULL
        THEN jsonb_build_object('group',m.breakout,'inside',m.inside) ELSE '{}'::jsonb END
      ORDER BY (m.person=q.host) DESC,m.waiting_until,m.alias),'[]'::jsonb)
    FROM tm.member m WHERE m.room=q.id AND (
      (m.state IN ('connected','reconnecting') AND (actor.role='host' OR m.person=actor.person
        OR (actor.breakout IS NULL AND m.breakout IS NULL)
        OR (actor.inside AND m.inside AND actor.breakout=m.breakout)))
      OR actor.role IN ('host','anonymousHost','coHost') AND m.state IN ('waiting','approved','admitted'))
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
  deadline_ms:=tm.start_by(q);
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
    'codeUntil',CASE WHEN owner THEN (SELECT code_until FROM tm.share WHERE room=r AND NOT revoked AND audience='registered') END,
    'outcome',result) || CASE WHEN owner THEN coalesce((SELECT jsonb_build_object('audience',
      CASE WHEN recipient IS NULL THEN 'general' ELSE 'target' END) FROM tm.share
      WHERE room=r AND NOT revoked LIMIT 1),'{}'::jsonb) ELSE '{}'::jsonb END
      || CASE WHEN attending AND handle IS NOT NULL THEN
      jsonb_build_object('continuity',jsonb_build_object(
        'proofUntil',CASE WHEN verified AND m.account=s.account AND q.host_role='host'
          AND NOT (s.federated OR s.via_passkey) THEN tm.meeting_fresh_until(s,d) END,
        'renewBy',tm.meeting_renew_by(s,d,q)))
    ELSE '{}'::jsonb END;
END
$$;
-- next
CREATE FUNCTION tm.plan_view(q tm.room, moment bigint) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('id',q.public_ref,'title',q.title,'zone',q.zone,'at',q.scheduled_ms,
    'version',q.version,'scope',coalesce((SELECT CASE WHEN recipient IS NULL THEN 'general' ELSE 'target' END
      FROM tm.share WHERE room=q.id AND NOT revoked LIMIT 1),'none'),
    'phase',CASE WHEN moment<q.scheduled_ms-600000 THEN 'scheduled'
      WHEN moment<q.scheduled_ms THEN 'lobby' ELSE 'ready' END)
$$;
-- next
CREATE FUNCTION tm.planner(handle bytea,op text,p jsonb,new_ref text,link bytea,short_digest bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  a tm.account;
  s tm.account_session;
  q tm.room;
  m tm.member;
  b tm.blueprint;
  item tm.share;
  who bytea;
  recipient_id bytea;
  moment bigint;
  stamp bigint:=(p->>'at')::bigint;
  expected integer:=(p->>'version')::integer;
  k uuid:=(p->>'key')::uuid;
  skip_rows integer:=(p->>'page')::integer * 10;
  result jsonb:='{"kind":"updated"}';
  denied constant jsonb:='{"error":"unavailable_item"}';
  limited constant jsonb:='{"error":"limited"}';
  stale constant jsonb:='{"error":"stale"}';
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR handle IS NULL OR octet_length(handle)<>32
    OR op IS NULL OR p IS NULL OR op NOT IN ('list','inspect','schedule','reschedule','cancel','launch',
      'save','edit','delete','publish','target','unpublish','code') THEN RETURN denied; END IF;
  SELECT * INTO a FROM tm.account WHERE id=(SELECT account FROM tm.account_session
    WHERE digest=sha256(handle)) FOR UPDATE;
  SELECT * INTO s FROM tm.account_session WHERE account=a.id AND digest=sha256(handle) FOR SHARE;
  moment:=tm.now_ms();
  IF tm.session_valid(s,a.session_epoch,moment) IS NOT TRUE OR NOT tm.account_allowed(a.id,a.session_epoch,moment)
    THEN RETURN '{"error":"expired"}'; END IF;
  IF NOT EXISTS(SELECT FROM tm.email_identity WHERE account=a.id AND verified FOR SHARE)
    THEN RETURN denied; END IF;
  who:=sha256(uuid_send(a.id));
  IF op='list' THEN
    IF skip_rows IS NULL OR skip_rows NOT BETWEEN 0 AND 40 THEN RETURN denied; END IF;
    RETURN jsonb_build_object('kind','agenda','now',moment,'items',(
      SELECT coalesce(jsonb_agg(tm.plan_view(r,moment) ORDER BY r.scheduled_ms,r.public_ref),'[]')
      FROM (SELECT * FROM tm.room WHERE creator=who AND scheduled_ms>moment-900000
        AND started IS NULL AND closed_ms IS NULL ORDER BY scheduled_ms,public_ref LIMIT 10 OFFSET skip_rows) r),
      'templates',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,
        'time',x.wall_time,'zone',x.zone,'version',x.version) ORDER BY x.title,x.id),'[]')
        FROM tm.blueprint x WHERE owner=a.id));
  END IF;
  IF op<>'inspect' THEN
    IF k IS NULL THEN RETURN denied; END IF;
    -- Lost replies require a fresh read. Never reproduce a link or reuse a key.
    IF EXISTS(SELECT FROM tm.plan_receipt WHERE session_id=s.id AND request=k)
      THEN RETURN '{"error":"replayed"}'; END IF;
    IF (SELECT count(*) FROM tm.plan_receipt WHERE session_id=s.id)>=256 THEN RETURN limited; END IF;
  END IF;
  IF op IN ('save','edit','schedule','reschedule') THEN
    IF p->>'title' IS NULL OR p->>'zone' IS NULL OR (p->>'zone') !~ '^(UTC|[A-Za-z_+-]+/[A-Za-z0-9_+/-]+)$' THEN RETURN denied; END IF;
    PERFORM timezone(p->>'zone',to_timestamp(moment/1000));
    IF op IN ('schedule','reschedule') AND (stamp IS NULL OR stamp%60000<>0 OR stamp<=moment
      OR stamp>moment+7776000000 OR p->>'local' IS DISTINCT FROM
        to_char(to_timestamp(stamp/1000) AT TIME ZONE (p->>'zone'),'YYYY-MM-DD"T"HH24:MI'))
      THEN RETURN '{"error":"invalid_time"}'; END IF;
  END IF;
  IF op IN ('save','edit','delete') THEN
    IF op='save' THEN
      IF (SELECT count(*) FROM tm.blueprint WHERE owner=a.id)>=16 THEN RETURN limited; END IF;
      INSERT INTO tm.blueprint(owner,title,zone,wall_time) VALUES(a.id,p->>'title',p->>'zone',p->>'time')
        RETURNING * INTO b;
    ELSE
      SELECT * INTO b FROM tm.blueprint WHERE owner=a.id AND id=(p->>'id')::uuid FOR UPDATE;
      IF NOT FOUND OR expected IS DISTINCT FROM b.version THEN RETURN stale; END IF;
      IF op='delete' THEN DELETE FROM tm.blueprint WHERE owner=a.id AND id=b.id;
      ELSE UPDATE tm.blueprint SET title=p->>'title',zone=p->>'zone',wall_time=p->>'time',version=version+1
        WHERE owner=a.id AND id=b.id; END IF;
    END IF;
  ELSIF op='schedule' THEN
    IF (SELECT count(*) FROM tm.room WHERE creator=who AND scheduled_ms>moment-900000
      AND started IS NULL AND closed_ms IS NULL)>=50 THEN RETURN limited; END IF;
    INSERT INTO tm.room(id,host,host_role,state,started,observed,created_ms,public_ref,creator,
      creation_key,host_activity,title,zone,scheduled_ms)
      VALUES(gen_random_uuid(),gen_random_uuid(),'host','created',NULL,moment,moment,new_ref,who,k,moment,
        p->>'title',p->>'zone',stamp) RETURNING * INTO q;
    INSERT INTO tm.member(room,person,account,role,device,state)
      VALUES(q.id,q.host,a.id,'host',gen_random_uuid(),'owner') RETURNING * INTO m;
    INSERT INTO tm.device(room,id,person,expires) VALUES(q.id,m.device,q.host,stamp+900000);
  ELSE
    SELECT * INTO q FROM tm.room WHERE public_ref=p->>'id' AND creator=who AND host_role='host'
      AND closed_ms IS NULL;
    IF NOT FOUND THEN RETURN denied; END IF;
    PERFORM FROM tm.device WHERE room=q.id AND person=q.host FOR UPDATE;
    SELECT * INTO q FROM tm.room WHERE id=q.id AND creator=who AND closed_ms IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN denied; END IF;
    moment:=tm.now_ms();
    IF NOT tm.session_valid(s,a.session_epoch,moment) THEN RETURN '{"error":"expired"}'; END IF;
    IF moment<q.observed THEN RETURN denied; END IF;
    UPDATE tm.room SET observed=moment WHERE id=q.id;
    SELECT * INTO STRICT q FROM tm.room WHERE id=q.id;
    IF q.closed_ms IS NOT NULL THEN RETURN denied; END IF;
    SELECT * INTO m FROM tm.member WHERE room=q.id AND person=q.host AND account=a.id AND role='host';
    IF NOT FOUND THEN RETURN denied; END IF;
    IF (q.started IS NOT NULL OR q.scheduled_ms IS NULL) AND (op NOT IN ('target','unpublish')
        OR (q.started IS NOT NULL AND (NOT tm.present(q,moment) OR m.away OR m.state<>'connected'))
        OR (q.started IS NULL AND (q.state<>'waiting' OR m.state<>'owner')) OR NOT EXISTS(SELECT FROM tm.device d
          WHERE d.room=q.id AND d.id=m.device AND d.account_session=s.id AND NOT d.revoked
            AND d.epoch=m.device_epoch AND d.expires>moment)) THEN RETURN denied; END IF;
    IF op='inspect' THEN
      RETURN jsonb_build_object('kind','detail','item',tm.plan_view(q,moment),'now',moment);
    END IF;
    IF expected IS DISTINCT FROM q.version THEN RETURN stale; END IF;
    CASE op
      WHEN 'reschedule' THEN
        IF moment>=q.scheduled_ms-600000 THEN RETURN stale; END IF;
        PERFORM tm.unshare(q.id);
        UPDATE tm.room SET title=p->>'title',zone=p->>'zone',scheduled_ms=stamp WHERE id=q.id;
        UPDATE tm.device SET expires=stamp+900000 WHERE room=q.id AND id=m.device;
      WHEN 'cancel' THEN
        PERFORM tm.close_instant(q,moment);
      WHEN 'launch' THEN
        IF moment<q.scheduled_ms OR moment>=q.scheduled_ms+900000 OR q.state<>'waiting'
          THEN RETURN '{"error":"invalid_time"}'; END IF;
        IF EXISTS(SELECT FROM tm.room WHERE creator=who AND closed_ms IS NULL
          AND (scheduled_ms IS NULL OR started IS NOT NULL)) THEN RETURN '{"error":"occupied"}'; END IF;
        UPDATE tm.device SET account_session=s.id,expires=moment+2400000,epoch=epoch+1
          WHERE room=q.id AND id=m.device AND account_session IS NULL AND NOT revoked;
        IF NOT FOUND THEN RETURN denied; END IF;
        UPDATE tm.room SET started=moment,seen=moment,state='active',host_activity=moment WHERE id=q.id;
        UPDATE tm.member SET device_epoch=device_epoch+1,state='connected' WHERE room=q.id AND person=m.person;
        result:=jsonb_build_object('kind','started','room',q.public_ref);
      WHEN 'unpublish' THEN
        PERFORM tm.unshare(q.id);
      WHEN 'code' THEN
        IF moment<q.scheduled_ms-600000 OR short_digest IS NULL THEN RETURN denied; END IF;
        UPDATE tm.share SET code_digest=short_digest,code_reissued=moment,code_until=least(expires,moment+600000)
          WHERE room=q.id AND NOT revoked AND recipient IS NULL AND issued<=moment AND moment<expires
          AND uses<100 RETURNING * INTO item;
        IF NOT FOUND THEN RETURN denied; END IF;
      WHEN 'publish','target' THEN
        IF link IS NULL OR q.locked OR (SELECT count(*) FROM tm.share WHERE room=q.id)>=256 THEN RETURN limited; END IF;
        IF op='publish' THEN
          IF EXISTS(SELECT FROM tm.share WHERE room=q.id AND NOT revoked AND recipient IS NOT NULL)
            THEN RETURN stale; END IF;
          PERFORM tm.unshare(q.id);
        ELSE
          IF p->>'recipient' IS NULL OR EXISTS(SELECT FROM tm.share WHERE room=q.id AND NOT revoked AND recipient IS NULL)
            THEN RETURN stale; END IF;
          -- Same response and opaque locator even when no eligible recipient exists.
          SELECT sha256(uuid_send(account)) INTO recipient_id FROM tm.email_identity
            WHERE email=p->>'recipient' AND verified AND account<>a.id;
          recipient_id:=coalesce(recipient_id,sha256(uuid_send(gen_random_uuid())));
          UPDATE tm.share SET revoked=true WHERE room=q.id AND recipient=recipient_id AND NOT revoked RETURNING * INTO item;
          IF FOUND THEN
            UPDATE tm.invite SET revoked=true WHERE room=q.id AND source=item.id;
            UPDATE tm.member x SET state='left',revision=revision+1,ticket=NULL,issuer=NULL,issuer_epoch=NULL,until_ms=NULL
              WHERE x.room=q.id AND x.state IN ('waiting','approved') AND EXISTS(
                SELECT FROM tm.invite i WHERE i.room=q.id AND i.id=x.invite AND i.source=item.id);
          END IF;
        END IF;
        INSERT INTO tm.share(room,link_digest,issued,expires,audience,recipient,allow_guests,code_digest,code_until)
          VALUES(q.id,link,greatest(moment,q.scheduled_ms-600000),
            least(q.deadline,coalesce(q.scheduled_ms+3300000,q.created_ms+3000000)),
            CASE WHEN op='target' THEN 'target' ELSE 'registered' END,recipient_id,op='publish',
            CASE WHEN op='publish' AND moment>=q.scheduled_ms-600000 THEN short_digest END,
            CASE WHEN op='publish' AND moment>=q.scheduled_ms-600000 THEN moment+600000 END)
          RETURNING * INTO item;
      ELSE RETURN denied;
    END CASE;
    IF op<>'cancel' THEN UPDATE tm.room SET version=version+1 WHERE id=q.id RETURNING * INTO q; END IF;
  END IF;
  IF item.id IS NOT NULL THEN
    result:=jsonb_build_object('kind','issued','version',q.version,'codeUntil',item.code_until,'expires',item.expires);
  END IF;
  IF tm.now_ms()>=least(tm.session_until(s),tm.start_by(q),item.expires) THEN
    RAISE EXCEPTION 'late plan' USING ERRCODE='TM001';
  END IF;
  INSERT INTO tm.plan_receipt VALUES(s.id,k);
  RETURN result;
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.planner(bytea,text,jsonb,text,bytea,bytea) TO tm_runtime;
