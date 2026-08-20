export type CalloutType = "note" | "info" | "warning" | "error" | "passed"

const CALL_OUT_ALIASES: Record<string, CalloutType> = {
  note: "note",
  info: "info",
  tip: "info",
  warning: "warning",
  warn: "warning",
  error: "error",
  failed: "error",
  fail: "error",
  danger: "error",
  passed: "passed",
  success: "passed",
  ok: "passed",
  pass: "passed",
}

export function parseCalloutType(className?: string, meta?: unknown): CalloutType | null {
  const token = String(className || "")
    .replace(/^language-/, "")
    .replace(/[:;\s]+$/, "")
    .trim()
    .toLowerCase()
  if (token !== "callout") return null
  const type = String(meta || "").trim().toLowerCase()
  return type ? (CALL_OUT_ALIASES[type] ?? null) : "note"
}
