import { passwordProblem, type BrowserSession } from "@together/contracts";

export function passwordHint(value: string) {
  if (!value) return "Use 15+ characters. Spaces count.";
  switch (passwordProblem(value)) {
    case "password_size":
      return "Use at most 1,024 UTF-8 bytes.";
    case "password_common":
      return "Choose a less common passphrase.";
    case "password_short": {
      const left = 15 - Array.from(value.normalize("NFC")).length;
      return `Add ${left} more character${left === 1 ? "" : "s"}.`;
    }
    default:
      return null;
  }
}

// Validate before submitting. Never include any entered text in errors or component state.
export function replacementProblem(
  current: string,
  next: string,
  confirmation: FormDataEntryValue | null,
) {
  const problem = passwordProblem(next);
  if (problem) return { field: "newPassword", reason: problem } as const;
  if (current.normalize("NFC") === next.normalize("NFC"))
    return { field: "newPassword", reason: "password_unchanged" } as const;
  if (next !== confirmation) return { field: "confirmation", reason: "mismatch" } as const;
  return null;
}

// The browser clock is a display aid only. Use absolute times if it conflicts with the server.
export function sessionSummary(
  session: Pick<BrowserSession, "created" | "activity" | "expires">,
  now: number,
) {
  if (!Number.isFinite(now) || now < session.activity || now >= session.expires) return null;
  const age = Math.floor((now - session.created) / 60000);
  const remaining = Math.floor((session.expires - now) / 60000);
  const minutes = (n: number) => `${n} min`;
  return {
    signedIn: age === 0 ? "Signed in just now" : `Signed in ${minutes(age)} ago`,
    expires: remaining === 0 ? "Expires in under a minute" : `Expires in ${minutes(remaining)}`,
  };
}
