ALTER TABLE tm.account_session ADD COLUMN via_passkey boolean NOT NULL DEFAULT false
  CHECK (NOT (via_passkey AND federated))
-- next
ALTER FUNCTION tm.passkey_login(bytea,bytea,bytea,bytea,bigint,boolean,boolean)
  RENAME TO finish_assertion
-- next
REVOKE EXECUTE ON FUNCTION tm.finish_assertion(bytea,bytea,bytea,bytea,bigint,boolean,boolean)
  FROM tm_issuer
-- next
CREATE FUNCTION tm.passkey_login(h bytea,t bytea,pre bytea,handle bytea,
  count_value bigint,backup_eligible boolean,backup_state boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT tm.finish_assertion(h,t,pre,handle,count_value,backup_eligible,backup_state) THEN
    RETURN false;
  END IF;
  UPDATE tm.account_session SET via_passkey=true WHERE digest=sha256(handle);
  IF NOT FOUND THEN RAISE EXCEPTION 'issuance failed' USING ERRCODE='TM001'; END IF;
  RETURN true;
END
$$
-- next
GRANT EXECUTE ON FUNCTION tm.passkey_login(bytea,bytea,bytea,bytea,bigint,boolean,boolean)
  TO tm_issuer
-- next
CREATE OR REPLACE FUNCTION tm.session_view(s tm.account_session,moment bigint) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('account',s.account,'device',s.id,'expires',tm.session_until(s),
    'absolute',s.issued+43200000,'fresh',NOT (s.federated OR s.via_passkey) AND moment<s.issued+300000)
$$
-- next
CREATE OR REPLACE FUNCTION tm.control(op text,handle bytea,pre bytea,host_handle bytea,guest bytea,ref text,
  room_version integer,actor_revision integer,target_alias uuid,target_revision integer,k uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  restricted boolean;
  result jsonb;
BEGIN
  restricted:=handle IS NOT NULL AND EXISTS(SELECT FROM tm.account_session
    WHERE digest=sha256(handle) AND (federated OR via_passkey));
  IF restricted AND op IN ('offer','accept') THEN RETURN jsonb_build_object('error','denied'); END IF;
  result:=tm.local_control(op,handle,pre,host_handle,guest,ref,room_version,actor_revision,target_alias,target_revision,k);
  IF restricted AND result->>'kind'='snapshot' THEN
    result:=jsonb_set(result,'{offer}','false');
    result:=jsonb_set(result,'{people}',(SELECT coalesce(jsonb_agg(jsonb_set(x,'{eligible}','false')),'[]')
      FROM jsonb_array_elements(result->'people') x));
  END IF;
  RETURN result;
END
$$
-- next
ALTER FUNCTION tm.moderate(tm.room,tm.member,tm.account_session,text,uuid,integer,uuid,bigint)
  RENAME TO moderate_member
-- next
CREATE FUNCTION tm.delegation_target(room_id uuid,device_id uuid,account_id uuid,moment bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS(SELECT FROM tm.email_identity e JOIN tm.device d ON d.room=room_id AND d.id=device_id
    JOIN tm.account_session x ON x.id=d.account_session
    WHERE e.account=account_id AND x.account=e.account AND e.verified AND NOT d.revoked
      AND NOT (x.via_passkey OR x.federated) AND x.issued+300000>moment)
$$
-- next
CREATE FUNCTION tm.moderate(q tm.room,actor tm.member,s tm.account_session,op text,
  target_alias uuid,revision_expected integer,k uuid,moment bigint)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- The room is already locked. Check the same target device as the authorized snapshot.
  IF op='offer' AND NOT EXISTS(SELECT FROM tm.member m WHERE m.room=q.id AND m.alias=target_alias
    AND tm.delegation_target(m.room,m.device,m.account,moment)) THEN RETURN 'denied'; END IF;
  RETURN tm.moderate_member(q,actor,s,op,target_alias,revision_expected,k,moment);
END
$$
-- next
CREATE OR REPLACE FUNCTION tm.participant_view(q tm.room,actor tm.member,moment bigint,can_delegate boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',m.alias,'revision',m.revision,'name',m.label,'role',m.role,
      'state',CASE WHEN m.person=q.host AND NOT tm.present(q,moment) THEN 'reconnecting' ELSE m.state END,
      'eligible',can_delegate AND m.role='participant' AND m.state='connected'
        AND tm.delegation_target(m.room,m.device,m.account,moment))
      ORDER BY (m.person=q.host) DESC,m.waiting_until,m.alias),'[]'::jsonb)
    FROM tm.member m WHERE m.room=q.id AND (
      m.state IN ('connected','reconnecting')
      OR actor.role IN ('host','anonymousHost','coHost') AND m.state IN ('waiting','approved','admitted'))
$$
