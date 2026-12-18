// The dev server publishes hashed CSS and entry module paths after each complete build.
export function watchAssets(dispose: () => void) {
  if (typeof EventSource !== "function") return;
  const updates = new EventSource("/__updates");
  const style = document.querySelector('link[rel="stylesheet"]');
  updates.onmessage = (event: MessageEvent<string>) => {
    const path = event.data;
    if (/^\/assets\/[\w-]+\.css$/.test(path) && style?.getAttribute("href") !== path) {
      style?.setAttribute("href", path);
    }
    if (!/^\/assets\/[\w-]+\.js$/.test(path) || new URL(import.meta.url).pathname === path) return;
    updates.close();
    dispose();
    // Undo can restore an already evaluated module URL. Force fresh execution.
    void import(`${path}?t=${Date.now()}`).catch(() => location.reload());
  };
}
