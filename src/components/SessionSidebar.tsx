import { useState, useEffect, useRef, useCallback } from "react"
import type { ReactNode } from "react"
import {
  MessageSquare,
  Plus,
  Trash2,
  Search,
  Pin,
  Archive,
  MoreHorizontal,
  Edit2,
  Clock,
  Loader2,
  FileSearch,
  Bot,
  User,
} from "lucide-react"
import { motion, AnimatePresence } from "framer-motion"
import type { Session } from "../api/client"
import { globalSearch, type SearchResult } from "../api/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import { useMenuKeyboard } from "@/lib/menuKeys"

interface DateGroup {
  label: string
  sessions: Session[]
}

function groupSessionsByDate(sessions: Session[]): DateGroup[] {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfYesterday = new Date(startOfToday.getTime() - 86_400_000)
  const dow = startOfToday.getDay()
  const startOfThisWeek = new Date(startOfToday.getTime() - dow * 86_400_000)
  const startOfLastWeek = new Date(startOfThisWeek.getTime() - 7 * 86_400_000)

  const buckets: Map<string, Session[]> = new Map([
    ["Today", []],
    ["Yesterday", []],
    ["This Week", []],
    ["Last Week", []],
    ["Earlier", []],
  ])

  for (const s of sessions) {
    const d = new Date(s.updated_at * 1000)
    if (d >= startOfToday) buckets.get("Today")!.push(s)
    else if (d >= startOfYesterday) buckets.get("Yesterday")!.push(s)
    else if (d >= startOfThisWeek) buckets.get("This Week")!.push(s)
    else if (d >= startOfLastWeek) buckets.get("Last Week")!.push(s)
    else buckets.get("Earlier")!.push(s)
  }

  const result: DateGroup[] = []
  for (const [label, items] of buckets) {
    if (items.length > 0) result.push({ label, sessions: items })
  }
  return result
}

function ftsRelativeTime(ts?: number): string {
  if (!ts) return ""
  const diff = Date.now() - ts * 1000
  if (diff < 60000) return "now"
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h`
  return new Date(ts * 1000).toLocaleDateString()
}

/** Strip the FTS5 snippet markers and split out the bolded match span. */
function renderSnippet(snip: string): { text: string; bold: string } {
  const parts = snip.split("[")
  if (parts.length < 2) return { text: snip, bold: "" }
  const before = parts[0]
  const rest = parts.slice(1).join("[")
  const m = /^([^\]]+)\]/.exec(rest)
  if (!m) return { text: snip, bold: "" }
  return { text: before, bold: m[1] }
}

function groupFtsBySession(results: SearchResult[]): Map<string, SearchResult[]> {
  const groups = new Map<string, SearchResult[]>()
  for (const r of results) {
    const list = groups.get(r.session_id) || []
    list.push(r)
    groups.set(r.session_id, list)
  }
  return groups
}

interface FtsResultsProps {
  query: string
  results: SearchResult[]
  loading: boolean
  error: string | null
  staged: boolean
  searched: boolean
  onJump?: (sessionId: string, messageId: string) => void
}

function FtsResults({ query, results, loading, error, staged, searched, onJump }: FtsResultsProps) {
  if (staged) {
    return (
      <div className="mx-2 rounded-[6px] border border-dashed border-sidebar-border/60 p-4 text-center">
        <p className="text-xs text-muted-foreground/60">
          Full-text search is being enabled — it activates after the next gateway restart. Ask Hermes in chat to search
          in the meantime.
        </p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="mx-2 rounded-[6px] border border-dashed border-sidebar-border/60 p-4 text-center">
        <p className="text-xs text-muted-foreground/60">Search failed: {error}</p>
      </div>
    )
  }
  if (loading || !searched) {
    return (
      <div className="flex items-center justify-center gap-2 p-6 text-xs text-muted-foreground/60">
        <Loader2 className="size-3.5 animate-spin" /> Searching…
      </div>
    )
  }
  if (results.length === 0) {
    return (
      <div className="mx-2 rounded-[6px] border border-dashed border-sidebar-border/60 p-4 text-center">
        <FileSearch className="mx-auto mb-2 size-5 text-muted-foreground/40" />
        <p className="text-xs text-muted-foreground/60">No results for “{query}”.</p>
      </div>
    )
  }

  const groups = groupFtsBySession(results)
  return (
    <div className="space-y-2">
      {[...groups.entries()].map(([sessionId, msgs]) => (
        <div key={sessionId} className="overflow-hidden rounded-[6px] border border-sidebar-border/60">
          <div className="border-b border-sidebar-border/50 bg-sidebar-accent/60 px-2 py-1 text-[10px] font-semibold text-sidebar-foreground/90">
            {msgs[0].title || sessionId.slice(0, 12)}
          </div>
          <div className="space-y-0.5 p-1">
            {msgs.slice(0, 3).map((r) => {
              const { text, bold } = renderSnippet(r.snip || r.content.slice(0, 120))
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onJump?.(r.session_id, r.id)}
                  className="flex w-full items-start gap-1.5 rounded-[5px] px-1.5 py-1 text-left transition-colors hover:bg-sidebar-accent"
                  title={r.content.slice(0, 200)}
                >
                  {r.role === "user" ? (
                    <User className="mt-0.5 size-2.5 shrink-0 text-muted-foreground/50" />
                  ) : (
                    <Bot className="mt-0.5 size-2.5 shrink-0 text-primary/60" />
                  )}
                  <span className="min-w-0 flex-1 text-[10px] leading-relaxed text-sidebar-foreground/80">
                    {text}
                    {bold && <mark className="rounded bg-yellow-400/30 px-0.5">{bold}</mark>}
                  </span>
                  <span className="shrink-0 text-[9px] text-muted-foreground/40">{ftsRelativeTime(r.created_at)}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

interface SessionSidebarProps {
  sessions: Session[]
  activeSessionId: string | null
  onSelect: (sessionId: string) => void
  onNew: () => void
  onDelete: (sessionId: string) => void
  onRename?: (sessionId: string, title: string) => void
  onTogglePin?: (sessionId: string) => void
  onToggleArchive?: (sessionId: string) => void
  onLoadMore?: () => void
  onSearch?: (query: string) => void
  onFtsJump?: (sessionId: string, messageId: string) => void
  hasMore?: boolean
  isLoadingMore?: boolean
  totalSessionCount?: number
  open: boolean
}

const itemVariants = {
  hidden: { opacity: 0, x: -8 },
  visible: (i: number) => ({
    opacity: 1,
    x: 0,
    transition: {
      type: "spring",
      stiffness: 300,
      damping: 28,
      delay: i * 0.02,
    },
  }),
}

const sectionVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.03 },
  },
}

export default function SessionSidebar({
  sessions,
  activeSessionId,
  onSelect,
  onNew,
  onDelete,
  onRename,
  onTogglePin,
  onToggleArchive,
  onLoadMore,
  onSearch,
  onFtsJump,
  hasMore = false,
  isLoadingMore = false,
  totalSessionCount,
  open,
}: SessionSidebarProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  // "titles" = server-side session title filter (default). "fts" = full-text
  // message search via /api/search.
  const [searchMode, setSearchMode] = useState<"titles" | "fts">("titles")
  const [ftsResults, setFtsResults] = useState<SearchResult[]>([])
  const [ftsLoading, setFtsLoading] = useState(false)
  const [ftsError, setFtsError] = useState<string | null>(null)
  const [ftsStaged, setFtsStaged] = useState(false)
  // True once a query has actually completed a search (success or error).
  // Prevents the "No results" flash during the debounce window.
  const [ftsSearched, setFtsSearched] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const ftsDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [contextMenuSessionId, setContextMenuSessionId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const [showArchived, setShowArchived] = useState(false)
  const contextMenuRef = useRef<HTMLDivElement>(null)
  const closeContextMenu = useCallback(() => setContextMenuSessionId(null), [])
  useMenuKeyboard(contextMenuRef, closeContextMenu, contextMenuSessionId !== null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const sidebarScrollRef = useRef<HTMLDivElement>(null)
  const rowHeightsRef = useRef<Map<string, number>>(new Map())
  const rowObserversRef = useRef<Map<string, ResizeObserver>>(new Map())
  const [, setLayoutVersion] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const initialSearchRef = useRef(false)

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 200)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Ask the parent to replace the current page when the user changes search.
  // The initial empty query is already loaded by ChatPage, so do not issue a
  // duplicate request on mount. FTS mode searches messages instead of titles.
  useEffect(() => {
    if (searchMode !== "titles") return
    if (!initialSearchRef.current) {
      initialSearchRef.current = true
      return
    }
    onSearch?.(debouncedSearch.trim())
  }, [debouncedSearch, onSearch, searchMode])

  // FTS: debounced /api/search over message content.
  useEffect(() => {
    if (searchMode !== "fts") return
    if (ftsDebounceRef.current) clearTimeout(ftsDebounceRef.current)
    const q = searchQuery.trim()
    if (!q) {
      setFtsResults([])
      setFtsError(null)
      setFtsStaged(false)
      setFtsSearched(false)
      return
    }
    ftsDebounceRef.current = setTimeout(async () => {
      setFtsLoading(true)
      setFtsError(null)
      setFtsStaged(false)
      try {
        const data = await globalSearch(q, 50)
        setFtsResults(data.results)
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Search failed"
        if (msg.includes("404") || msg.includes("not found")) {
          setFtsStaged(true)
          setFtsResults([])
        } else {
          setFtsError(msg)
          setFtsResults([])
        }
      } finally {
        setFtsSearched(true)
        setFtsLoading(false)
      }
    }, 300)
    return () => {
      if (ftsDebounceRef.current) clearTimeout(ftsDebounceRef.current)
    }
  }, [searchQuery, searchMode])

  // Ctrl+K / header action → open the sidebar and focus the search input in FTS mode.
  useEffect(() => {
    const onFocusSearch = () => {
      setSearchMode("fts")
      setTimeout(() => searchInputRef.current?.focus(), 120)
    }
    window.addEventListener("hermes:focus-sidebar-search", onFocusSearch)
    return () => window.removeEventListener("hermes:focus-sidebar-search", onFocusSearch)
  }, [])

  // Keep the virtual viewport height in sync with the drawer.
  useEffect(() => {
    const el = sidebarScrollRef.current
    if (!el) return
    const update = () => setViewportHeight(el.clientHeight)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [open])

  // Loading is scroll-triggered rather than mounted up front. The threshold
  // gives the request time to complete before the user reaches the end.
  const handleSidebarScroll = useCallback(() => {
    const el = sidebarScrollRef.current
    if (!el) return
    setScrollTop(el.scrollTop)
    if (onLoadMore && hasMore && !isLoadingMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 320) {
      onLoadMore()
    }
  }, [hasMore, isLoadingMore, onLoadMore])

  useEffect(() => {
    return () => {
      for (const observer of rowObserversRef.current.values()) observer.disconnect()
      rowObserversRef.current.clear()
    }
  }, [])

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenuSessionId) return
    const handleClick = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenuSessionId(null)
      }
    }
    document.addEventListener("mousedown", handleClick)
    return () => document.removeEventListener("mousedown", handleClick)
  }, [contextMenuSessionId])

  // Focus rename input when it appears
  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus()
      renameInputRef.current.select()
    }
  }, [renamingId])

  const handleDelete = useCallback(
    (sessionId: string) => {
      if (confirmDeleteId === sessionId) {
        onDelete(sessionId)
        setConfirmDeleteId(null)
        setContextMenuSessionId(null)
      } else {
        setConfirmDeleteId(sessionId)
        setTimeout(() => setConfirmDeleteId(null), 3000)
      }
    },
    [confirmDeleteId, onDelete],
  )

  const handleStartRename = useCallback((session: Session) => {
    setRenamingId(session.session_id)
    setRenameValue(session.title || "New conversation")
    setContextMenuSessionId(null)
  }, [])

  const handleSubmitRename = useCallback(
    (sessionId: string) => {
      const trimmed = renameValue.trim()
      if (trimmed && onRename) onRename(sessionId, trimmed)
      setRenamingId(null)
      setRenameValue("")
    },
    [renameValue, onRename],
  )

  const handleContextAction = useCallback(
    (action: string, session: Session) => {
      setContextMenuSessionId(null)
      switch (action) {
        case "rename":
          handleStartRename(session)
          break
        case "pin":
          onTogglePin?.(session.session_id)
          break
        case "archive":
          onToggleArchive?.(session.session_id)
          break
        case "delete":
          handleDelete(session.session_id)
          break
      }
    },
    [handleStartRename, handleDelete, onTogglePin, onToggleArchive],
  )

  // Filter sessions
  const cronSessions = sessions.filter((s) => s.type === "cron")
  const normalSessions = sessions.filter((s) => !s.type || s.type === "normal")

  const pinned = normalSessions.filter((s) => s.pinned && (showArchived || !s.archived))
  const unpinned = normalSessions.filter((s) => !s.pinned && (showArchived || !s.archived))
  const archived = normalSessions.filter((s) => s.archived)

  const query = debouncedSearch.toLowerCase().trim()
  const filterBySearch = (list: Session[]) =>
    query ? list.filter((s) => s.title?.toLowerCase().includes(query)) : list

  const displayPinned = filterBySearch(pinned)
  const displayUnpinned = filterBySearch(unpinned)
  const displayArchived = filterBySearch(archived)

  const hasAnySessions =
    displayPinned.length + displayUnpinned.length + displayArchived.length + cronSessions.length > 0

  const renderCronSessionItem = (session: Session) => {
    const isActive = session.session_id === activeSessionId
    const formattedTime = formatCronTimestamp(session.updated_at)

    return (
      <motion.li
        key={session.session_id}
        variants={itemVariants}
        custom={0}
        initial="hidden"
        animate="visible"
        layout
      >
        <div
          className={cn(
            "group relative rounded-[6px] border transition-[border-color,background-color,box-shadow] duration-200",
            isActive
              ? "sidebar-active-border bg-sidebar-accent shadow-sm"
              : "sidebar-hover border-transparent",
          )}
        >
          <button
            onClick={() => onSelect(session.session_id)}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
          >
            <Clock className="size-3 shrink-0 text-muted-foreground/50" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium leading-4">
                {session.title || "Cron job"}
              </span>
              <span className="block text-[10px] leading-3 text-muted-foreground/40">
                {formattedTime}
              </span>
            </span>
          </button>
        </div>
      </motion.li>
    )
  }

  const formatCronTimestamp = (timestamp: number) => {
    const date = new Date(timestamp * 1000)
    const now = new Date()
    const isToday = date.toDateString() === now.toDateString()
    if (isToday) {
      return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    }
    return date.toLocaleDateString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
  }

  const renderSessionItem = (session: Session, index: number) => {
    const isActive = session.session_id === activeSessionId
    const isConfirming = confirmDeleteId === session.session_id
    const isArchived = session.archived === 1
    const isRenaming = renamingId === session.session_id

    return (
      <motion.li
        key={session.session_id}
        variants={itemVariants}
        custom={index}
        initial="hidden"
        animate="visible"
        layout
      >
        <div
          className={cn(
            "group relative rounded-[6px] border transition-[border-color,background-color,box-shadow] duration-200",
            isActive
              ? "sidebar-active-border bg-sidebar-accent shadow-sm"
              : "sidebar-hover border-transparent",
            isArchived && "opacity-50",
          )}
        >
          <button
            onClick={() => onSelect(session.session_id)}
            onDoubleClick={() => {
              if (onRename && !isArchived) handleStartRename(session)
            }}
            className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left"
          >
            <span className="min-w-0 flex-1">
              {isRenaming ? (
                <input
                  ref={renameInputRef}
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      handleSubmitRename(session.session_id)
                    }
                    if (e.key === "Escape") setRenamingId(null)
                  }}
                  onBlur={() => handleSubmitRename(session.session_id)}
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "w-full rounded-md border border-input bg-background px-2 py-0.5 text-xs",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                />
              ) : (
                <span
                  className={cn(
                    "block truncate text-xs font-medium leading-4",
                    isArchived && "italic text-muted-foreground",
                  )}
                >
                  {session.title || "New conversation"}
                </span>
              )}
            </span>

            {/* Pin indicator */}
            {!!session.pinned && !isRenaming && (
              <span className="mt-0.5 shrink-0">
                <Pin className="size-2.5 fill-primary text-primary" />
              </span>
            )}
          </button>

          {/* Delete confirm button */}
          {isConfirming && (
            <Button
              variant="destructive"
              size="icon-xs"
              onClick={(e) => {
                e.stopPropagation()
                handleDelete(session.session_id)
              }}
              className="absolute right-2 top-2 z-10 size-6"
              title="Click again to confirm"
              aria-label="Confirm delete session"
            >
              <Trash2 className="size-2.5" />
            </Button>
          )}

          {/* Three-dot context menu button */}
          {!isRenaming && !isConfirming && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={(e) => {
                e.stopPropagation()
                setContextMenuSessionId(
                  contextMenuSessionId === session.session_id ? null : session.session_id,
                )
              }}
              className={cn(
                "absolute right-2 top-2 size-6 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100",
                contextMenuSessionId === session.session_id && "opacity-100",
              )}
              title="More actions"
              aria-label="Session actions"
            >
              <MoreHorizontal className="size-2.5" />
            </Button>
          )}

          {/* Context menu dropdown */}
          {contextMenuSessionId === session.session_id && (
            <div
              ref={contextMenuRef}
              className={cn(
                "absolute right-0 top-0 z-50 w-44",
                "glass rounded-[6px] shadow-xl",
                "animate-in fade-in zoom-in-95",
                "duration-150 ease-out",
                "overflow-hidden",
              )}
            >
              <div className="py-1">
                {onRename && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      handleContextAction("rename", session)
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent"
                  >
                    <Edit2 className="size-3.5" />
                    Rename
                  </button>
                )}
                {onTogglePin && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      handleContextAction("pin", session)
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent"
                  >
                    <Pin
                      className={cn("size-3.5", session.pinned && "fill-primary text-primary")}
                    />
                    {session.pinned ? "Unpin" : "Pin"}
                  </button>
                )}
                {onToggleArchive && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      handleContextAction("archive", session)
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent"
                  >
                    <Archive className="size-3.5" />
                    {session.archived === 1 ? "Unarchive" : "Archive"}
                  </button>
                )}
                <Separator className="my-1" />
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    handleContextAction("delete", session)
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="size-3.5" />
                  {isConfirming ? "Confirm delete" : "Delete"}
                </button>
              </div>
            </div>
          )}
        </div>
      </motion.li>
    )
  }
  type SidebarRow = {
    key: string
    kind: "heading" | "separator" | "session" | "load-more"
    height: number
    label?: string
    session?: Session
    headingIcon?: "cron" | "pinned" | "archived"
  }

  const groupedUnpinned = groupSessionsByDate(displayUnpinned)
  const rows: SidebarRow[] = []
  const addHeading = (key: string, label: string, headingIcon?: SidebarRow["headingIcon"], height = 28) =>
    rows.push({ key, kind: "heading", label, headingIcon, height })
  const addSeparator = (key: string) => rows.push({ key, kind: "separator", height: 10 })
  const addSession = (session: Session) =>
    rows.push({
      key: `session:${session.session_id}`,
      kind: "session",
      session,
      height: session.type === "cron" ? 42 : 37,
    })

  if (cronSessions.length > 0) {
    addHeading("heading:cron", "Cron Jobs", "cron", 30)
    cronSessions.forEach(addSession)
    if (displayPinned.length + displayUnpinned.length > 0) addSeparator("separator:cron")
  }
  if (displayPinned.length > 0) {
    addHeading("heading:pinned", "Pinned", "pinned")
    displayPinned.forEach(addSession)
    if (displayUnpinned.length > 0) addSeparator("separator:pinned")
  }
  for (const group of groupedUnpinned) {
    addHeading(`heading:date:${group.label}`, group.label, undefined, 25)
    group.sessions.forEach(addSession)
  }
  if (hasMore) rows.push({ key: "load-more", kind: "load-more", height: 32 })
  if (displayArchived.length > 0 && showArchived) {
    if (displayPinned.length + displayUnpinned.length > 0) addSeparator("separator:archived")
    addHeading("heading:archived", "Archived", "archived", 25)
    displayArchived.forEach(addSession)
  }

  const attachRow = useCallback((key: string, node: HTMLDivElement | null) => {
    const previous = rowObserversRef.current.get(key)
    previous?.disconnect()
    rowObserversRef.current.delete(key)
    if (!node) return

    const updateHeight = () => {
      const height = node.getBoundingClientRect().height
      const previousHeight = rowHeightsRef.current.get(key)
      if (height > 0 && previousHeight !== height) {
        rowHeightsRef.current.set(key, height)
        setLayoutVersion((version) => version + 1)
      }
    }
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(node)
    rowObserversRef.current.set(key, observer)
  }, [])

  const rowOffsets: number[] = []
  let totalRowsHeight = 0
  for (const row of rows) {
    rowOffsets.push(totalRowsHeight)
    totalRowsHeight += rowHeightsRef.current.get(row.key) ?? row.height
  }
  const visibleHeight = viewportHeight || 600
  const overscan = 240
  const visibleTop = Math.max(0, scrollTop - overscan)
  const visibleBottom = scrollTop + visibleHeight + overscan
  let firstVisibleRow = 0
  while (
    firstVisibleRow < rows.length &&
    rowOffsets[firstVisibleRow] + (rowHeightsRef.current.get(rows[firstVisibleRow].key) ?? rows[firstVisibleRow].height) < visibleTop
  ) {
    firstVisibleRow += 1
  }
  let lastVisibleRow = firstVisibleRow
  while (lastVisibleRow < rows.length && rowOffsets[lastVisibleRow] < visibleBottom) {
    lastVisibleRow += 1
  }

  const renderVirtualRow = (row: SidebarRow, index: number) => {
    const style = {
      position: "absolute" as const,
      top: rowOffsets[index],
      left: 0,
      width: "100%",
    }
    let content: ReactNode
    if (row.kind === "session" && row.session) {
      content = row.session.type === "cron"
        ? renderCronSessionItem(row.session)
        : renderSessionItem(row.session, index)
    } else if (row.kind === "separator") {
      content = <div className="px-3 py-1"><Separator className="sidebar-border-semi" /></div>
    } else if (row.kind === "load-more") {
      content = (
        <div className="flex items-center justify-center py-2">
          <span className="text-[10px] text-muted-foreground/30">
            {isLoadingMore ? "Loading…" : "Scroll for more"}
          </span>
        </div>
      )
    } else if (row.headingIcon === "cron") {
      content = (
        <div className="flex items-center gap-2 px-3 pb-1 pt-3">
          <Clock className="size-2.5 text-muted-foreground/40" />
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/40">{row.label}</span>
        </div>
      )
    } else if (row.headingIcon === "pinned") {
      content = (
        <div className="flex items-center gap-2 px-3 pb-1 pt-2">
          <Pin className="size-2.5 fill-primary/50 text-primary/50" />
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/50">{row.label}</span>
        </div>
      )
    } else {
      content = (
        <div className="px-3 pb-0.5 pt-2">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/40">{row.label}</span>
        </div>
      )
    }
    return <div key={row.key} ref={(node) => attachRow(row.key, node)} style={style}>{content}</div>
  }

  return (
    <aside
      className={cn(
        "sidebar-drawer flex h-full flex-col border-r border-sidebar-border sidebar-bg text-sidebar-foreground backdrop-blur transition-[width,transform] duration-300 ease-in-out",
        open ? "w-64" : "w-0 overflow-hidden",
      )}
    >
      <div className="shrink-0 border-b border-sidebar-border px-3 py-2.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold tracking-tight">Xeniox Chat</p>
            <p className="text-[10px] text-muted-foreground/60">Web conversations</p>
          </div>
          <Badge
            variant="outline"
            className="border-sidebar-border bg-sidebar-accent px-1.5 py-0 text-[10px] text-sidebar-accent-foreground"
          >
            {totalSessionCount ?? normalSessions.length}
          </Badge>
        </div>
        <Button onClick={onNew} className="w-full justify-start rounded-[6px]" size="sm">
          <Plus className="size-3.5" />
          New conversation
        </Button>
      </div>

      {/* Search bar */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.15 }}
            className="shrink-0 overflow-hidden"
          >
            <div className="px-2.5 pb-1 pt-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground/60" />
                <Input
                  ref={searchInputRef}
                  placeholder={searchMode === "fts" ? "Search message contents…" : "Search conversations…"}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 rounded-[6px] border-sidebar-border pl-7 pr-14 text-xs text-sidebar-foreground placeholder:text-muted-foreground/50"
                  style={{ background: "color-mix(in srgb, var(--sidebar-accent) 50%, transparent)" }}
                />
                <div className="absolute right-1 top-1/2 flex -translate-y-1/2 overflow-hidden rounded-[4px] border border-sidebar-border/70">
                  <button
                    type="button"
                    title="Search conversation titles"
                    aria-label="Search conversation titles"
                    onClick={() => { setSearchMode("titles"); setSearchQuery("") }}
                    className={cn(
                      "px-1.5 py-0.5 text-[9px] font-medium transition-colors",
                      searchMode === "titles"
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground/50 hover:text-muted-foreground",
                    )}
                  >
                    Titles
                  </button>
                  <button
                    type="button"
                    title="Full-text search of message contents"
                    aria-label="Full-text search of message contents"
                    onClick={() => { setSearchMode("fts"); setSearchQuery("") }}
                    className={cn(
                      "flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-medium transition-colors",
                      searchMode === "fts"
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground/50 hover:text-muted-foreground",
                    )}
                  >
                    <FileSearch className="size-2.5" /> FTS
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div
        ref={sidebarScrollRef}
        onScroll={handleSidebarScroll}
        className="flex-1 overflow-y-auto overscroll-contain px-1.5 py-1.5"
      >
        {searchMode === "fts" && searchQuery.trim() ? (
          <FtsResults
            query={searchQuery.trim()}
            results={ftsResults}
            loading={ftsLoading}
            error={ftsError}
            staged={ftsStaged}
            searched={ftsSearched}
            onJump={onFtsJump}
          />
        ) : !hasAnySessions && isLoadingMore ? (
          <div className="mx-2 rounded-[6px] border border-dashed border-sidebar-border/60 p-4 text-center">
            <p className="text-xs text-muted-foreground/60">Loading conversations…</p>
          </div>
        ) : !hasAnySessions ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="mx-2 rounded-[6px] border border-dashed border-sidebar-border/60 p-4 text-center"
          >
            <MessageSquare className="mx-auto mb-2 size-5 text-muted-foreground/40" />
            <p className="text-xs text-muted-foreground/60">
              {query ? "No conversations match" : "No conversations yet"}
            </p>
          </motion.div>
        ) : (
          <div className="relative" style={{ height: Math.max(totalRowsHeight, 1) }}>
            {rows.slice(firstVisibleRow, lastVisibleRow).map((row, offset) =>
              renderVirtualRow(row, firstVisibleRow + offset),
            )}
          </div>
        )}
      </div>

      {/* Show archived toggle */}
      {sessions.filter((s) => s.archived).length > 0 && (
        <div className="shrink-0 border-t border-sidebar-border p-2">
          <button
            onClick={() => setShowArchived(!showArchived)}
            className="flex w-full items-center justify-center gap-1.5 rounded-[6px] px-2 py-1.5 text-[11px] text-muted-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-muted-foreground"
          >
            <Archive className="size-3" />
            {showArchived ? "Hide archived" : "Show archived"}
          </button>
        </div>
      )}
    </aside>
  )
}
