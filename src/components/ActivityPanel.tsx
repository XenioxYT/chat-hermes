import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Bell,
  BellOff,
  Check,
  Clock3,
  ExternalLink,
  FileText,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
  Zap,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  automationAction,
  createAutomation,
  disableWebPushNotifications,
  enableWebPushNotifications,
  fetchActivity,
  fetchAutomations,
  getWebPushStatus,
  markActivityRead,
  markAllActivityRead,
  type ActivityItem,
  type Automation,
} from "../api/client"
import { Button } from "@/components/ui/button"

interface ActivityPanelProps {
  open: boolean
  onClose: () => void
  onOpenSession?: (sessionId: string) => void
  onUnreadChange?: (unread: number) => void
}

type ActivityTab = "attention" | "running" | "automations" | "recent"

function formatWhen(value?: number | string | null): string {
  if (!value) return ""
  const date = new Date(typeof value === "number" ? value * 1000 : value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function automationSchedule(job: Automation): string {
  if (job.schedule_display) return job.schedule_display
  if (typeof job.schedule === "string") return job.schedule
  return JSON.stringify(job.schedule)
}

function statusLabel(status: string): string {
  return status.replace(/_/g, " ")
}

function isWorkspaceSessionId(value?: string): value is string {
  return Boolean(value && /^sess-[A-Za-z0-9-]+$/.test(value))
}

function activityMetadata(item: ActivityItem): Array<[string, string]> {
  const metadata = item.metadata || {}
  return Object.entries(metadata)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => [key.replace(/_/g, " "), typeof value === "string" ? value : (JSON.stringify(value) ?? String(value))] as [string, string])
}

function ActivityDetail({
  item,
  onClose,
  onOpenSession,
  onOpenAutomations,
}: {
  item: ActivityItem
  onClose: () => void
  onOpenSession?: (sessionId: string) => void
  onOpenAutomations: () => void
}) {
  const metadata = activityMetadata(item)
  const workspaceSession = isWorkspaceSessionId(item.session_id)
  const body = item.detail?.trim() || item.summary?.trim() || "No detail was recorded."
  const isProcessLog = item.kind === "process"
  return (
    <div className="mb-4 rounded-xl border border-primary/25 bg-primary/[0.035] p-4" role="region" aria-label="Activity details">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" />
          <div className="min-w-0">
            <p className="text-sm font-semibold">{item.title}</p>
            <p className="mt-1 text-[11px] capitalize text-muted-foreground">{statusLabel(item.status)} · {formatWhen(item.created_at)}</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onClose}>Close</Button>
      </div>

      <div className={cn("mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-background/80 p-3 text-xs leading-5 text-foreground/85", isProcessLog && "font-mono text-[11px] text-muted-foreground")}>{body}</div>

      <dl className="mt-3 grid gap-2 text-[11px] sm:grid-cols-2">
        <div><dt className="text-muted-foreground">Type</dt><dd className="capitalize">{item.kind}</dd></div>
        {item.event_type && <div><dt className="text-muted-foreground">Event</dt><dd>{item.event_type}</dd></div>}
        {item.session_id && <div><dt className="text-muted-foreground">Origin</dt><dd className="break-all">{item.session_id}</dd></div>}
        {item.job_id && <div><dt className="text-muted-foreground">Automation</dt><dd className="break-all">{item.job_id}</dd></div>}
      </dl>

      {metadata.length > 0 && (
        <div className="mt-3 rounded-lg border border-border/70 bg-background/50 p-3">
          <p className="mb-2 text-[11px] font-medium">Recorded details</p>
          <dl className="space-y-1.5 text-[11px]">
            {metadata.map(([key, value]) => <div key={key} className="grid grid-cols-[auto_1fr] gap-3"><dt className="capitalize text-muted-foreground">{key}</dt><dd className="break-all">{value}</dd></div>)}
          </dl>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {workspaceSession && (
          <Button size="sm" className="h-8 text-xs" onClick={() => { onOpenSession?.(item.session_id!); onClose() }}>
            <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Open conversation
          </Button>
        )}
        {item.job_id && (
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => { onOpenAutomations(); onClose() }}>
            <Clock3 className="mr-1.5 h-3.5 w-3.5" /> Open automations
          </Button>
        )}
        {!workspaceSession && !item.job_id && <p className="text-[11px] text-muted-foreground">This is a background-process record. Its output is shown above; it has no chat destination to open.</p>}
      </div>
    </div>
  )
}

function ActivityRow({
  item,
  onRead,
  onDetails,
}: {
  item: ActivityItem
  onRead: (item: ActivityItem) => void
  onDetails: (item: ActivityItem) => void
}) {
  const failed = item.status === "failed"
  const unread = !item.read
  return (
    <button
      type="button"
      onClick={() => {
        onRead(item)
        onDetails(item)
      }}
      className={cn(
        "w-full rounded-xl border p-3 text-left transition-colors hover:bg-muted/50",
        unread ? "border-primary/35 bg-primary/[0.04]" : "border-border/70 bg-card/40",
      )}
    >
      <div className="flex items-start gap-3">
        <span className={cn(
          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          failed ? "bg-destructive/12 text-destructive" : "bg-primary/10 text-accent-text",
        )}>
          {failed ? <X className="h-4 w-4" /> : <Zap className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-medium">{item.title}</span>
            {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
          </span>
          <span className="mt-1 line-clamp-2 block text-xs leading-5 text-muted-foreground">
            {item.summary || "No additional detail"}
          </span>
          <span className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="capitalize">{statusLabel(item.status)}</span>
            <span>·</span>
            <span>{formatWhen(item.created_at)}</span>
            {item.session_id && <ExternalLink className="h-3 w-3" />}
          </span>
        </span>
      </div>
    </button>
  )
}

function AutomationRow({
  job,
  busy,
  onAction,
}: {
  job: Automation
  busy: boolean
  onAction: (job: Automation, action: "pause" | "resume" | "run" | "delete") => void
}) {
  const paused = !job.enabled || job.state === "paused"
  const failed = job.last_status === "failed" || Boolean(job.last_error || job.last_delivery_error)
  return (
    <div className="rounded-xl border border-border/70 bg-card/40 p-3">
      <div className="flex items-start gap-3">
        <span className={cn(
          "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          failed ? "bg-destructive/12 text-destructive" : paused ? "bg-muted text-muted-foreground" : "bg-emerald-500/12 text-emerald-600",
        )}>
          {paused ? <Pause className="h-4 w-4" /> : <Clock3 className="h-4 w-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{job.name || "Unnamed automation"}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{automationSchedule(job)}</p>
            </div>
            <span className={cn(
              "rounded-full px-2 py-0.5 text-[10px] font-medium capitalize",
              failed ? "bg-destructive/10 text-destructive" : paused ? "bg-muted text-muted-foreground" : "bg-emerald-500/10 text-emerald-700",
            )}>
              {failed ? "needs attention" : paused ? "paused" : "running"}
            </span>
          </div>
          <p className="mt-2 line-clamp-2 text-xs leading-5 text-muted-foreground">{job.prompt}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <span>Next: {formatWhen(job.next_run_at) || "not scheduled"}</span>
            {job.last_run_at && <span>Last: {formatWhen(job.last_run_at)}</span>}
          </div>
          {job.last_error && <p className="mt-2 text-xs text-destructive">{job.last_error}</p>}
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={busy}
              onClick={() => onAction(job, paused ? "resume" : "pause")}
            >
              {paused ? <Play className="mr-1 h-3.5 w-3.5" /> : <Pause className="mr-1 h-3.5 w-3.5" />}
              {paused ? "Resume" : "Pause"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={busy || paused}
              onClick={() => onAction(job, "run")}
            >
              <RefreshCw className="mr-1 h-3.5 w-3.5" /> Run now
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => onAction(job, "delete")}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function ActivityPanel({
  open,
  onClose,
  onOpenSession,
  onUnreadChange,
}: ActivityPanelProps) {
  const [tab, setTab] = useState<ActivityTab>("attention")
  const [items, setItems] = useState<ActivityItem[]>([])
  const [automations, setAutomations] = useState<Automation[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(false)
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pushState, setPushState] = useState<"unknown" | "enabled" | "disabled">("unknown")
  const [selectedItem, setSelectedItem] = useState<ActivityItem | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState("")
  const [schedule, setSchedule] = useState("every 1h")
  const [prompt, setPrompt] = useState("")
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [activity, jobs] = await Promise.all([fetchActivity({ limit: 100 }), fetchAutomations(true)])
      setItems(activity.items)
      setUnread(activity.unread)
      onUnreadChange?.(activity.unread)
      setAutomations(jobs)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Activity could not be loaded")
    } finally {
      setLoading(false)
    }
  }, [onUnreadChange])

  useEffect(() => {
    if (!open) return
    void load()
  }, [open, load])

  useEffect(() => {
    if (!open) return
    const handler = () => void load()
    window.addEventListener("hermes:activity-event", handler)
    return () => window.removeEventListener("hermes:activity-event", handler)
  }, [open, load])

  const refreshPushState = useCallback(async () => {
    try {
      const status = await getWebPushStatus()
      setPushState(status.subscribed && status.permission === "granted" ? "enabled" : "disabled")
    } catch {
      setPushState("disabled")
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void refreshPushState()
  }, [open, refreshPushState])

  const attention = useMemo(
    () => items.filter((item) => item.status !== "running" && (!item.read || item.status === "failed")),
    [items],
  )
  const running = useMemo(() => items.filter((item) => item.status === "running"), [items])

  const readItem = useCallback(async (item: ActivityItem) => {
    if (item.read) return
    setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, read: true, read_at: Date.now() / 1000 } : candidate))
    setUnread((current) => {
      const next = Math.max(0, current - 1)
      onUnreadChange?.(next)
      return next
    })
    try {
      await markActivityRead(item.id)
    } catch {
      void load()
    }
  }, [load, onUnreadChange])

  const readAll = async () => {
    setItems((current) => current.map((item) => ({ ...item, read: true, read_at: Date.now() / 1000 })))
    setUnread(0)
    onUnreadChange?.(0)
    try {
      await markAllActivityRead()
    } catch {
      void load()
    }
  }

  const handleAutomationAction = async (job: Automation, action: "pause" | "resume" | "run" | "delete") => {
    if (action === "delete" && !window.confirm(`Delete ${job.name || "this automation"}?`)) return
    setActionBusy(`${job.id}:${action}`)
    setError(null)
    try {
      await automationAction(job.id, action)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Automation action failed")
    } finally {
      setActionBusy(null)
    }
  }

  const create = async () => {
    if (!prompt.trim() || !schedule.trim()) return
    setCreating(true)
    setError(null)
    try {
      await createAutomation({ name: name.trim() || undefined, prompt: prompt.trim(), schedule: schedule.trim(), deliver: "webui" })
      setName("")
      setPrompt("")
      setSchedule("every 1h")
      setShowCreate(false)
      setTab("automations")
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Automation could not be created")
    } finally {
      setCreating(false)
    }
  }

  const togglePush = async () => {
    setPushBusy(true)
    setError(null)
    try {
      if (pushState === "enabled") {
        await disableWebPushNotifications()
        setPushState("disabled")
      } else {
        await enableWebPushNotifications()
        setPushState("enabled")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Browser notifications could not be changed")
    } finally {
      setPushBusy(false)
    }
  }

  useEffect(() => {
    if (!open) setSelectedItem(null)
  }, [open])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Activity">
      <button type="button" aria-label="Close Activity" className="absolute inset-0 cursor-default" onClick={onClose} />
      <section className="relative flex h-full w-full max-w-2xl flex-col border-l border-border bg-background shadow-2xl">
        <header className="flex items-start justify-between border-b border-border px-5 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-accent-text" />
              <h2 className="text-base font-semibold">Activity</h2>
              {unread > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-accent-text-foreground">{unread}</span>}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">What Hermes is watching, running, and waiting to tell you.</p>
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose} aria-label="Close Activity">
            <X className="h-4 w-4" />
          </Button>
        </header>

        <div className="flex items-center gap-1 border-b border-border px-4 pt-2 sm:px-6">
          {(["attention", "running", "automations", "recent"] as ActivityTab[]).map((value) => {
            const labels: Record<ActivityTab, string> = { attention: "Needs attention", running: "Running", automations: "Automations", recent: "Recent" }
            const count = value === "attention" ? attention.length : value === "running" ? running.length : value === "automations" ? automations.length : items.length
            return (
              <button
                type="button"
                key={value}
                onClick={() => setTab(value)}
                className={cn("border-b-2 px-2 py-2 text-xs font-medium transition-colors", tab === value ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
              >
                {labels[value]} <span className="ml-1 text-[10px] text-muted-foreground">{count}</span>
              </button>
            )
          })}
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => void load()} disabled={loading} aria-label="Refresh Activity">
              <RotateCcw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            </Button>
            {unread > 0 && <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" onClick={() => void readAll()}><Check className="mr-1 h-3.5 w-3.5" /> Read all</Button>}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {error && <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</div>}
          {selectedItem && (
            <ActivityDetail
              item={selectedItem}
              onClose={() => setSelectedItem(null)}
              onOpenSession={(sessionId) => { onOpenSession?.(sessionId); onClose() }}
              onOpenAutomations={() => setTab("automations")}
            />
          )}

          {tab === "automations" && (
            <div className="mb-4 rounded-xl border border-primary/20 bg-primary/[0.035] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Browser notifications</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">Receive completed background work when this tab is closed.</p>
                </div>
                <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" disabled={pushBusy} onClick={() => void togglePush()}>
                  {pushBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : pushState === "enabled" ? <BellOff className="mr-1.5 h-3.5 w-3.5" /> : <Bell className="mr-1.5 h-3.5 w-3.5" />}
                  {pushState === "enabled" ? "Disable" : "Enable"}
                </Button>
              </div>
            </div>
          )}

          {tab === "automations" && (
            <>
              <div className="mb-4 flex items-center justify-between gap-3">
                <div><h3 className="text-sm font-semibold">Standing work</h3><p className="mt-1 text-xs text-muted-foreground">Schedules that continue after this conversation ends.</p></div>
                <Button size="sm" className="h-8 text-xs" onClick={() => setShowCreate((value) => !value)}><Plus className="mr-1.5 h-3.5 w-3.5" /> New automation</Button>
              </div>
              {showCreate && (
                <div className="mb-4 space-y-3 rounded-xl border border-border bg-card p-4">
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name, e.g. Weekly fruit report" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring" />
                  <input value={schedule} onChange={(event) => setSchedule(event.target.value)} placeholder="Schedule, e.g. every 2h or 0 9 * * 1" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring" />
                  <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="What should Hermes do?" rows={4} className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring" />
                  <div className="flex justify-end gap-2"><Button variant="ghost" size="sm" onClick={() => setShowCreate(false)}>Cancel</Button><Button size="sm" disabled={creating || !prompt.trim() || !schedule.trim()} onClick={() => void create()}>{creating && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Create</Button></div>
                </div>
              )}
              {automations.length === 0 && !loading && <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">No automations yet. Create a standing task and it will appear here with its next run and last result.</div>}
              <div className="space-y-3">{automations.map((job) => <AutomationRow key={job.id} job={job} busy={actionBusy?.startsWith(`${job.id}:`) ?? false} onAction={(item, action) => void handleAutomationAction(item, action)} />)}</div>
            </>
          )}

          {tab !== "automations" && (
            <>
              <div className="mb-4 flex items-center justify-between"><div><h3 className="text-sm font-semibold">{tab === "attention" ? "Unresolved work" : tab === "running" ? "Live work" : "Activity history"}</h3><p className="mt-1 text-xs text-muted-foreground">{tab === "attention" ? "Failures, completed work, and responses waiting for your attention." : tab === "running" ? "Responses and delegated work currently running in the background." : "A durable record, including work completed while you were away."}</p></div></div>
              {(tab === "attention" ? attention : tab === "running" ? running : items).length === 0 && !loading && <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{tab === "running" ? "Nothing is running right now." : "Nothing needs your attention."}</div>}
              <div className="space-y-2">{(tab === "attention" ? attention : tab === "running" ? running : items).filter((item) => item.id !== selectedItem?.id).map((item) => <ActivityRow key={item.id} item={item} onRead={(candidate) => void readItem(candidate)} onDetails={setSelectedItem} />)}</div>
            </>
          )}

          {loading && <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading Activity</div>}
        </div>
      </section>
    </div>
  )
}
