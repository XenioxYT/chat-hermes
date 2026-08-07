import { useState } from "react"
import { Card } from "../ui/card"

const STORAGE_KEY = "webchat_aurora_debug"

/** Read the persisted debug flag (safe in private/restricted contexts). */
export function isAuroraDebug(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

/** Set the flag and notify MessageInput (same tab) via a custom event. */
export function setAuroraDebug(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "1" : "")
  } catch {
    // Non-persistent, in-memory only — still dispatch below.
  }
  window.dispatchEvent(new CustomEvent("webchat:aurora-debug", { detail: enabled }))
}

export default function DevTab() {
  const [raysDebug, setRays] = useState(isAuroraDebug())

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-4">
      {/* Debug */}
      <Card className="border-border/30 bg-card/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <div>
            <h2 className="text-sm font-semibold">Debug</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Temporary diagnostics for development.</p>
          </div>
        </div>
        <label className="mt-3 flex cursor-pointer items-center justify-between rounded-lg border border-border/25 bg-background/20 px-3 py-2.5">
          <span>
            <span className="block text-xs font-medium">Always show aurora rays</span>
            <span className="block text-[11px] text-muted-foreground">
              Permanently display the aurora effect in the message box, even when nothing is loading.
            </span>
          </span>
          <input
            type="checkbox"
            checked={raysDebug}
            onChange={(event) => {
              setRays(event.target.checked)
              setAuroraDebug(event.target.checked)
            }}
            aria-label="Always show aurora rays"
            className="size-4 accent-primary"
          />
        </label>
      </Card>
    </div>
  )
}
