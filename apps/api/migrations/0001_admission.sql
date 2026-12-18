CREATE TABLE tm.account (
  id uuid PRIMARY KEY
);
-- next
CREATE TABLE tm.room (
  id uuid PRIMARY KEY,
  host uuid NOT NULL,
  host_role text NOT NULL CHECK (host_role IN ('host','anonymousHost')),
  started bigint NOT NULL CHECK (started BETWEEN 0 AND 8639999997600000),
  deadline bigint GENERATED ALWAYS AS (started + 2400000) STORED,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','ended','expired')),
  locked boolean NOT NULL DEFAULT false,
  observed bigint NOT NULL DEFAULT 0
);
-- next
CREATE FUNCTION tm.protect_room() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.host, NEW.host_role, NEW.started) IS DISTINCT FROM
     (OLD.id, OLD.host, OLD.host_role, OLD.started)
     OR NEW.observed < OLD.observed OR (OLD.state <> 'active' AND NEW.state <> OLD.state)
  THEN RAISE EXCEPTION 'immutable room' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END
$$;
-- next
CREATE TRIGGER protect_room BEFORE UPDATE ON tm.room
  FOR EACH ROW EXECUTE FUNCTION tm.protect_room();
-- next
CREATE TABLE tm.invite (
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  id uuid NOT NULL,
  person uuid NOT NULL,
  expires bigint NOT NULL CHECK (expires > 0),
  revoked boolean NOT NULL DEFAULT false,
  PRIMARY KEY (room,id),
  UNIQUE (room,person,id)
);
-- next
CREATE TABLE tm.member (
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  person uuid NOT NULL,
  account uuid REFERENCES tm.account ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('host','anonymousHost','coHost','participant','guest')),
  device uuid NOT NULL,
  device_epoch integer NOT NULL DEFAULT 1 CHECK (device_epoch > 0),
  invite uuid,
  state text NOT NULL CHECK (state IN ('waiting','approved','admitted','connected','reconnecting','removed','left')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  until_ms bigint,
  ticket uuid,
  issuer uuid,
  issuer_epoch integer,
  PRIMARY KEY (room,person),
  UNIQUE (room,person,role),
  UNIQUE (room,account),
  CHECK ((account IS NULL) = (role IN ('anonymousHost','guest'))),
  CHECK ((until_ms IS NOT NULL) = (state IN ('approved','admitted','reconnecting'))),
  CHECK (until_ms IS NULL OR until_ms > 0),
  CHECK ((ticket IS NOT NULL) = (state IN ('approved','admitted'))),
  CHECK ((issuer IS NOT NULL) = (ticket IS NOT NULL)),
  CHECK ((issuer_epoch IS NOT NULL) = (ticket IS NOT NULL)),
  CHECK (state NOT IN ('waiting','approved','admitted') OR
         (role IN ('participant','guest') AND invite IS NOT NULL)),
  FOREIGN KEY (room,person,invite) REFERENCES tm.invite(room,person,id)
);
-- next
CREATE UNIQUE INDEX single_host ON tm.member(room) WHERE role IN ('host','anonymousHost');
-- next
ALTER TABLE tm.room ADD CONSTRAINT current_host FOREIGN KEY(id,host,host_role)
  REFERENCES tm.member(room,person,role) DEFERRABLE INITIALLY DEFERRED;
-- next
CREATE TABLE tm.device (
  room uuid NOT NULL,
  id uuid NOT NULL,
  person uuid NOT NULL,
  epoch integer NOT NULL DEFAULT 1 CHECK (epoch > 0),
  expires bigint NOT NULL CHECK (expires > 0),
  revoked boolean NOT NULL DEFAULT false,
  paired boolean NOT NULL DEFAULT false,
  PRIMARY KEY (room,id),
  UNIQUE (room,person,id),
  FOREIGN KEY (room,person) REFERENCES tm.member ON DELETE CASCADE
);
-- next
ALTER TABLE tm.member ADD CONSTRAINT primary_device FOREIGN KEY(room,person,device)
  REFERENCES tm.device(room,person,id) DEFERRABLE INITIALLY DEFERRED;
-- next
ALTER TABLE tm.member ADD CONSTRAINT approval_device FOREIGN KEY(room,issuer)
  REFERENCES tm.device(room,id) DEFERRABLE INITIALLY DEFERRED;
-- next
CREATE TABLE tm.removal (
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  person uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  PRIMARY KEY (room,person)
);
-- next
CREATE TABLE tm.operation (
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  actor uuid NOT NULL,
  action text NOT NULL CHECK (action='reserve'),
  request uuid NOT NULL,
  digest bytea NOT NULL CHECK (octet_length(digest)=32),
  ticket uuid NOT NULL,
  PRIMARY KEY (room,actor,action,request)
);
-- next
CREATE TABLE tm.invalidation (
  room uuid NOT NULL REFERENCES tm.room ON DELETE CASCADE,
  subject uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('removed','revoked','invite','closed','locked')),
  version integer NOT NULL,
  PRIMARY KEY (room,subject,reason,version)
);
-- next
CREATE FUNCTION tm.now_ms() RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$
  SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint
$$;
-- next
CREATE FUNCTION tm.sweep(r uuid, moment bigint) RETURNS void LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN
  -- Caller holds the root row. A disconnected or revoked issuer cannot
  -- leave a redeemable reservation. Release device-bound grace separately.
  UPDATE tm.member m
  SET state=CASE WHEN m.state='approved' THEN 'waiting' ELSE 'left' END,
      revision=revision+1, until_ms=NULL, ticket=NULL, issuer=NULL, issuer_epoch=NULL
  WHERE m.room=r AND m.state NOT IN ('removed','left','waiting') AND (
    m.until_ms <= moment OR
    NOT EXISTS (SELECT FROM tm.device d WHERE d.room=r AND d.id=m.device
      AND d.epoch=m.device_epoch AND NOT d.revoked AND d.expires>moment)
    OR (m.ticket IS NOT NULL AND (
      NOT EXISTS (SELECT FROM tm.invite i WHERE i.room=r AND i.id=m.invite
        AND NOT i.revoked AND i.expires>moment)
      OR NOT EXISTS (SELECT FROM tm.device d JOIN tm.member a
          ON a.room=d.room AND a.person=d.person AND a.device=d.id
        WHERE d.room=r AND d.id=m.issuer AND d.epoch=m.issuer_epoch
          AND NOT d.revoked AND d.expires>moment AND a.state='connected'
          AND a.role IN ('host','anonymousHost','coHost') AND a.device_epoch=d.epoch)
    ))
  );
  UPDATE tm.room q SET state=CASE WHEN q.deadline<=moment THEN 'expired' ELSE 'ended' END
    WHERE q.id=r AND q.state='active' AND (q.deadline<=moment OR
      EXISTS(SELECT FROM tm.member WHERE room=r AND person=q.host AND state='left'));
  IF FOUND THEN
    UPDATE tm.member SET state='left',revision=revision+1,until_ms=NULL,ticket=NULL,
      issuer=NULL,issuer_epoch=NULL WHERE room=r AND state NOT IN ('removed','left');
    INSERT INTO tm.invalidation VALUES(r,r,'closed',1);
  END IF;
END
$$;
