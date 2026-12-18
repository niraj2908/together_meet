ALTER TABLE tm.member ADD COLUMN waiting_until bigint;
-- next
CREATE FUNCTION tm.wait_window() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.state='waiting' AND (TG_OP='INSERT' OR OLD.state<>'waiting') THEN
    NEW.waiting_until:=tm.now_ms()+300000;
  ELSIF NEW.state<>'waiting' THEN
    NEW.waiting_until:=NULL;
  END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER wait_window BEFORE INSERT OR UPDATE OF state ON tm.member
  FOR EACH ROW EXECUTE FUNCTION tm.wait_window();
-- next
CREATE FUNCTION tm.expire_waiters() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Old requests with no known start time also fail closed.
  UPDATE tm.member SET state='left',revision=revision+1 WHERE room=NEW.id
    AND state='waiting' AND (waiting_until IS NULL OR waiting_until<=NEW.observed);
  RETURN NULL;
END
$$;
-- next
CREATE TRIGGER expire_waiters AFTER UPDATE OF observed ON tm.room
  FOR EACH ROW EXECUTE FUNCTION tm.expire_waiters();
-- next
CREATE FUNCTION tm.check_commit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  moment bigint;
  q tm.room;
BEGIN
  SELECT * INTO STRICT q FROM tm.room WHERE id=NEW.room;
  moment:=tm.now_ms();
  -- Even a stall between command return and COMMIT must not create a late grant.
  IF q.state<>'active' OR moment<q.observed OR moment>=least(q.deadline,NEW.until_ms,
      OLD.until_ms,OLD.waiting_until)
    OR NOT EXISTS (SELECT FROM tm.device WHERE room=NEW.room AND id=NEW.device
      AND epoch=NEW.device_epoch AND NOT revoked AND expires>moment)
    OR (NEW.state='approved' AND NOT EXISTS (
      SELECT FROM tm.member m JOIN tm.device d ON d.room=m.room AND d.id=m.device
        WHERE m.room=q.id AND m.person=q.host AND m.state='connected'
          AND NOT d.revoked AND d.epoch=m.device_epoch AND d.expires>moment))
  THEN RAISE EXCEPTION 'grant expired' USING ERRCODE='TM001'; END IF;
  RETURN NULL;
END
$$;
-- next
CREATE CONSTRAINT TRIGGER grant_deadline AFTER UPDATE ON tm.member
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state IN ('approved','admitted','connected'))
  EXECUTE FUNCTION tm.check_commit();
-- next
CREATE FUNCTION tm.retire(r uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  q tm.room;
  moment bigint;
BEGIN
  -- Maintenance only. Take device locks before deleting their parent members.
  PERFORM FROM tm.device WHERE room=r ORDER BY id FOR UPDATE;
  SELECT * INTO q FROM tm.room WHERE id=r FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  moment:=tm.now_ms();
  IF moment<greatest(q.started,q.observed) THEN
    RAISE EXCEPTION 'clock rollback' USING ERRCODE='TM001';
  END IF;
  UPDATE tm.room SET observed=moment WHERE id=r;
  PERFORM tm.sweep(r,moment);
  DELETE FROM tm.member WHERE room=r AND person<>q.host AND state IN ('left','removed');
  DELETE FROM tm.invite i WHERE i.room=r AND NOT EXISTS (
    SELECT FROM tm.member m WHERE m.room=r AND m.invite=i.id);
  -- Removal markers and key history survive for the entire room lifetime.
END
$$;
