import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { watchAssets } from "./hot.ts";
import { capabilities } from "./capabilities.ts";
import { connection, type Status } from "./connection.ts";
import { Account } from "./account.tsx";

const messages = {
  checking: ["Checking backend…", "Waiting for the local readiness response."],
  connected: ["Backend connected", "The local API is ready to serve requests."],
  unavailable: ["Backend unavailable", "Check that the local API is running, then refresh."],
  timeout: ["Connection timed out", "No response within four seconds. Try refreshing."],
  invalid: ["Unexpected response", "Check the API address and response format."],
} satisfies Record<Status, [string, string]>;

function LinkDiagram({ connected }: { connected: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className="diagram"
      viewBox="0 0 225 80"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <linearGradient id="glass" x2="0.45" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor="#b9e1f4" stopOpacity=".6" />
        </linearGradient>
      </defs>
      <path strokeDasharray="2 6" d="M66 40h92" />
      {connected && <path strokeWidth="2.5" d="M92 40h10l5-10 8 21 6-11h10" />}
      <g stroke="#a3c9db" fill="url(#glass)">
        <rect x="4" y="10" width="60" height="60" rx="17" />
        <rect x="161" y="10" width="60" height="60" rx="17" />
      </g>
      <rect x="19" y="27" width="30" height="25" rx="4" />
      <path d="M20 35h28M25 31h1m4 0h1" />
      <rect x="177" y="27" width="28" height="10" rx="3" />
      <rect x="177" y="43" width="28" height="10" rx="3" />
      <path d="M182 32h2m-2 16h2" />
    </svg>
  );
}

function Diagnostics() {
  const [status, setStatus] = useState<Status>("checking");
  const [client] = useState(() => connection(setStatus));
  const [groups, setGroups] = useState(() => capabilities(window));
  useEffect(() => {
    void client.refresh();
    return client.cancel;
  }, [client]);
  function refresh() {
    setGroups(capabilities(window));
    void client.refresh();
  }
  const [title, detail] = messages[status];
  return (
    <>
      <header>
        <div className="brand">
          <img src={new URL("./mark.svg", import.meta.url).href} alt="" width="38" height="38" />
          Together Meet
        </div>
        <span className="stage">Development · Stage 1</span>
      </header>
      <main>
        <div className="heading">
          <h1>System diagnostics</h1>
          <button type="button" onClick={refresh}>
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" />
            </svg>
            Refresh
          </button>
        </div>
        <section className="backend" data-state={status}>
          <div role="status" aria-atomic="true">
            <h2>{title}</h2>
            <p>{detail}</p>
          </div>
          <LinkDiagram connected={status === "connected"} />
        </section>
        <h2>Browser capabilities</h2>
        <p>
          These checks only detect exposed APIs. They don’t test functionality or request
          permissions.
        </p>
        {Object.entries(groups).map(([group, items]) => (
          <section className="group" key={group}>
            <h3>{group}</h3>
            <dl>
              {Object.entries(items).map(([name, found]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd data-found={found}>
                    <span aria-hidden="true">{found ? "✓" : "–"}</span>
                    {found ? "Detected" : "Not detected"}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <footer>
          Capability results stay in this tab. Only the local API is checked over the network.
        </footer>
      </main>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
const app = createRoot(root);
const diagnostics = location.pathname === "/diagnostics";
if (diagnostics) document.title = "System diagnostics · Together Meet";
app.render(diagnostics ? <Diagnostics /> : <Account />);

if (import.meta.env.TOGETHER_WATCH === true) watchAssets(() => app.unmount());
