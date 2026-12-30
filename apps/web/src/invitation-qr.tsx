import { useEffect, useRef, useState } from "react";

export function InvitationQR({ link }: { link: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!visible) return;
    const node = canvas.current;
    if (!node) return;
    let current = true;
    setStatus("Generating QR…");
    void import("qr")
      .then(({ default: encode }) => {
        if (!current) return;
        const modules = encode(link, "raw", { border: 4, ecc: "medium" });
        const context = node.getContext("2d");
        if (!context) throw new Error();
        node.width = node.height = modules.length * 6;
        context.fillStyle = "white";
        context.fillRect(0, 0, node.width, node.height);
        context.fillStyle = "black";
        modules.forEach((line, y) => {
          line.forEach((dark, x) => {
            if (dark) context.fillRect(x * 6, y * 6, 6, 6);
          });
        });
        setStatus("");
      })
      .catch(() => {
        if (current) setStatus("QR unavailable. Copy the invitation link instead.");
      });
    return () => {
      current = false;
      node.width = 0;
    };
  }, [visible, link]);
  return (
    <div>
      <button
        type="button"
        className="textAction"
        aria-expanded={visible}
        onClick={() => setVisible(!visible)}
      >
        {visible ? "Hide QR code" : "Show QR code"}
      </button>
      {visible && (
        <>
          <span role="status">{status}</span>
          <canvas
            hidden={!!status}
            ref={canvas}
            role="img"
            aria-label="Meeting invitation QR code"
            style={{ maxWidth: "100%", height: "auto" }}
          />
          <p>
            Local only. A phone on another device can’t open a loopback link. Treat this code as
            private.
          </p>
        </>
      )}
    </div>
  );
}
