CREATE FUNCTION tm.observe_cohost_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
-- Transfer eligibility uses the same unique live-owner slot as launch.
-- Observe a co-host's *other* room on their own contact, never from a
-- roster scan by another user. Do not poll or heartbeat a second room.
BEGIN
  -- Already holding the current root. Skip a busy prior root and leave
  -- delegation denied until the next sync. The indexed predicate matches
  -- one_instant_owner. Only the normal observation trigger decides closure.
  UPDATE tm.room SET observed=NEW.contact WHERE id=(
    SELECT q.id FROM tm.room q WHERE q.creator=sha256(uuid_send(NEW.account))
      AND q.closed_ms IS NULL AND (q.scheduled_ms IS NULL OR q.started IS NOT NULL)
      AND q.id<>NEW.room AND q.observed<=NEW.contact
      AND (least(tm.start_by(q),q.seen+60000)<=NEW.contact OR NOT EXISTS (
        SELECT FROM tm.device d JOIN tm.member m ON m.room=d.room AND m.device=d.id
          WHERE d.room=q.id AND m.person=q.host AND d.epoch=m.device_epoch
            AND NOT d.revoked AND d.expires>NEW.contact AND m.state IN ('owner','connected')))
    FOR UPDATE OF q SKIP LOCKED);
  RETURN NULL;
END
$$;
-- next
CREATE TRIGGER observe_cohost_quota AFTER UPDATE OF contact ON tm.member
  FOR EACH ROW WHEN (NEW.role='coHost' AND NEW.state='connected' AND NEW.contact IS DISTINCT FROM OLD.contact)
  EXECUTE FUNCTION tm.observe_cohost_quota();
