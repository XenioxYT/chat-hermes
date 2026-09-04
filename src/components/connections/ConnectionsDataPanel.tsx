import { useCallback, useEffect, useMemo, useState } from "react"
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Code2,
  Download,
  ExternalLink,
  FileText,
  Folder,
  HardDrive,
  ListMusic,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  fetchConnections,
  fetchConnectionEmails,
  fetchConnectionEmail,
  fetchConnectionDrive,
  fetchConnectionTasks,
  fetchConnectionData,
  downloadConnectionDriveFile,
  decodeGmailHtml,
  decodeMsBody,
  type UserConnection,
  type ConnEmail,
  type ConnDriveFile,
  type ConnTask,
  type ConnDataItem,
} from "@/api/client"
import CalendarGrid from "./CalendarGrid"

type Tab = "emails" | "calendar" | "drive" | "tasks" | "code" | "notes" | "media"

/** Provider favicon URLs (matches ConnectionsTab's map) */
const PROVIDER_FAVICONS: Record<string, string> = {
  google: "https://www.google.com/favicon.ico",
  microsoft: "https://www.google.com/s2/favicons?domain=microsoft.com&sz=64",
}

/** Service types that expose data endpoints. Everything else (whatsapp,
 *  games, stats, discord, spotify…) has no access token and 400s. */
const DATA_SERVICE_TYPES = new Set([
  "gmail", "outlook", "email",
  "calendar",
  "drive", "onedrive",
  "tasks", "todo",
  "code", "notes", "media",
])

function serviceTabOf(c: UserConnection): Tab | null {
  const t = c.service_type || c.service_id
  if (["gmail", "outlook", "email"].includes(t)) return "emails"
  if (t === "calendar") return "calendar"
  if (["drive", "onedrive"].includes(t)) return "drive"
  if (["tasks", "todo"].includes(t)) return "tasks"
  if (t === "code") return "code"
  if (t === "notes") return "notes"
  if (t === "media") return "media"
  return null
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function relativeTime(iso?: string): string {
  if (!iso) return ""
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return iso
  const diff = Date.now() - t
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return "now"
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  return new Date(iso).toLocaleDateString()
}

function formatTime(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
}

/** Map a Drive mime type to a display label + colour (document/blue,
 *  sheets/green, slides/yellow, pdf/red, images/purple, folders/amber). */
function driveTypeInfo(mime: string, isFolder: boolean): { label: string; cls: string; dot: string } {
  if (isFolder) {
    return { label: "Folder", cls: "text-amber-500/90", dot: "bg-amber-500" }
  }
  const m = mime.toLowerCase()
  if (m.includes("pdf")) return { label: "PDF", cls: "text-red-500", dot: "bg-red-500" }
  if (m.includes("spreadsheet") || m.includes("excel") || m.includes("sheet") || m.includes("csv"))
    return { label: "Sheet", cls: "text-emerald-500", dot: "bg-emerald-500" }
  if (m.includes("presentation") || m.includes("powerpoint") || m.includes("slides"))
    return { label: "Slides", cls: "text-yellow-500", dot: "bg-yellow-500" }
  if (m.includes("document") || m.includes("word") || m.includes("officedocument") || m.includes("text/"))
    return { label: "Doc", cls: "text-sky-500", dot: "bg-sky-500" }
  if (m.includes("image")) return { label: "Image", cls: "text-purple-500", dot: "bg-purple-500" }
  if (m.includes("audio")) return { label: "Audio", cls: "text-pink-500", dot: "bg-pink-500" }
  if (m.includes("video")) return { label: "Video", cls: "text-orange-500", dot: "bg-orange-500" }
  if (m.includes("zip") || m.includes("archive")) return { label: "Archive", cls: "text-stone-500", dot: "bg-stone-500" }
  return { label: "File", cls: "text-muted-foreground/70", dot: "bg-muted-foreground/50" }
}

interface AccountGroup {
  key: string
  provider_id: string
  account_email: string
  connections: UserConnection[]
}

export default function ConnectionsDataPanel({ onClose }: { onClose: () => void }) {
  const [groups, setGroups] = useState<AccountGroup[]>([])
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>("emails")

  // Emails
  const [emails, setEmails] = useState<ConnEmail[]>([])
  const [selectedEmail, setSelectedEmail] = useState<ConnEmail | null>(null)
  const [emailBodyHtml, setEmailBodyHtml] = useState("")
  const [emailBodyText, setEmailBodyText] = useState("")
  const [emailLoading, setEmailLoading] = useState(false)
  const [emailQuery, setEmailQuery] = useState("")
  const [emailNextPageToken, setEmailNextPageToken] = useState("")
  const [emailLoadingMore, setEmailLoadingMore] = useState(false)

  // Calendar (CalendarGrid fetches its own events by range)

  // Drive
  const [drive, setDrive] = useState<ConnDriveFile[]>([])
  const [drivePath, setDrivePath] = useState<{ id: string; name: string }[]>([])
  const [downloading, setDownloading] = useState<string | null>(null)
  const [driveNextPageToken, setDriveNextPageToken] = useState("")
  const [driveLoadingMore, setDriveLoadingMore] = useState(false)

  // Drive items sorted newest-first (folders stay grouped with files by date).
  const sortedDrive = useMemo(() => {
    return [...drive].sort((a, b) => {
      const at = a.modified ? new Date(a.modified).getTime() : 0
      const bt = b.modified ? new Date(b.modified).getTime() : 0
      return bt - at
    })
  }, [drive])

  // Tasks
  const [tasks, setTasks] = useState<ConnTask[]>([])

  // Provider-native data (GitHub, OneNote/Notion, Spotify)
  const [nativeItems, setNativeItems] = useState<ConnDataItem[]>([])
  const [nativeNextPageToken, setNativeNextPageToken] = useState("")
  const [nativeLoading, setNativeLoading] = useState(false)
  const [nativeQuery, setNativeQuery] = useState("")
  const [nativeView, setNativeView] = useState("")

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 3500)
  }, [])

  useEffect(() => {
    fetchConnections()
      .then((cs) => {
        const connected = cs.filter((c) => c.status === "connected" && DATA_SERVICE_TYPES.has(c.service_type || c.service_id))
        const byAccount = new Map<string, AccountGroup>()
        for (const c of connected) {
          const key = `${c.provider_id}|${c.account_email || c.service_name}`
          const g = byAccount.get(key)
          if (g) g.connections.push(c)
          else byAccount.set(key, { key, provider_id: c.provider_id, account_email: c.account_email || c.service_name, connections: [c] })
        }
        const gs = [...byAccount.values()]
        setGroups(gs)
        if (gs.length) setActiveKey(gs[0].key)
        else setError("No connected data services. Connect Google or Microsoft in Settings → Connections.")
      })
      .catch(() => setError("Couldn't load connections. Check the connection and try again."))
  }, [])

  const activeGroup = useMemo(() => groups.find((g) => g.key === activeKey) || null, [groups, activeKey])

  const connForTab = useCallback(
    (g: AccountGroup | null, t: Tab): UserConnection | null =>
      g?.connections.find((c) => serviceTabOf(c) === t) || null,
    [],
  )

  const loadData = useCallback(
    async (group: AccountGroup) => {
      setLoading(true)
      setError(null)
      setSelectedEmail(null)
      setEmailBodyHtml("")
      setEmailBodyText("")
      setEmailQuery("")
      setEmailNextPageToken("")
      setDrivePath([])
      const fetchers: Promise<unknown>[] = []
      const emailConn = connForTab(group, "emails")
      const calConn = connForTab(group, "calendar")
      const driveConn = connForTab(group, "drive")
      const tasksConn = connForTab(group, "tasks")
      if (emailConn) fetchers.push(fetchConnectionEmails(emailConn.id).then((d) => { setEmails(d.items || []); setEmailNextPageToken(d.next_page_token || "") }).catch((e: unknown) => { setEmails([]); console.error(e) }))
      if (driveConn) fetchers.push(fetchConnectionDrive(driveConn.id).then((d) => { setDrive(d.items || []); setDriveNextPageToken(d.next_page_token || "") }).catch((e: unknown) => { setDrive([]); console.error(e) }))
      if (tasksConn) fetchers.push(fetchConnectionTasks(tasksConn.id).then((d) => setTasks(d)).catch((e: unknown) => { setTasks([]); console.error(e) }))
      try {
        await Promise.all(fetchers)
      } catch {
        // individual catches above already handle failures
      } finally {
        setLoading(false)
      }
    },
    [connForTab],
  )

  /** Run a search (or first page) of emails for the active account. */
  const searchEmails = useCallback(
    async (q: string, append: boolean) => {
      const conn = activeGroup && connForTab(activeGroup, "emails")
      if (!conn) return
      if (append) setEmailLoadingMore(true)
      else setLoading(true)
      setError(null)
      try {
        const d = await fetchConnectionEmails(conn.id, q.trim(), append ? emailNextPageToken : "")
        if (append) setEmails((prev) => [...prev, ...(d.items || [])])
        else setEmails(d.items || [])
        setEmailNextPageToken(d.next_page_token || "")
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Couldn't load emails. Check the connection and try again.")
      } finally {
        setEmailLoadingMore(false)
        setLoading(false)
      }
    },
    [activeGroup, connForTab, emailNextPageToken],
  )

  useEffect(() => {
    if (activeGroup) loadData(activeGroup)
  }, [activeGroup, loadData])

  const nativeConnection = useMemo(
    () => (["code", "notes", "media"] as Tab[]).includes(tab)
      ? (activeGroup && connForTab(activeGroup, tab))
      : null,
    [activeGroup, connForTab, tab],
  )

  const loadNativeData = useCallback(
    async (append = false, requestedView?: string) => {
      if (!nativeConnection) return
      setNativeLoading(true)
      setError(null)
      try {
        const result = await fetchConnectionData(
          nativeConnection.id,
          requestedView ?? (tab === "media" ? (nativeView || "playlists") : ""),
          nativeQuery.trim(),
          append ? nativeNextPageToken : "",
        )
        if (result.view && result.view !== nativeView) setNativeView(result.view ?? "")
        setNativeItems((previous) => append ? [...previous, ...(result.items || [])] : (result.items || []))
        setNativeNextPageToken(result.next_page_token || "")
      } catch (err: unknown) {
        setNativeItems([])
        setNativeNextPageToken("")
        setError(err instanceof Error ? err.message : "Couldn't load this connection. Check the connection and try again.")
      } finally {
        setNativeLoading(false)
      }
    },
    [nativeConnection, nativeNextPageToken, nativeQuery, nativeView, tab],
  )

  useEffect(() => {
    if (!nativeConnection) return
    setNativeItems([])
    setNativeNextPageToken("")
    setNativeQuery("")
    setNativeView(tab === "media" ? "playlists" : "")
  }, [nativeConnection?.id, tab])

  // Initial load per connection/tab. Subsequent loads are driven by search,
  // pagination and view buttons (which call loadNativeData directly), so the
  // effect deliberately does not depend on query/page/view state.
  useEffect(() => {
    if (nativeConnection) void loadNativeData(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nativeConnection?.id, tab])

  const refresh = useCallback(() => {
    if (activeGroup) loadData(activeGroup)
  }, [activeGroup, loadData])

  const openEmail = useCallback(
    async (email: ConnEmail) => {
      const conn = activeGroup && connForTab(activeGroup, "emails")
      if (!conn) return
      setSelectedEmail(email)
      setEmailBodyHtml("")
      setEmailBodyText("")
      setEmailLoading(true)
      try {
        const full = await fetchConnectionEmail(conn.id, email.id)
        if (conn.provider_id === "google") {
          setEmailBodyHtml(decodeGmailHtml(full))
        } else {
          const { html, text } = decodeMsBody(full)
          setEmailBodyHtml(html)
          setEmailBodyText(text)
        }
      } catch {
        setEmailBodyText("— failed to load full email —")
      } finally {
        setEmailLoading(false)
      }
    },
    [activeGroup, connForTab],
  )

  /** Navigate into a drive folder (or back out via the path stack). */
  const navigateDrive = useCallback(
    async (folderId: string, folderName: string) => {
      const conn = activeGroup && connForTab(activeGroup, "drive")
      if (!conn) return
      setLoading(true)
      setError(null)
      try {
        const d = await fetchConnectionDrive(conn.id, folderId)
        setDrive(d.items || [])
        setDriveNextPageToken(d.next_page_token || "")
        setDrivePath((p) => [...p, { id: folderId, name: folderName }])
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Couldn't open that folder. It may have moved or been deleted.")
      } finally {
        setLoading(false)
      }
    },
    [activeGroup, connForTab],
  )

  const goDriveUp = useCallback(async () => {
    const conn = activeGroup && connForTab(activeGroup, "drive")
    if (!conn || drivePath.length === 0) return
    const parent = drivePath[drivePath.length - 2]
    setLoading(true)
    setError(null)
    try {
      const d = await fetchConnectionDrive(conn.id, parent?.id)
      setDrive(d.items || [])
      setDriveNextPageToken(d.next_page_token || "")
      setDrivePath((p) => p.slice(0, -1))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn't move up a folder. Try again in a moment.")
    } finally {
      setLoading(false)
    }
  }, [activeGroup, connForTab, drivePath])

  /** Load the next page of drive items for the current folder. */
  const loadMoreDrive = useCallback(async () => {
    const conn = activeGroup && connForTab(activeGroup, "drive")
    if (!conn) return
    setDriveLoadingMore(true)
    try {
      const d = await fetchConnectionDrive(conn.id, drivePath.length > 0 ? drivePath[drivePath.length - 1].id : undefined, driveNextPageToken)
      setDrive((prev) => [...prev, ...(d.items || [])])
      setDriveNextPageToken(d.next_page_token || "")
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn't load more. Check the connection and try again.")
    } finally {
      setDriveLoadingMore(false)
    }
  }, [activeGroup, connForTab, drivePath, driveNextPageToken])

  const handleDownload = useCallback(
    async (file: ConnDriveFile) => {
      const conn = activeGroup && connForTab(activeGroup, "drive")
      if (!conn) return
      setDownloading(file.id)
      try {
        const blob = await downloadConnectionDriveFile(conn.id, file.id)
        const url = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.href = url
        a.download = file.name || "download"
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10000)
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Download failed")
      } finally {
        setDownloading(null)
      }
    },
    [activeGroup, connForTab, showToast],
  )

  const openInViewer = useCallback((file: ConnDriveFile) => {
    if (file.web_view_link) window.open(file.web_view_link, "_blank", "noopener")
    else if (file.download_url) window.open(file.download_url, "_blank", "noopener")
  }, [])

  const availableTabs = useMemo(() => {
    if (!activeGroup) return []
    const tabs: Tab[] = []
    if (connForTab(activeGroup, "emails")) tabs.push("emails")
    if (connForTab(activeGroup, "calendar")) tabs.push("calendar")
    if (connForTab(activeGroup, "drive")) tabs.push("drive")
    if (connForTab(activeGroup, "tasks")) tabs.push("tasks")
    if (connForTab(activeGroup, "code")) tabs.push("code")
    if (connForTab(activeGroup, "notes")) tabs.push("notes")
    if (connForTab(activeGroup, "media")) tabs.push("media")
    return tabs
  }, [activeGroup, connForTab])

  // Keep the active tab valid when switching accounts
  useEffect(() => {
    if (availableTabs.length && !availableTabs.includes(tab)) {
      setTab(availableTabs[0])
    }
  }, [availableTabs, tab])

  return (
    <div className="relative flex h-full flex-col border-l border-border/70 bg-background">
      {/* Toast */}
      {toast && (
        <div className="absolute right-3 top-3 z-20 rounded-lg border border-border/70 bg-popover px-3 py-2 text-xs shadow-lg">
          {toast}
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <HardDrive className="size-4 shrink-0 text-primary" />
          <span className="truncate text-sm font-medium text-foreground">Connections</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={refresh} title="Refresh">
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onClose} title="Close panel">
            <X className="size-4" />
          </Button>
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {/* Account list */}
        <div className="flex w-44 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border/70 p-2">
          {groups.map((g) => (
            <button
              key={g.key}
              onClick={() => setActiveKey(g.key)}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                g.key === activeKey ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent/40",
              )}
              title={g.account_email}
            >
              <img
                src={PROVIDER_FAVICONS[g.provider_id] || ""}
                alt=""
                className="size-4 shrink-0 rounded-sm"
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none" }}
              />
              <span className="truncate">{g.account_email}</span>
            </button>
          ))}
          {groups.length === 0 && !error && (
            <p className="px-2 py-3 text-[10px] leading-relaxed text-muted-foreground/60">
              No connected data services.
            </p>
          )}
        </div>

        {/* Data area */}
        <div className="flex min-w-0 flex-1 flex-col">
          {activeGroup && (
            <div className="flex items-center gap-1.5 border-b border-border/50 px-4 py-1.5">
              <img
                src={PROVIDER_FAVICONS[activeGroup.provider_id] || ""}
                alt=""
                className="size-3.5 shrink-0 rounded-sm"
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none" }}
              />
              <span className="truncate text-[10px] text-muted-foreground/70">{activeGroup.account_email}</span>
            </div>
          )}

          {error ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
              <p className="text-xs text-muted-foreground/70">{error}</p>
              <Button variant="outline" size="xs" onClick={refresh}>
                Retry
              </Button>
            </div>
          ) : (
            <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-border/50 px-2 pt-1">
                <TabsList className="h-8 w-full justify-start">
                  {availableTabs.includes("emails") && (
                    <TabsTrigger value="emails" className="h-6 px-2 text-[10px]">Emails</TabsTrigger>
                  )}
                  {availableTabs.includes("calendar") && (
                    <TabsTrigger value="calendar" className="h-6 px-2 text-[10px]">Calendar</TabsTrigger>
                  )}
                  {availableTabs.includes("drive") && (
                    <TabsTrigger value="drive" className="h-6 px-2 text-[10px]">Drive</TabsTrigger>
                  )}
                  {availableTabs.includes("tasks") && (
                    <TabsTrigger value="tasks" className="h-6 px-2 text-[10px]">Tasks</TabsTrigger>
                  )}
                  {availableTabs.includes("code") && (
                    <TabsTrigger value="code" className="h-6 px-2 text-[10px]">Code</TabsTrigger>
                  )}
                  {availableTabs.includes("notes") && (
                    <TabsTrigger value="notes" className="h-6 px-2 text-[10px]">Notes</TabsTrigger>
                  )}
                  {availableTabs.includes("media") && (
                    <TabsTrigger value="media" className="h-6 px-2 text-[10px]">Media</TabsTrigger>
                  )}
                </TabsList>
              </div>

              <TabsContent value="emails" className="flex min-h-0 flex-1 flex-col p-2">
                {loading ? (
                  <div className="flex flex-1 items-center justify-center gap-2 py-12 text-xs text-muted-foreground/70">
                    <Loader2 className="size-4 animate-spin" /> Loading emails…
                  </div>
                ) : selectedEmail ? (
                  <div className="flex min-h-0 flex-1 flex-col space-y-2">
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon-xs" onClick={() => setSelectedEmail(null)} title="Back">
                        <ArrowLeft className="size-3.5" />
                      </Button>
                    </div>
                    <div>
                      <p className="text-sm font-medium">{selectedEmail.subject}</p>
                      <p className="text-[10px] text-muted-foreground/70">{selectedEmail.from} · {formatTime(selectedEmail.date)}</p>
                    </div>
                    <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-border/40 bg-white">
                      {emailLoading ? (
                        <div className="flex items-center justify-center gap-2 p-8 text-xs text-muted-foreground/70">
                          <Loader2 className="size-4 animate-spin" /> Loading email…
                        </div>
                      ) : emailBodyHtml ? (
                        <iframe
                          title="Email body"
                          sandbox="allow-same-origin"
                          srcDoc={`<!doctype html><html><head><style>
                            body { font-family: system-ui, sans-serif; font-size: 13px; line-height: 1.5; color: #111; padding: 12px; margin: 0; }
                            img { max-width: 100%; height: auto; }
                            a { color: #1a56db; }
                            pre, code { white-space: pre-wrap; word-break: break-word; }
                            blockquote { border-left: 3px solid #ccc; margin: 8px 0; padding-left: 10px; color: #555; }
                            table { border-collapse: collapse; max-width: 100%; }
                            table[border="1"] td, table[border="1"] th { border: 1px solid #ddd; padding: 4px 8px; }
                          </style></head><body>${emailBodyHtml}</body></html>`}
                          className="h-full w-full border-0"
                        />
                      ) : (
                        <p className="whitespace-pre-wrap p-3 text-xs leading-relaxed text-foreground/90">{emailBodyText}</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="mb-1.5 flex items-center gap-1.5 border-b border-border/40 pb-1.5">
                      <Search className="size-3.5 shrink-0 text-muted-foreground" />
                      <input
                        type="text"
                        value={emailQuery}
                        onChange={(e) => setEmailQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            setEmails([])
                            void searchEmails(emailQuery, false)
                          }
                        }}
                        placeholder="Search emails… (Enter)"
                        className="flex-1 rounded-sm bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      {emailQuery && (
                        <button
                          type="button"
                          onClick={() => { setEmailQuery(""); void searchEmails("", false) }}
                          className="shrink-0 text-muted-foreground/60 hover:text-foreground"
                          title="Clear search"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </div>
                    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
                      {emails.length === 0 ? (
                        <p className="px-2 py-6 text-center text-xs text-muted-foreground/50">
                          {emailQuery ? "No emails match." : "No emails."}
                        </p>
                      ) : (
                        emails.map((em) => (
                          <button
                            key={em.id}
                            onClick={() => openEmail(em)}
                            className="flex w-full flex-col gap-0.5 rounded-lg border border-border/40 bg-card/30 px-3 py-2 text-left transition-colors hover:bg-accent/30"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-medium text-foreground">{em.subject}</span>
                              <span className="shrink-0 text-[9px] text-muted-foreground/60">{relativeTime(em.date)}</span>
                            </div>
                            <span className="truncate text-[10px] text-muted-foreground/80">{em.from}</span>
                            {(em.preview || em.snippet) && (
                              <span className="line-clamp-1 text-[10px] text-muted-foreground/60">{em.preview || em.snippet}</span>
                            )}
                          </button>
                        ))
                      )}
                      {emailNextPageToken && emails.length > 0 && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => void searchEmails(emailQuery, true)}
                          disabled={emailLoadingMore}
                          className="h-7 w-full text-[10px]"
                        >
                          {emailLoadingMore ? <Loader2 className="size-3 animate-spin" /> : null}
                          {emailLoadingMore ? "Loading…" : "Load more emails"}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="calendar" className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {(() => {
                  const calConn = connForTab(activeGroup, "calendar")
                  return calConn ? (
                    <CalendarGrid key={calConn.id} connectionId={calConn.id} />
                  ) : (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground/50">No calendar connected.</p>
                  )
                })()}
              </TabsContent>

              <TabsContent value="drive" className="min-h-0 flex-1 overflow-y-auto p-2">
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground/70">
                    <Loader2 className="size-4 animate-spin" /> Loading drive…
                  </div>
                ) : (
                  <div className="space-y-2">
                    {/* Breadcrumb / navigation */}
                    {drivePath.length > 0 && (
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="icon-xs" onClick={goDriveUp} title="Up one level">
                          <ArrowLeft className="size-3.5" />
                        </Button>
                        <span className="truncate text-[10px] text-muted-foreground/80">
                          {drivePath.map((p, i) => (
                            <span key={p.id}>
                              {i > 0 && <ChevronRight className="inline size-2.5 text-muted-foreground/40" />}
                              {p.name}
                            </span>
                          ))}
                        </span>
                      </div>
                    )}
                    {sortedDrive.length === 0 ? (
                      <p className="px-2 py-6 text-center text-xs text-muted-foreground/50">This folder is empty.</p>
                    ) : (
                      sortedDrive.map((f) => {
                        const t = driveTypeInfo(f.type || "", f.is_folder)
                        return (
                          <div key={f.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/40 bg-card/30 px-3 py-2">
                            <div className="flex min-w-0 items-center gap-2">
                              {f.is_folder ? (
                                <button
                                  onClick={() => navigateDrive(f.id, f.name)}
                                  className="flex min-w-0 items-center gap-2 text-left"
                                  title={`Open ${f.name}`}
                                >
                                  <Folder className={`size-3.5 shrink-0 ${t.cls}`} />
                                  <span className="truncate text-xs hover:underline">{f.name}</span>
                                </button>
                              ) : (
                                <span className="flex min-w-0 items-center gap-2">
                                  <FileText className={`size-3.5 shrink-0 ${t.cls}`} />
                                  <span className="truncate text-xs">{f.name}</span>
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className={`hidden items-center gap-1 text-[9px] sm:flex ${t.cls}`}>
                                <span className={`size-1.5 rounded-full ${t.dot}`} />
                                {t.label}
                              </span>
                              <span className="text-[9px] text-muted-foreground/60">
                                {formatSize(f.size)}{f.size ? " · " : ""}{relativeTime(f.modified)}
                              </span>
                              {!f.is_folder && f.web_view_link && (
                                <Button variant="ghost" size="icon-xs" onClick={() => openInViewer(f)} title="Open in viewer">
                                  <ExternalLink className="size-3" />
                                </Button>
                              )}
                              {!f.is_folder && (
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  onClick={() => handleDownload(f)}
                                  disabled={downloading === f.id}
                                  title="Download"
                                >
                                  {downloading === f.id ? <Loader2 className="size-3 animate-spin" /> : <Download className="size-3" />}
                                </Button>
                              )}
                            </div>
                          </div>
                        )
                      })
                    )}
                    {driveNextPageToken && sortedDrive.length > 0 && (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => void loadMoreDrive()}
                        disabled={driveLoadingMore}
                        className="h-7 w-full text-[10px]"
                      >
                        {driveLoadingMore ? <Loader2 className="size-3 animate-spin" /> : null}
                        {driveLoadingMore ? "Loading…" : "Load more files"}
                      </Button>
                    )}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="tasks" className="min-h-0 flex-1 overflow-y-auto p-2">
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground/70">
                    <Loader2 className="size-4 animate-spin" /> Loading tasks…
                  </div>
                ) : (
                  <div className="space-y-2">
                    {tasks.length === 0 ? (
                      <p className="px-2 py-6 text-center text-xs text-muted-foreground/50">No tasks.</p>
                    ) : (
                      tasks.map((t) => (
                        <div key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/40 bg-card/30 px-3 py-2">
                          <span className="truncate text-xs">{t.title || t.name}</span>
                          {t.due && <span className="shrink-0 text-[9px] text-muted-foreground/60">{relativeTime(t.due)}</span>}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </TabsContent>

              {(["code", "notes", "media"] as Tab[]).map((nativeTab) => (
                <TabsContent key={nativeTab} value={nativeTab} className="min-h-0 flex-1 overflow-y-auto p-2">
                  <div className="mb-2 flex items-center gap-1.5 border-b border-border/40 pb-1.5">
                    {nativeTab === "code" ? <Code2 className="size-3.5 text-muted-foreground" /> : nativeTab === "notes" ? <BookOpen className="size-3.5 text-muted-foreground" /> : <ListMusic className="size-3.5 text-muted-foreground" />}
                    {nativeTab === "media" ? (
                      <select
                        value={nativeView || "playlists"}
                        onChange={(event) => setNativeView(event.target.value)}
                        className="rounded bg-transparent text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="playlists">Playlists</option>
                        <option value="now-playing">Now playing</option>
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={nativeQuery}
                        onChange={(event) => setNativeQuery(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void loadNativeData(false)
                        }}
                        placeholder={nativeTab === "code" ? "Search code… (Enter)" : "Search notes… (Enter)"}
                        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/50"
                      />
                    )}
                    {nativeTab === "media" && <span className="flex-1" />}
                    <Button variant="ghost" size="icon-xs" onClick={() => void loadNativeData(false)} title="Refresh">
                      <RefreshCw className={cn("size-3", nativeLoading && "animate-spin")} />
                    </Button>
                  </div>
                  {nativeLoading && nativeItems.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground/70">
                      <Loader2 className="size-4 animate-spin" /> Loading connected data…
                    </div>
                  ) : nativeItems.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground/50">
                      {nativeTab === "media" && nativeView === "now-playing" ? "Nothing is playing." : "No items found."}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {nativeItems.map((item) => (
                        <div key={item.id} className="flex gap-2 rounded-lg border border-border/40 bg-card/30 px-3 py-2">
                          {item.image_url && <img src={item.image_url} alt="" className="size-9 shrink-0 rounded object-cover" />}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="truncate text-xs font-medium text-foreground">{item.title}</span>
                              {item.updated_at && <span className="shrink-0 text-[9px] text-muted-foreground/60">{relativeTime(item.updated_at)}</span>}
                            </div>
                            {item.subtitle && <p className="truncate text-[10px] text-muted-foreground/70">{item.subtitle}</p>}
                            {item.description && <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-muted-foreground/60">{item.description}</p>}
                            {item.state && <span className="mt-1 inline-flex rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] text-primary">{item.state}</span>}
                          </div>
                          {item.url && (
                            <Button variant="ghost" size="icon-xs" onClick={() => window.open(item.url, "_blank", "noopener")} title="Open in provider">
                              <ExternalLink className="size-3" />
                            </Button>
                          )}
                        </div>
                      ))}
                      {nativeNextPageToken && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => void loadNativeData(true)}
                          disabled={nativeLoading}
                          className="h-7 w-full text-[10px]"
                        >
                          {nativeLoading ? <Loader2 className="size-3 animate-spin" /> : null}
                          {nativeLoading ? "Loading…" : "Load more"}
                        </Button>
                      )}
                    </div>
                  )}
                </TabsContent>
              ))}
            </Tabs>
          )}
        </div>
      </div>
    </div>
  )
}
