export type StepStatus = "done" | "current" | "pending" | "failed" | "blocked"

export interface StepItem {
  title: string
  description?: string
  status: StepStatus
  time?: string
}

export interface StepsSpec {
  title?: string
  description?: string
  items: StepItem[]
  truncated?: boolean
}

const MAX_ITEMS = 12
const STATUS_ALIASES: Record<string, StepStatus> = {
  done: "done",
  complete: "done",
  completed: "done",
  success: "done",
  current: "current",
  active: "current",
  in_progress: "current",
  "in-progress": "current",
  pending: "pending",
  todo: "pending",
  failed: "failed",
  error: "failed",
  blocked: "blocked",
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function parseStatus(value: unknown): StepStatus {
  return STATUS_ALIASES[String(value ?? "pending").trim().toLowerCase()] ?? "pending"
}

/** Parse the compact JSON used by both `steps` and `timeline` fences. */
export function parseStepsSpec(code: string): StepsSpec | null {
  try {
    const raw = JSON.parse(code)
    const itemsRaw = Array.isArray(raw) ? raw : raw && Array.isArray(raw.items) ? raw.items : null
    if (!itemsRaw || itemsRaw.length === 0) return null

    const items: StepItem[] = []
    for (const item of itemsRaw.slice(0, MAX_ITEMS)) {
      const title = text(item?.title)
      if (!title) return null
      items.push({
        title,
        description: text(item?.description),
        status: parseStatus(item?.status),
        time: text(item?.time),
      })
    }
    if (items.length === 0) return null

    return {
      title: text(Array.isArray(raw) ? undefined : raw?.title),
      description: text(Array.isArray(raw) ? undefined : raw?.description),
      items,
      truncated: itemsRaw.length > MAX_ITEMS,
    }
  } catch {
    return null
  }
}
