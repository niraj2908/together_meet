// Read property presence only. Even a storage getter can throw in a restricted context.
function read(root: unknown, key: string): unknown {
  if ((typeof root !== "object" && typeof root !== "function") || root === null) return undefined;
  try {
    return Reflect.get(root, key);
  } catch {
    return undefined;
  }
}

export function capabilities(browser: object) {
  const navigator = read(browser, "navigator");
  const media = read(navigator, "mediaDevices");
  const exposes = (key: string) => typeof read(browser, key) === "function";
  const hasStreams = (key: string) =>
    typeof read(read(read(browser, key), "prototype"), "createEncodedStreams") === "function";
  const secure = read(browser, "isSecureContext");
  return {
    "Media & sharing": {
      WebRTC: exposes("RTCPeerConnection"),
      "Media devices": media != null,
      "Screen sharing": typeof read(media, "getDisplayMedia") === "function",
      "Script transform": exposes("RTCRtpScriptTransform"),
      "Encoded streams (legacy)": hasStreams("RTCRtpSender") && hasStreams("RTCRtpReceiver"),
    },
    "Browser runtime": {
      "Secure context": secure === true,
      "Web Workers": exposes("Worker"),
      IndexedDB: read(browser, "indexedDB") != null,
      WebAssembly: read(browser, "WebAssembly") != null,
    },
    "Optional APIs": {
      WebGPU: read(navigator, "gpu") != null,
      Translator: exposes("Translator"),
      "Language detector": exposes("LanguageDetector"),
    },
  };
}
