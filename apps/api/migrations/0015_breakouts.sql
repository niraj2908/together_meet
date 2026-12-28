CREATE TABLE tm.breakout (
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 20),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 32
    AND title=btrim(title) AND title<>'' AND title !~ '[[:cntrl:]]'),
  PRIMARY KEY(room,id),
  UNIQUE(room,slot),
  UNIQUE(room,title)
);
-- next
ALTER TABLE tm.member
  ADD COLUMN breakout uuid,
  ADD COLUMN inside boolean NOT NULL DEFAULT false,
  ADD FOREIGN KEY(room,breakout) REFERENCES tm.breakout(room,id) ON DELETE SET NULL (breakout),
  ADD CHECK (NOT inside OR breakout IS NOT NULL),
  ADD CHECK (breakout IS NULL OR (state IN ('connected','reconnecting')
    AND role IN ('guest','participant') AND offered_until IS NULL));
-- next
CREATE INDEX assigned_group ON tm.member(room,breakout) WHERE breakout IS NOT NULL;
-- next
CREATE FUNCTION tm.scope_member() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.state NOT IN ('connected','reconnecting') OR NEW.device<>OLD.device
    OR NEW.role<>OLD.role THEN NEW.breakout:=NULL; END IF;
  IF NEW.breakout IS NULL OR NEW.breakout IS DISTINCT FROM OLD.breakout THEN NEW.inside:=false; END IF;
  IF (NEW.breakout,NEW.inside) IS DISTINCT FROM (OLD.breakout,OLD.inside) THEN
    NEW.revision:=greatest(OLD.revision+1,NEW.revision);
    NEW.offered_until:=NULL;
  END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER scope_member BEFORE UPDATE OF breakout,inside,state,role,device ON tm.member
  FOR EACH ROW EXECUTE FUNCTION tm.scope_member();
-- next
CREATE FUNCTION tm.retire_breakouts() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.state<>'active' THEN
    UPDATE tm.member SET breakout=NULL WHERE room=NEW.id AND breakout IS NOT NULL;
    DELETE FROM tm.breakout WHERE room=NEW.id;
  ELSIF NEW.locked AND NOT OLD.locked THEN
    UPDATE tm.member SET breakout=NULL WHERE room=NEW.id AND breakout IS NOT NULL AND NOT inside;
  END IF;
  RETURN NULL;
END
$$;
-- next
CREATE TRIGGER retire_breakouts AFTER UPDATE OF state,locked ON tm.room
  FOR EACH ROW WHEN(NEW.state<>OLD.state OR NEW.locked<>OLD.locked)
  EXECUTE FUNCTION tm.retire_breakouts();
-- next
ALTER FUNCTION tm.moderate(tm.room,tm.member,tm.account_session,text,uuid,integer,uuid,bigint)
  RENAME TO root_moderate;
-- next
CREATE FUNCTION tm.moderate(q tm.room,actor tm.member,s tm.account_session,op text,
  target_alias uuid,revision_expected integer,k uuid,moment bigint)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Co-hosts can moderate the main room only. Never turn an alias into a group oracle.
  IF target_alias IS NOT NULL AND (actor.role<>'host' OR op='offer')
    AND NOT EXISTS(SELECT FROM tm.member WHERE room=q.id AND alias=target_alias AND breakout IS NULL)
    THEN RETURN 'stale'; END IF;
  RETURN tm.root_moderate(q,actor,s,op,target_alias,revision_expected,k,moment);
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
            AND other.closed_ms IS NULL)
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
CREATE FUNCTION tm.change_breakout(q tm.room,actor tm.member,op text,child uuid,title_input text,
  target_alias uuid,expected integer) RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  free_slot smallint;
  groups uuid[];
BEGIN
  IF q.state<>'active' OR actor.state<>'connected' OR actor.away OR tm.now_ms()>=q.deadline
    THEN RETURN 'denied'; END IF;
  IF op='group-return' THEN
    UPDATE tm.member SET breakout=NULL WHERE room=q.id AND person=actor.person AND breakout=child;
    RETURN CASE WHEN FOUND THEN 'ok' ELSE 'stale' END;
  END IF;
  IF NOT tm.present(q,tm.now_ms()) THEN RETURN 'denied'; END IF;
  IF q.locked AND op NOT IN ('group-close','group-close-all','group-recall') THEN RETURN 'locked'; END IF;
  IF op='group-enter' THEN
    UPDATE tm.member SET inside=true WHERE room=q.id AND person=actor.person AND breakout=child AND NOT inside;
    RETURN CASE WHEN FOUND THEN 'ok' ELSE 'stale' END;
  END IF;
  IF actor.role<>'host' OR q.host<>actor.person OR EXISTS(SELECT FROM tm.host_transfer WHERE room=q.id)
    THEN RETURN 'denied'; END IF;
  IF op IN ('group-create','group-rename') THEN
    IF title_input IS NULL OR char_length(title_input) NOT BETWEEN 1 AND 32 OR title_input=''
      OR title_input<>btrim(title_input) OR title_input ~ '[[:cntrl:]]'
      OR EXISTS(SELECT FROM tm.breakout WHERE room=q.id AND title=title_input)
      THEN RETURN 'bad_request'; END IF;
  END IF;
  CASE op
    WHEN 'group-create' THEN
      SELECT i INTO free_slot FROM generate_series(1,20) i WHERE NOT EXISTS(
        SELECT FROM tm.breakout WHERE room=q.id AND slot=i) ORDER BY i LIMIT 1;
      IF NOT FOUND THEN RETURN 'capacity_full'; END IF;
      INSERT INTO tm.breakout(room,slot,title) VALUES(q.id,free_slot,title_input);
    WHEN 'group-rename' THEN
      UPDATE tm.breakout SET title=title_input WHERE room=q.id AND id=child;
      IF NOT FOUND THEN RETURN 'stale'; END IF;
      -- An outstanding entry click must refer to the name the attendee saw.
      UPDATE tm.member SET revision=revision+1 WHERE room=q.id AND breakout=child;
    WHEN 'group-assign','group-recall' THEN
      IF op='group-assign' AND NOT EXISTS(SELECT FROM tm.breakout WHERE room=q.id AND id=child)
        THEN RETURN 'stale'; END IF;
      UPDATE tm.member SET breakout=CASE WHEN op='group-assign' THEN child END
        WHERE room=q.id AND alias=target_alias AND revision=expected
          AND role IN ('participant','guest') AND state='connected'
          AND CASE WHEN op='group-assign' THEN breakout IS DISTINCT FROM child ELSE breakout IS NOT NULL END;
      IF NOT FOUND THEN RETURN 'stale'; END IF;
    WHEN 'group-distribute' THEN
      SELECT array_agg(id ORDER BY slot) INTO groups FROM tm.breakout WHERE room=q.id;
      IF groups IS NULL THEN RETURN 'stale'; END IF;
      WITH eligible AS (
        SELECT person,row_number() OVER (ORDER BY alias) AS n FROM tm.member
        WHERE room=q.id AND role IN ('guest','participant') AND state='connected' AND breakout IS NULL
      )
      UPDATE tm.member m SET breakout=groups[1+(e.n-1)%cardinality(groups)]
        FROM eligible e WHERE m.room=q.id AND m.person=e.person;
      IF NOT FOUND THEN RETURN 'stale'; END IF;
    WHEN 'group-close','group-close-all' THEN
      UPDATE tm.member SET breakout=NULL WHERE room=q.id AND breakout IS NOT NULL
        AND (op='group-close-all' OR breakout=child);
      DELETE FROM tm.breakout WHERE room=q.id AND (op='group-close-all' OR id=child);
      IF NOT FOUND THEN RETURN 'stale'; END IF;
    ELSE RETURN 'denied';
  END CASE;
  -- Owner edits share a compare-and-swap fence. Attendee activity never
  -- increments the public root version or broadcasts another group's revision.
  UPDATE tm.member SET revision=revision+1 WHERE room=q.id AND person=actor.person;
  RETURN 'ok';
END
$$;
-- next
ALTER FUNCTION tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)
  RENAME TO root_control;
-- next
REVOKE EXECUTE ON FUNCTION tm.root_control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid)
  FROM tm_runtime;
-- next
CREATE FUNCTION tm.control(op text,handle bytea,pre bytea,host_handle bytea,guest bytea,ref text,
  room_version integer,actor_revision integer,target_alias uuid,target_revision integer,k uuid,
  child uuid DEFAULT NULL,title_input text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  editing boolean:=left(op,6)='group-';
  result jsonb;
  outcome text;
  q tm.room;
  actor tm.member;
  placement jsonb;
BEGIN
  -- root_control takes the existing account, device and root locks, validates
  -- contact and expiry and sweeps revocations before any group access.
  result:=tm.root_control(CASE WHEN editing THEN 'sync' ELSE op END,handle,pre,host_handle,guest,ref,
    room_version,actor_revision,target_alias,target_revision,k);
  IF result->>'kind' IS DISTINCT FROM 'snapshot' OR result->>'status' IS DISTINCT FROM 'connected'
    THEN RETURN CASE WHEN editing AND result->>'kind'='snapshot' THEN '{"error":"denied"}'::jsonb ELSE result END; END IF;
  SELECT * INTO STRICT q FROM tm.room WHERE public_ref=result->>'room';
  SELECT * INTO STRICT actor FROM tm.member WHERE room=q.id AND alias=(result->>'self')::uuid;
  IF editing THEN
    IF k IS NULL OR room_version IS DISTINCT FROM q.version OR actor_revision IS DISTINCT FROM actor.revision
      THEN RETURN '{"error":"stale"}'; END IF;
    outcome:=tm.change_breakout(q,actor,op,child,title_input,target_alias,target_revision);
    IF outcome<>'ok' THEN RETURN jsonb_build_object('error',outcome); END IF;
    result:=tm.root_control('sync',handle,pre,host_handle,guest,ref,NULL,NULL,NULL,NULL,NULL);
    IF result->>'kind' IS DISTINCT FROM 'snapshot' OR result->>'status' IS DISTINCT FROM 'connected'
      OR tm.now_ms()>=(result->>'until')::bigint THEN
      RAISE EXCEPTION 'expired control' USING ERRCODE='TM001';
    END IF;
    SELECT * INTO STRICT actor FROM tm.member WHERE room=q.id AND person=actor.person;
  END IF;
  IF actor.role='host' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',title) ORDER BY slot),'[]'::jsonb)
      INTO placement FROM tm.breakout WHERE room=q.id;
    result:=result||jsonb_build_object('groups',placement);
  ELSIF actor.breakout IS NOT NULL THEN
    SELECT jsonb_build_object('id',id,'name',title,'inside',actor.inside) INTO STRICT placement
      FROM tm.breakout WHERE room=q.id AND id=actor.breakout;
    result:=result||jsonb_build_object('placement',placement);
  END IF;
  RETURN result||jsonb_build_object('count',(SELECT count(*) FROM jsonb_array_elements(result->'people') p
    WHERE p->>'state' IN ('connected','reconnecting')));
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.control(text,bytea,bytea,bytea,bytea,text,integer,integer,uuid,integer,uuid,uuid,text)
  TO tm_runtime;
