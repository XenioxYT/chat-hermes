import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, Loader2, MapPin } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { fetchConnectionEvents, type ConnEvent } from "@/api/client"

type ViewMode = "month" | "week" | "day"

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]

function startOfDay(d: Date): Date {
  const c = new Date(d)
  c.setHours(0, 0, 0, 0)
  return c
}

function addDays(d: Date, n: number): Date {
  const c = new Date(d)
  c.setDate(c.getDate() + n)
  return c
}

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** Local date key (YYYY-MM-DD) for an ISO event start/end string. */
function eventDayKey(iso?: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return toISODate(d)
}

function eventTimeLabel(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  // All-day events from Google come as YYYY-MM-DD with no time component.
  if (iso.length === 10) return ""
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}

function isAllDay(iso?: string): boolean {
  return !!iso && iso.length === 10
}

interface CalendarGridProps {
  connectionId: string
}

export default function CalendarGrid({ connectionId }: CalendarGridProps) {
  const [mode, setMode] = useState<ViewMode>("month")
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const [events, setEvents] = useState<ConnEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Window covering the visible range (month = whole month, week = 7 days, day = 1 day)
  const windowStart = useMemo(() => {
    if (mode === "day") return startOfDay(anchor)
    if (mode === "week") return startOfDay(anchor)
    return startOfDay(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  }, [mode, anchor])

  const windowEnd = useMemo(() => {
    if (mode === "day") return addDays(windowStart, 1)
    if (mode === "week") return addDays(windowStart, 7)
    return startOfDay(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1))
  }, [mode, anchor, windowStart])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchConnectionEvents(
        connectionId,
        new Date(windowStart.getTime() - 86400000).toISOString(),
        new Date(windowEnd.getTime() + 86400000).toISOString(),
      )
      setEvents(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load events")
      setEvents([])
    } finally {
      setLoading(false)
    }
  }, [connectionId, windowStart, windowEnd])

  useEffect(() => {
    void load()
  }, [load])

  const nav = (dir: -1 | 1) => {
    if (mode === "month") setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1))
    else if (mode === "week") setAnchor(addDays(anchor, dir * 7))
    else setAnchor(addDays(anchor, dir))
  }

  const goToday = () => {
    const today = startOfDay(new Date())
    setAnchor(today)
  }

  const title = useMemo(() => {
    if (mode === "day") {
      return anchor.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    }
    if (mode === "week") {
      const end = addDays(anchor, 6)
      if (anchor.getMonth() === end.getMonth()) {
        return `${MONTH_NAMES[anchor.getMonth()]} ${anchor.getFullYear()}`
      }
      return `${MONTH_NAMES[anchor.getMonth()]} ${anchor.getFullYear()} – ${MONTH_NAMES[end.getMonth()]} ${end.getFullYear()}`
    }
    return `${MONTH_NAMES[anchor.getMonth()]} ${anchor.getFullYear()}`
  }, [mode, anchor])

  const eventsByDay = useMemo(() => {
    const map = new Map<string, ConnEvent[]>()
    for (const ev of events) {
      const key = eventDayKey(ev.start)
      if (!key) continue
      const list = map.get(key) || []
      list.push(ev)
      map.set(key, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const at = isAllDay(a.start) ? -1 : (a.start ? new Date(a.start).getTime() : 0)
        const bt = isAllDay(b.start) ? -1 : (b.start ? new Date(b.start).getTime() : 0)
        return at - bt
      })
    }
    return map
  }, [events])

  // ── Day view ────────────────────────────────────────────────────────────
  if (mode === "day") {
    const dayKey = toISODate(anchor)
    const dayEvents = eventsByDay.get(dayKey) || []
    return (
      <div className="flex h-full flex-col">
        <CalendarToolbar
          title={title}
          mode={mode}
          setMode={setMode}
          onNav={nav}
          onToday={goToday}
          loading={loading}
        />
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {error ? (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground/70">{error}</p>
          ) : dayEvents.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-subtle">No events this day.</p>
          ) : (
            <div className="space-y-1.5">
              {dayEvents.map((ev) => (
                <EventRow key={ev.id} ev={ev} />
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── Week view ───────────────────────────────────────────────────────────
  if (mode === "week") {
    const days = Array.from({ length: 7 }, (_, i) => addDays(anchor, i))
    return (
      <div className="flex h-full flex-col">
        <CalendarToolbar
          title={title}
          mode={mode}
          setMode={setMode}
          onNav={nav}
          onToday={goToday}
          loading={loading}
        />
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {error ? (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground/70">{error}</p>
          ) : (
            <div className="grid grid-cols-7 gap-1.5">
              {days.map((d) => {
                const key = toISODate(d)
                const dayEvents = eventsByDay.get(key) || []
                const isToday = toISODate(d) === toISODate(new Date())
                return (
                  <button
                    key={key}
                    onClick={() => { setAnchor(d); setMode("day") }}
                    className={cn(
                      "flex min-h-[96px] flex-col gap-1 rounded-lg border border-border/40 p-1.5 text-left transition-colors hover:bg-accent/30",
                    )}
                  >
                    <span className={cn("text-[9px] font-medium", isToday ? "text-accent-text" : "text-muted-foreground/70")}>
                      {DAY_NAMES[d.getDay()]} {d.getDate()}
                    </span>
                    {dayEvents.slice(0, 3).map((ev) => (
                      <span
                        key={ev.id}
                        className="truncate rounded bg-primary/10 px-1 py-0.5 text-[8px] leading-tight text-accent-text"
                        title={ev.summary || ev.subject}
                      >
                        {eventTimeLabel(ev.start)}{eventTimeLabel(ev.start) ? " " : ""}{ev.summary || ev.subject}
                      </span>
                    ))}
                    {dayEvents.length > 3 && (
                      <span className="text-[8px] text-muted-foreground/60">+{dayEvents.length - 3} more</span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── Month view ──────────────────────────────────────────────────────────
  const firstDay = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const lead = firstDay.getDay() // 0 = Sunday
  const daysInMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()
  const cells: (Date | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(anchor.getFullYear(), anchor.getMonth(), i + 1)),
  ]
  while (cells.length % 7 !== 0) cells.push(null)
  const todayKey = toISODate(new Date())

  return (
    <div className="flex h-full flex-col">
      <CalendarToolbar
        title={title}
        mode={mode}
        setMode={setMode}
        onNav={nav}
        onToday={goToday}
        loading={loading}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {error ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground/70">{error}</p>
        ) : (
          <div className="grid grid-cols-7 gap-1.5">
            {DAY_NAMES.map((d) => (
              <div key={d} className="pb-1 text-center text-[9px] font-medium uppercase text-muted-foreground/60">
                {d}
              </div>
            ))}
            {cells.map((d, i) => {
              if (!d) return <div key={`empty-${i}`} />
              const key = toISODate(d)
              const dayEvents = eventsByDay.get(key) || []
              const isToday = key === todayKey
              return (
                <button
                  key={key}
                  onClick={() => { setAnchor(d); setMode("day") }}
                  className={cn(
                    "flex min-h-[68px] flex-col gap-0.5 rounded-lg border p-1 text-left transition-colors hover:bg-accent/30",
                    isToday ? "border-primary/50 bg-primary/5" : "border-border/40",
                  )}
                >
                  <span className={cn("text-[9px] font-medium", isToday ? "text-accent-text" : "text-muted-foreground/70")}>
                    {d.getDate()}
                  </span>
                  {dayEvents.slice(0, 2).map((ev) => (
                    <span
                      key={ev.id}
                      className="truncate rounded bg-primary/10 px-1 py-0.5 text-[8px] leading-tight text-accent-text"
                      title={ev.summary || ev.subject}
                    >
                      {eventTimeLabel(ev.start)}{eventTimeLabel(ev.start) ? " " : ""}{ev.summary || ev.subject}
                    </span>
                  ))}
                  {dayEvents.length > 2 && (
                    <span className="text-[8px] text-muted-foreground/60">+{dayEvents.length - 2} more</span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function CalendarToolbar({
  title,
  mode,
  setMode,
  onNav,
  onToday,
  loading,
}: {
  title: string
  mode: ViewMode
  setMode: (m: ViewMode) => void
  onNav: (dir: -1 | 1) => void
  onToday: () => void
  loading: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border/40 px-1 py-1.5">
      <div className="flex items-center gap-0.5">
        <Button variant="ghost" size="icon-xs" onClick={() => onNav(-1)} title="Previous">
          <ChevronLeft className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={() => onNav(1)} title="Next">
          <ChevronRight className="size-3.5" />
        </Button>
        <Button variant="outline" size="xs" onClick={onToday} className="ml-1 h-6 px-2 text-[10px]">
          Today
        </Button>
      </div>
      <span className="truncate text-xs font-medium text-foreground">{title}</span>
      <div className="flex items-center gap-0.5">
        {loading && <Loader2 className="size-3 animate-spin text-muted-foreground/60" />}
        {(["month", "week", "day"] as ViewMode[]).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={cn(
              "rounded px-1.5 py-0.5 text-[9px] font-medium capitalize transition-colors",
              mode === m ? "bg-primary/15 text-accent-text" : "text-muted-foreground/60 hover:text-muted-foreground",
            )}
          >
            {m}
          </button>
        ))}
      </div>
    </div>
  )
}

function EventRow({ ev }: { ev: ConnEvent }) {
  const label = ev.summary || ev.subject || "(no title)"
  return (
    <div className="rounded-lg border border-border/40 bg-card/30 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium text-foreground">{label}</span>
        {ev.location && (
          <span className="flex shrink-0 items-center gap-1 text-[9px] text-muted-foreground/70">
            <MapPin className="size-2.5" /> {ev.location}
          </span>
        )}
      </div>
      <p className="mt-0.5 text-[10px] text-muted-foreground/70">
        {eventTimeLabel(ev.start)}{ev.end ? ` → ${eventTimeLabel(ev.end)}` : ""}
        {isAllDay(ev.start) ? "All day" : ""}
      </p>
    </div>
  )
}
