ALTER FUNCTION tm.planner(bytea,text,jsonb,text,bytea,bytea) RENAME TO plan_action;
-- next
REVOKE EXECUTE ON FUNCTION tm.plan_action(bytea,text,jsonb,text,bytea,bytea) FROM tm_runtime;
-- next
CREATE FUNCTION tm.planner(handle bytea,op text,p jsonb,new_ref text,link bytea,short_digest bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  result jsonb;
  prior tm.room;
  moment bigint;
BEGIN
  -- Only an eligible launch, with the account, session, device and scheduled
  -- root already locked and the revision checked, can return occupied.
  result:=tm.plan_action(handle,op,p,new_ref,link,short_digest);
  IF op IS DISTINCT FROM 'launch' OR result->>'error' IS DISTINCT FROM 'occupied' THEN
    RETURN result;
  END IF;

  -- one_instant_owner bounds this to one other root. Never wait on a
  -- second root out of order or let a competing handoff lose its lock.
  SELECT old.* INTO prior FROM tm.room old JOIN tm.room booking ON booking.creator=old.creator
    WHERE booking.public_ref=p->>'id' AND old.id<>booking.id
      AND old.closed_ms IS NULL AND (old.scheduled_ms IS NULL OR old.started IS NOT NULL)
    FOR UPDATE OF old SKIP LOCKED;
  IF NOT FOUND THEN RETURN '{"error":"stale"}'; END IF;
  moment:=tm.now_ms();
  IF moment<prior.observed THEN RETURN '{"error":"stale"}'; END IF;

  -- The same observation trigger as a control read handles deadline,
  -- host contact, idle and revocation. Never refresh seen or host_activity.
  UPDATE tm.room SET observed=moment WHERE id=prior.id;
  IF EXISTS(SELECT FROM tm.room WHERE id=prior.id AND closed_ms IS NULL) THEN
    RETURN result;
  END IF;
  -- Recheck all authority, cutoffs and the original key after reconciliation.
  RETURN tm.plan_action(handle,op,p,new_ref,link,short_digest);
END
$$;
-- next
GRANT EXECUTE ON FUNCTION tm.planner(bytea,text,jsonb,text,bytea,bytea) TO tm_runtime;
