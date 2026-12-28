import { useRef, useState } from "react";
import {
  groupName,
  type Control,
  type ControlBody,
  type Group,
  type Person,
  type Snapshot,
} from "@together/contracts";

export type RoomCommand = (
  op: Control,
  target?: Person,
  base?: Snapshot,
  options?: Pick<ControlBody, "group" | "name">,
) => void;
type Props = { data: Snapshot; busy: boolean; command: RoomCommand };

export function Assignment({
  data,
  busy,
  person,
  label,
  command,
}: Props & { person: Person; label: string }) {
  const [choice, setChoice] = useState(person.group ?? "");
  const current =
    choice && !data.groups?.some((g) => g.id === choice) ? (person.group ?? "") : choice;
  if (data.locked && !person.group) return null;
  return (
    <form
      className="assignGroup"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || (data.locked && current) || current === (person.group ?? "")) return;
        command(
          current ? "group-assign" : "group-recall",
          person,
          data,
          current ? { group: current } : undefined,
        );
      }}
    >
      <select
        aria-label={`Room for ${label}`}
        disabled={busy}
        value={current}
        onChange={(e) => setChoice(e.target.value)}
      >
        <option value="">Main room</option>
        {data.groups?.map((g) => (
          <option disabled={data.locked} key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={busy || current === (person.group ?? "") || (data.locked && !!current)}
      >
        {current || !person.group ? "Assign" : "Recall"}
      </button>
    </form>
  );
}

function GroupForm({ data, command, busy, groups, confirm }: OrganizerProps) {
  const [editing, setEditing] = useState<Group | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const clean = groupName(name);
  const conflict = groups.some((g) => g.name === clean);
  const blocked = busy || !!data.transfer || !data.present;
  const canAdd = groups.length < 20;
  const unassigned = data.people.filter(
    (p) => p.state === "connected" && !p.group && (p.role === "participant" || p.role === "guest"),
  ).length;
  return (
    <section aria-labelledby="groupTitle" className="groupTools">
      <div className="roomTitle">
        <h2 id="groupTitle">
          Breakout rooms <span>{groups.length}</span>
        </h2>
      </div>
      <p className="roomNote">
        {data.locked
          ? "Entry and assignment paused. Unentered assignments were cleared."
          : data.transfer
            ? "Room changes paused during ownership transfer."
            : "Assign attendees below. Moving someone removes their old roster and any pending co-host invitation. They choose when to enter. Use non-sensitive room names."}
      </p>
      {!data.locked && (canAdd || editing) && (
        <form
          className="roomButtons"
          onSubmit={(e) => {
            e.preventDefault();
            if (blocked || !clean || conflict) return;
            if (editing)
              command("group-rename", undefined, data, { group: editing.id, name: clean });
            else command("group-create", undefined, data, { name: clean });
          }}
        >
          <label htmlFor="groupName">{editing ? "New room name" : "Room name"}</label>
          <input
            id="groupName"
            ref={input}
            maxLength={64}
            autoComplete="off"
            value={name}
            required
            disabled={blocked}
            onChange={(e) => setName(e.target.value)}
            aria-describedby="groupHelp"
          />
          <button className="primary" type="submit" disabled={blocked || !clean || conflict}>
            {editing ? "Save name" : "Create room"}
          </button>
          {editing && (
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setName("");
              }}
            >
              Cancel
            </button>
          )}
          <small id="groupHelp" role="status">
            {conflict
              ? "Use a distinct room name."
              : name && !clean
                ? "Choose a readable name of up to 32 characters."
                : "Up to 32 characters. Maximum 20 rooms."}
          </small>
        </form>
      )}
      {groups.length > 0 && (
        <>
          <ul>
            {groups.map((g) => (
              <li key={g.id} className="person">
                <div className="identity">
                  <strong>
                    <bdi>{g.name}</bdi>
                  </strong>
                </div>
                <div className="rowTools">
                  {!data.locked && (
                    <button
                      type="button"
                      disabled={blocked}
                      aria-label={`Rename ${g.name}`}
                      onClick={() => {
                        setEditing(g);
                        setName(g.name);
                        requestAnimationFrame(() => input.current?.focus());
                      }}
                    >
                      Rename
                    </button>
                  )}
                  <button
                    type="button"
                    className="stop"
                    disabled={blocked}
                    aria-label={`Close ${g.name}`}
                    onClick={() =>
                      confirm(
                        "group-close",
                        `Close “${g.name}”`,
                        "Everyone assigned here will return to the main room and see its roster.",
                        g.id,
                      )
                    }
                  >
                    Close
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="roomButtons">
            {!data.locked && (
              <button
                type="button"
                disabled={blocked || !unassigned}
                onClick={() =>
                  confirm(
                    "group-distribute",
                    "Distribute participants",
                    "Divide all currently unassigned, connected attendees across rooms in turn. Existing assignments stay in place. Pending co-host invitations for those moved will end.",
                  )
                }
              >
                Distribute unassigned ({unassigned})
              </button>
            )}
            <button
              type="button"
              className="stop"
              disabled={blocked}
              onClick={() =>
                confirm(
                  "group-close-all",
                  "Close all rooms",
                  "Everyone will return to the main room and see its roster. All breakout assignments will end.",
                )
              }
            >
              Close all rooms
            </button>
          </div>
        </>
      )}
    </section>
  );
}

type PanelProps = Props & {
  confirm: (op: Control, title: string, description: string, group?: string) => void;
};
type OrganizerProps = PanelProps & { groups: Group[] };
export function Breakouts(props: PanelProps) {
  const { data, command, busy } = props;
  const g = data.placement;
  if (g)
    return (
      <section className="groupTools" aria-labelledby="scopeTitle">
        <div className="roomTitle">
          <h2 id="scopeTitle">
            {g.inside ? "Breakout" : "Assigned room"} · <bdi>{g.name}</bdi>
          </h2>
        </div>
        <p className="roomNote">
          {g.inside
            ? "Only this group is listed. The host manages all assignments."
            : "You’re outside both rosters. Enter this group or return to the main room."}
        </p>
        <div className="roomButtons">
          {!g.inside && (
            <button
              className="primary"
              type="button"
              disabled={busy || data.locked || !data.present}
              onClick={() => command("group-enter", undefined, data, { group: g.id })}
            >
              Enter room
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => command("group-return", undefined, data, { group: g.id })}
          >
            Return to main room
          </button>
        </div>
      </section>
    );
  if (!data.groups) return null;
  return (
    <GroupForm {...props} groups={data.groups} key={JSON.stringify([data.groups, data.locked])} />
  );
}
