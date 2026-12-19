import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { watchAssets } from "./hot.ts";
import { Account } from "./account.tsx";
import { routeUnavailable } from "./account-ui.tsx";

const Diagnostics = lazy(() => import("./diagnostics.tsx").catch(routeUnavailable));
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
const app = createRoot(root);
const diagnostics = location.pathname === "/diagnostics";
if (diagnostics) document.title = "System diagnostics · Together Meet";
app.render(
  <Suspense fallback={<main role="status">Loading…</main>}>
    {diagnostics ? <Diagnostics /> : <Account />}
  </Suspense>,
);

if (import.meta.env.TOGETHER_WATCH === true) watchAssets(() => app.unmount());
