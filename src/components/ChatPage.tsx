import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { ArrowDownCircle, Cable, Check, Copy, Info, LogOut, Maximize2, Menu, Monitor, PanelLeftClose, Pencil, Play, Plus, Search, Settings, Star, X, AlertCircle, Zap } from "lucide-react"
import { cn } from "@/lib/utils"
import { useMenuKeyboard } from "@/lib/menuKeys"
import SessionSidebar from "./SessionSidebar"
import MessageList from "./MessageList"
import MessageInput from "./MessageInput"
import AuroraLogo from "./AuroraLogo"
import SlashCommandMenu from "./SlashCommandMenu"
import { useAutoScroll } from "../hooks/useAutoScroll"
import type { ChatInteraction, ChatMessage, MessageCursor, ResponseVariant, Session, StreamEvent, SubagentRun, SubagentTimelineEntry, TodoItem } from "../api/client"
import {
  sendMessage,
  streamSession,
  sendCommand,
  fetchMessagePage,
  checkSession,
  fetchSessionPage,
  deleteSession as apiDeleteSession,
  performAction,
  logout,
  getStoredUser,
  fetchModelInfo,
  fetchReasoningInfo,
  setModel,
  setReasoning,
  renameSession,
  togglePinSession,
  toggleArchiveSession,
  fetchMe,
  editSessionMessage,
  deleteSessionMessage,
  toggleSessionMessageBookmark,
  fetchSessionBookmarkedMessages,
  getLastTtftTiming,
  sessionToMarkdown,
  downloadBlob,
} from "../api/client"
import type { ModelInfo, ModelProvider } from "../api/client"
import type { ReasoningLevel } from "./ReasoningPicker"
import { useThemeSettings } from "./theme/ThemeProvider"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import FilePreviewPanel from "./FilePreviewPanel"
import type { PreviewFile } from "./FilePreviewPanel"
import { Download, FileJson, FileText as FileTextIcon } from "lucide-react"

const UsagePanel = lazy(() => import("./UsagePanel"))
const ArtifactRenderer = lazy(() => import("./ArtifactRenderer"))
import type { ArtifactRendererHandle } from "./ArtifactRenderer"
import ArtifactErrorBoundary from "./ArtifactErrorBoundary"
const ConnectionsDataPanel = lazy(() => import("./connections/ConnectionsDataPanel"))

// ── Artifact sidebar resize state ─────────────────────────────────────────

const ARTIFACT_SIDEBAR_WIDTH_KEY = "webchat_artifact_sidebar_width"
const ARTIFACT_SIDEBAR_MIN = 320
const ARTIFACT_SIDEBAR_MAX = 760
const ARTIFACT_SIDEBAR_DEFAULT = 576 // 20% wider than the original 480 default

function clampArtifactSidebarWidth(n: number): number {
  if (!Number.isFinite(n)) return ARTIFACT_SIDEBAR_DEFAULT
  return Math.min(ARTIFACT_SIDEBAR_MAX, Math.max(ARTIFACT_SIDEBAR_MIN, Math.round(n)))
}

// ── Connections panel resize state ────────────────────────────────────────

const CONNECTIONS_PANEL_WIDTH_KEY = "webchat_connections_panel_width"
const CONNECTIONS_PANEL_MIN = 360
const CONNECTIONS_PANEL_MAX = 820
const CONNECTIONS_PANEL_DEFAULT = 560

function clampConnectionsPanelWidth(n: number): number {
  if (!Number.isFinite(n)) return CONNECTIONS_PANEL_DEFAULT
  return Math.min(CONNECTIONS_PANEL_MAX, Math.max(CONNECTIONS_PANEL_MIN, Math.round(n)))
}

// ── Command panel configurations ──────────────────────────────────────────

interface PanelConfigControl {
  label: string
  value: string
  variant?: "default" | "secondary" | "ghost" | "destructive"
}

interface PanelConfig {
  title: string
  content: string
  controls: PanelConfigControl[]
  secondary_controls?: PanelConfigControl[]
}

const PANEL_CONFIGS: Record<string, PanelConfig> = {
  "/reasoning": {
    title: "Reasoning configuration",
    content: "**Reasoning** controls how much the model thinks before responding.",
    controls: [
      { label: "None", value: "none", variant: "secondary" },
      { label: "Minimal", value: "minimal", variant: "secondary" },
      { label: "Low", value: "low", variant: "secondary" },
      { label: "Medium", value: "medium", variant: "default" },
      { label: "High", value: "high", variant: "secondary" },
      { label: "XHigh", value: "xhigh", variant: "secondary" },
    ],
    secondary_controls: [
      { label: "Show thinking", value: "show", variant: "ghost" },
      { label: "Hide thinking", value: "hide", variant: "ghost" },
    ],
  },
  "/personality": {
    title: "Personality presets",
    content: "Choose a personality for Hermes in this session.",
    controls: [
      { label: "Default", value: "default", variant: "default" },
      { label: "Professional", value: "professional", variant: "secondary" },
      { label: "Creative", value: "creative", variant: "secondary" },
      { label: "Humorous", value: "humorous", variant: "secondary" },
      { label: "Concise", value: "concise", variant: "secondary" },
      { label: "Empathetic", value: "empathetic", variant: "secondary" },
      { label: "Socratic", value: "socratic", variant: "secondary" },
      { label: "Pirate", value: "pirate", variant: "secondary" },
    ],
  },
  "/goal": {
    title: "Standing goal",
    content: "A **standing goal** is something Hermes works on across multiple turns.",
    controls: [
      { label: "Set goal", value: "set", variant: "default" },
      { label: "Show status", value: "status", variant: "secondary" },
      { label: "Pause", value: "pause", variant: "secondary" },
      { label: "Resume", value: "resume", variant: "secondary" },
      { label: "Clear", value: "clear", variant: "destructive" },
    ],
  },
  "/background": {
    title: "Background task",
    content: "Run a prompt in the background.",
    controls: [
      { label: "Run in background", value: "run", variant: "default" },
    ],
  },
  "/usage": {
    title: "Usage & token stats",
    content: "Session usage information.",
    controls: [
      { label: "Show usage", value: "show", variant: "default" },
      { label: "Show insights", value: "insights", variant: "secondary" },
    ],
  },
}

function generateMessageId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function upsertInteraction(
  interactions: ChatInteraction[],
  next: ChatInteraction,
): ChatInteraction[] {
  const index = interactions.findIndex((interaction) => interaction.id === next.id)
  if (index === -1) return [...interactions, next]
  return interactions.map((interaction, i) => (i === index ? next : interaction))
}

export default function ChatPage({
  pendingSessionId = null,
  onSessionOpened,
  defaultSessionId = null,
  onToggleSettings,
  onToggleActivity,
  onToggleDesktop,
  activityUnread = 0,
}: {
  pendingSessionId?: string | null
  onSessionOpened?: () => void
  defaultSessionId?: string | null
  onToggleSettings?: () => void
  onToggleActivity?: () => void
  onToggleDesktop?: () => void
  activityUnread?: number
}) {
  const SESSION_PAGE_SIZE = 40
  const [sessions, setSessions] = useState<Session[]>([])
  const [sessionTotal, setSessionTotal] = useState(0)
  const [sessionsHasMore, setSessionsHasMore] = useState(false)
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; variant: string } | null>(null)

  // Android share-target intents arrive through the WebView bridge as a
  // browser event. Put shared text into the composer without stealing focus
  // from the user or opening the mobile keyboard unexpectedly.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string }>).detail
      if (detail?.text) setInput((current) => current ? `${current}\n\n${detail.text}` : detail.text)
    }
    window.addEventListener("hermes:native-share", handler)
    return () => window.removeEventListener("hermes:native-share", handler)
  }, [])
  // Drawer starts open on desktop, closed on phones/tablets where it
  // overlays the conversation instead of sitting beside it.
  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 768,
  )
  const { beginSession, recordCompletedTurn } = useThemeSettings()

  // Model state
  const [currentModel, setCurrentModel] = useState("")
  const [currentProvider, setCurrentProvider] = useState("")
  const [currentProviderLabel, setCurrentProviderLabel] = useState("")
  const [providers, setProviders] = useState<ModelProvider[]>([])
  const [modelChanging, setModelChanging] = useState(false)
  const [modelLoading, setModelLoading] = useState(false)
  const [currentReasoning, setCurrentReasoning] = useState<ReasoningLevel>("medium")
  const [reasoningChanging, setReasoningChanging] = useState(false)

  const [messagesBySession] = useState<Map<string, ChatMessage[]>>(
    () => new Map(),
  )
  const messagePageBySessionRef = useRef(new Map<string, {
    hasMoreBefore: boolean
    oldest: MessageCursor | null
    newest: MessageCursor | null
    loadingOlder: boolean
  }>())
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false)
  const [, setRenderKey] = useState(0)

  const activeMessages = activeSessionId
    ? messagesBySession.get(activeSessionId) || []
    : []

  // ── Home state: no active session → centred hero + composer. The composer
  // snaps between the centred position and the bottom of the chat area when
  // the home state flips (send starts a conversation, new chat / delete
  // returns). The snap is driven by the outer flex class flip below.
  const isHome = !activeSessionId && !loading

  // Thought-timer start for the streaming placeholder: the persisted timestamp
  // of the last user message (not a browser-local clock), so the live elapsed
  // is correct in every tab and survives refresh/reopen mid-stream.
  let streamStartTimeMs: number | undefined
  for (let i = activeMessages.length - 1; i >= 0; i -= 1) {
    if (activeMessages[i].role !== "user") continue
    const userTime = new Date(activeMessages[i].timestamp).getTime()
    if (Number.isFinite(userTime)) streamStartTimeMs = userTime
    break
  }

  const streamingContentRef = useRef("")
  const streamingThinkingRef = useRef("")
  const streamingInteractionsRef = useRef<ChatInteraction[]>([])
  const streamingMessageIdRef = useRef("")
  // Server timestamp of the persisted final assistant message. This must be
  // used for the pagination cursor rather than the browser clock.
  const streamingCursorCreatedAtRef = useRef(0)
  const [streamingDisplay, setStreamingDisplay] = useState("")
  const [streamingThinking, setStreamingThinking] = useState("")
  const [streamingReasoningTruncated, setStreamingReasoningTruncated] = useState(false)
  const [streamingInteractions, setStreamingInteractions] = useState<ChatInteraction[]>([])
  const streamingToolCallsRef = useRef<ChatInteraction[]>([])
  const streamingSourcesRef = useRef<any[]>([])
  const streamingTokenUsageRef = useRef<any>({})
  const [streamingToolCalls, setStreamingToolCalls] = useState<ChatInteraction[]>([])
  // ── Todo streaming state — todo tool snapshots for the live message ──
  const streamingTodosRef = useRef<TodoItem[]>([])
  const [streamingTodos, setStreamingTodos] = useState<TodoItem[]>([])
  // ── Subagent streaming state ──
  const streamingSubagentsRef = useRef<Map<string, SubagentRun>>(new Map())
  const [streamingSubagents, setStreamingSubagents] = useState<SubagentRun[]>([])

  // Cross-tab/device live-update polling
  const lastCheckedTsRef = useRef<number>(0)
  const sessionPollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // Timestamp (ms) of when streaming last ended. The poll skips loadMessages
  // for a few seconds after this to avoid replacing the locally-committed
  // message with a DB fetch (which causes a visible jump/pop).
  const streamingEndedAtRef = useRef<number>(0)
  // Streaming blocks: chronologically ordered segments of reasoning text + tool calls
  const streamingBlocksRef = useRef<any[]>([])
  // Streaming variants: track content at each response-boundary.
  // When a new response event arrives with a different message_id, the
  // current content is saved as a variant and the display starts fresh.
  const streamingVariantsRef = useRef<ResponseVariant[]>([])
  const [streamingBlocks, setStreamingBlocks] = useState<any[]>([])
  const [isStreaming, setIsStreaming] = useState(false)
  const isStreamingRef = useRef(false)
  const resumingStreamsRef = useRef<Set<string>>(new Set())
  // Session that owns the currently running stream (set when a send/resume
  // starts, cleared when the stream ends). Lets the user start a new chat or
  // switch sessions mid-stream: the streaming placeholder only renders in
  // the owner session, and steer/stop stay routed to the right conversation.
  const streamingSessionIdRef = useRef<string | null>(null)
  // Keep the ref in sync with the React state for re-render-triggering checks
  const updateStreamingState = useCallback((val: boolean) => {
    isStreamingRef.current = val
    setIsStreaming(val)
    if (!val) {
      streamingSessionIdRef.current = null
      streamingEndedAtRef.current = performance.now()
    }
  }, [])
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const [sidebarArtifact, setSidebarArtifact] = useState<{ code: string; language: string; title?: string } | null>(null)
  const artifactPlayerRef = useRef<ArtifactRendererHandle>(null)
  const [artifactCopied, setArtifactCopied] = useState(false)
  const [artifactView, setArtifactView] = useState<"preview" | "source">("preview")
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      return clampArtifactSidebarWidth(parseInt(localStorage.getItem(ARTIFACT_SIDEBAR_WIDTH_KEY) || "", 10))
    } catch {
      return ARTIFACT_SIDEBAR_DEFAULT
    }
  })
  const sidebarWidthRef = useRef(sidebarWidth)
  const [sidebarDragging, setSidebarDragging] = useState(false)
  const [previewFile, setPreviewFile] = useState<PreviewFile | null>(null)

  const [user, setUser] = useState(getStoredUser)

  const [showUsagePanel, setShowUsagePanel] = useState(false)
  const [usagePanelDefaultTab, setUsagePanelDefaultTab] = useState<string>("overview")

  // ── Connections data panel (right sidebar) ─────────────────────────────
  const [showConnectionsPanel, setShowConnectionsPanel] = useState(false)
  const [connPanelWidth, setConnPanelWidth] = useState<number>(() => {
    try {
      return clampConnectionsPanelWidth(parseInt(localStorage.getItem(CONNECTIONS_PANEL_WIDTH_KEY) || "", 10))
    } catch {
      return CONNECTIONS_PANEL_DEFAULT
    }
  })
  const connPanelWidthRef = useRef(connPanelWidth)
  const [connPanelDragging, setConnPanelDragging] = useState(false)

  // ── Export menu ─────────────────────────────────────────────────────────
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)
  const closeExportMenu = useCallback(() => setExportMenuOpen(false), [])
  useMenuKeyboard(exportMenuRef, closeExportMenu, exportMenuOpen)

  // Session features: search, slash commands, export and bookmarks
  const [showSearch, setShowSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<{ id: string; role: string; content: string; timestamp: string }[]>([])
  const [searching, setSearching] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Session pages are loaded by the sidebar as its scroll position reaches
  // the end of the currently loaded window. Refs keep the pagination cursor
  // stable without making the scroll callback depend on every render.
  const sessionOffsetRef = useRef(0)
  const sessionsHasMoreRef = useRef(false)
  const sessionsLoadingRef = useRef(false)
  const sessionSearchRef = useRef("")
  const sessionSearchDispatchRef = useRef<string | null>(null)
  const defaultSessionLookupRef = useRef<string | null>(null)
  const sessionRequestIdRef = useRef(0)

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState("")
  const editInputRef = useRef<HTMLTextAreaElement>(null)

  const [showSlashMenu, setShowSlashMenu] = useState(false)
  const [slashSearch, setSlashSearch] = useState("")
  const inputContainerRef = useRef<HTMLDivElement>(null)

  // Refresh identity/role from the server so the admin tools appear even for
  // sessions whose stored user object predates the role field.
  useEffect(() => {
    fetchMe()
      .then((me) => {
        setUser(me)
        try {
          localStorage.setItem("webchat_user", JSON.stringify(me))
        } catch {
          // ignore storage failures
        }
      })
      .catch(() => {
        // not fatal — fall back to the stored user
      })
  }, [])

  // Single auto-scroll hook — manages the scroll container ref, sticky tracking,
  // banner state, onContent() for streaming follow, scrollToBottom() for hard
  // jumps on send, and jumpDown() for the banner's smooth glide.
  const { scrollRef: scrollContainerRef, showBanner, onContent, clearBanner, jumpDown, scrollToBottom, pauseSticky } = useAutoScroll()

  const forceUpdate = useCallback(() => {
    setRenderKey((k) => k + 1)
  }, [])

  const resetStreamingBuffers = useCallback(() => {
    streamingContentRef.current = ""
    streamingThinkingRef.current = ""
    setStreamingReasoningTruncated(false)
    streamingInteractionsRef.current = []
    streamingToolCallsRef.current = []
    streamingTodosRef.current = []
    streamingBlocksRef.current = []
    streamingVariantsRef.current = []
    streamingMessageIdRef.current = ""
    streamingCursorCreatedAtRef.current = 0
    streamingSourcesRef.current = []
    streamingTokenUsageRef.current = {}
    streamingSubagentsRef.current = new Map()
    setStreamingSubagents([])
    setStreamingDisplay("")
    setStreamingThinking("")
    setStreamingInteractions([])
    setStreamingToolCalls([])
    setStreamingTodos([])
    setStreamingBlocks([])
  }, [])

  useEffect(() => {
    // Load sessions immediately — don't block on model info
    void loadSessions({ reset: true })
  }, [])

  // When a session is opened from Chat export, select it
  useEffect(() => {
    if (pendingSessionId) {
      setActiveSessionId(pendingSessionId)
      loadMessages(pendingSessionId)
      // Update URL hash
      window.history.replaceState(
        null,
        "",
        `#session=${pendingSessionId.slice(0, 12)}`,
      )
      onSessionOpened?.()
    }
  }, [pendingSessionId])

  // Auto-select default session when sessions have loaded
  useEffect(() => {
    if (!defaultSessionId || activeSessionId || pendingSessionId || sessions.length === 0) return
    const found = sessions.find((s) => s.session_id === defaultSessionId)
    if (found) {
      setActiveSessionId(found.session_id)
      loadMessages(found.session_id)
      window.history.replaceState(
        null,
        "",
        `#session=${defaultSessionId.slice(0, 12)}`,
      )
      return
    }

    // The default may be older than the first page. Resolve it directly,
    // then insert just that session into the loaded virtual list.
    if (defaultSessionLookupRef.current === defaultSessionId) return
    defaultSessionLookupRef.current = defaultSessionId
    let cancelled = false
    fetchSessionPage({ limit: 1, search: defaultSessionId.slice(0, 12) }).then((page) => {
      if (cancelled) return
      const resolved = page.sessions.find((s) => s.session_id === defaultSessionId)
      if (!resolved) return
      setSessions((current) => [resolved, ...current.filter((session) => session.session_id !== resolved.session_id)])
      setActiveSessionId(resolved.session_id)
      loadMessages(resolved.session_id)
      window.history.replaceState(null, "", `#session=${defaultSessionId.slice(0, 12)}`)
    }).catch(() => {
      // The normal first-page load remains usable if the direct lookup fails.
    })
    return () => { cancelled = true }
  }, [defaultSessionId, sessions, activeSessionId, pendingSessionId])

  // Refresh the first page of the conversation list, preserving pages the
  // user has already scrolled into. Shared by the background title poll
  // and the foreground (visibility-change) catch-up.
  const refreshSessionList = useCallback(async () => {
    try {
      const page = await fetchSessionPage({
        limit: SESSION_PAGE_SIZE,
        search: sessionSearchRef.current,
      })
      setSessions((current) => {
        const incoming = new Map(page.sessions.map((session) => [session.session_id, session]))
        const merged = current.map((session) => incoming.get(session.session_id) || session)
        const loadedIds = new Set(current.map((session) => session.session_id))
        const newSessions = page.sessions.filter((session) => !loadedIds.has(session.session_id))
        return [...newSessions, ...merged]
      })
      setSessionTotal(page.total)
      setSessionsHasMore(page.has_more)
      sessionsHasMoreRef.current = page.has_more
    } catch {
      // silently ignore refresh errors
    }
  }, [])

  // Poll for session title updates (Hermes renames sessions after AI generates a title)
  useEffect(() => {
    const interval = setInterval(() => {
      void refreshSessionList()
    }, 30_000)
    return () => clearInterval(interval)
  }, [refreshSessionList])

  // On mount, check URL hash for a conversation fragment and navigate to it.
  // Also listen for hashchange events (e.g. from push notification taps).
  useEffect(() => {
    function handleHash() {
      const hash = window.location.hash.slice(1) // remove '#'
      if (!hash) return
      const sessionMatch = hash.match(/^session=(.+)$/)
      if (sessionMatch) {
        const frag = sessionMatch[1]
        // Look up the fragment server-side rather than downloading every
        // conversation merely because a push notification opened an old one.
        fetchSessionPage({ limit: SESSION_PAGE_SIZE, search: frag }).then((page) => {
          const found = page.sessions.find((s) => s.session_id.startsWith(frag))
          if (found) {
            setSessions((current) => {
              const loadedIds = new Set(current.map((session) => session.session_id))
              return [...page.sessions, ...current.filter((session) => !loadedIds.has(session.session_id) || !page.sessions.some((loaded) => loaded.session_id === session.session_id))]
            })
            handleSelectSession(found.session_id)
          }
        })
      }
    }

    handleHash()
    window.addEventListener("hashchange", handleHash)
    return () => window.removeEventListener("hashchange", handleHash)
  }, [])

  // The ThemeProvider owns theme, accent, dynamic colour, blur, and font state.
  // Resetting this here also applies the first message-count colour immediately
  // when a conversation is opened or a new one is started.
  useEffect(() => {
    beginSession(activeSessionId)
  }, [activeSessionId, beginSession])

  const loadSessions = useCallback(async (options: {
    reset?: boolean
    search?: string
  } = {}) => {
    const reset = options.reset ?? true
    const search = options.search ?? sessionSearchRef.current
    if (!reset && (sessionsLoadingRef.current || !sessionsHasMoreRef.current)) return

    const offset = reset ? 0 : sessionOffsetRef.current
    const requestId = ++sessionRequestIdRef.current
    sessionsLoadingRef.current = true
    sessionSearchRef.current = search
    setSessionsLoading(true)

    try {
      const page = await fetchSessionPage({
        limit: SESSION_PAGE_SIZE,
        offset,
        search,
      })
      // A newer search/reset supersedes this response.
      if (requestId !== sessionRequestIdRef.current) return

      setSessions((current) => {
        if (reset) return page.sessions
        const existingIds = new Set(current.map((session) => session.session_id))
        return [...current, ...page.sessions.filter((session) => !existingIds.has(session.session_id))]
      })
      sessionOffsetRef.current = page.next_offset ?? offset + page.sessions.length
      sessionsHasMoreRef.current = page.has_more
      setSessionsHasMore(page.has_more)
      setSessionTotal(page.total)
    } catch (err) {
      if (requestId === sessionRequestIdRef.current) {
        console.error("Failed to load sessions:", err)
      }
    } finally {
      if (requestId === sessionRequestIdRef.current) {
        sessionsLoadingRef.current = false
        setSessionsLoading(false)
      }
    }
  }, [])

  const loadMoreSessions = useCallback(() => {
    void loadSessions({ reset: false })
  }, [loadSessions])

  const handleSessionSearch = useCallback((search: string) => {
    // Desktop and mobile sidebars are both mounted for responsive layout.
    // Deduplicate the same debounced query emitted by both instances.
    if (sessionSearchDispatchRef.current === search) return
    sessionSearchDispatchRef.current = search
    sessionSearchRef.current = search
    void loadSessions({ reset: true, search })
  }, [loadSessions])

  const loadMessages = async (sessionId: string) => {
    try {
      const page = await fetchMessagePage(sessionId, { limit: 10 })
      messagesBySession.set(sessionId, page.messages)
      messagePageBySessionRef.current.set(sessionId, {
        hasMoreBefore: page.has_more_before,
        oldest: page.next_before,
        newest: page.next_after,
        loadingOlder: false,
      })
      forceUpdate()
      // A selected conversation must open at its newest message, even if the
      // first ten messages do not fill the viewport.
      requestAnimationFrame(() => scrollToBottom())
      void resumeLiveStream(sessionId)
    } catch (err) {
      console.error("[SCROLL] Failed to load messages:", err)
      setError("Failed to load conversation messages")
    }
  }

  const loadOlderMessages = useCallback(async () => {
    const sessionId = activeSessionId
    if (!sessionId) return
    const pageState = messagePageBySessionRef.current.get(sessionId)
    if (!pageState?.hasMoreBefore || !pageState.oldest || pageState.loadingOlder) return

    // Temporarily disable auto-scroll so the ResizeObserver doesn't fight
    // the height compensation we apply after prepending messages.
    pauseSticky()
    pageState.loadingOlder = true
    setLoadingOlderMessages(true)
    const container = scrollContainerRef.current
    const previousHeight = container?.scrollHeight ?? 0
    const previousTop = container?.scrollTop ?? 0
    try {
      const page = await fetchMessagePage(sessionId, { limit: 10, before: pageState.oldest })
      const existing = messagesBySession.get(sessionId) || []
      const existingIds = new Set(existing.map((message) => message.id))
      const older = page.messages.filter((message) => !existingIds.has(message.id))
      if (older.length === 0) {
        pageState.hasMoreBefore = false
        return
      }
      messagesBySession.set(sessionId, [...older, ...existing])
      pageState.hasMoreBefore = page.has_more_before
      pageState.oldest = page.next_before
      forceUpdate()
      // Compensate scroll position synchronously after React flushes the DOM
      // update but before the browser paints, so the user sees no jump.
      requestAnimationFrame(() => {
        if (container) {
          container.scrollTop = previousTop + container.scrollHeight - previousHeight
        }
      })
    } catch (err) {
      console.error("[SCROLL] Failed to load older messages:", err)
    } finally {
      pageState.loadingOlder = false
      setLoadingOlderMessages(false)
    }
  }, [activeSessionId, forceUpdate, messagesBySession, scrollContainerRef, pauseSticky])

  const loadNewerMessages = useCallback(async (sessionId: string) => {
    const pageState = messagePageBySessionRef.current.get(sessionId)
    if (!pageState?.newest) {
      await loadMessages(sessionId)
      return
    }
    const page = await fetchMessagePage(sessionId, { limit: 10, after: pageState.newest })
    if (page.messages.length === 0) return
    const existing = messagesBySession.get(sessionId) || []
    const existingIds = new Set(existing.map((message) => message.id))
    const newer = page.messages.filter((message) => !existingIds.has(message.id))
    if (newer.length) {
      messagesBySession.set(sessionId, [...existing, ...newer])
      forceUpdate()
      requestAnimationFrame(() => onContent())
    }
    pageState.newest = page.next_after || pageState.newest
  }, [forceUpdate, messagesBySession, onContent])

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return
    const onScroll = () => {
      if (container.scrollTop < 160) void loadOlderMessages()
    }
    container.addEventListener("scroll", onScroll, { passive: true })
    return () => container.removeEventListener("scroll", onScroll)
  }, [loadOlderMessages, scrollContainerRef])

  const loadModelInfo = useCallback(async (sessionId?: string) => {
    setModelLoading(true)
    const [modelResult, reasoningResult] = await Promise.allSettled([
      fetchModelInfo(sessionId),
      fetchReasoningInfo(sessionId),
    ])
    if (modelResult.status === "fulfilled") {
      const info = modelResult.value
      setCurrentModel(info.current_model)
      setCurrentProvider(info.current_provider)
      setCurrentProviderLabel(info.current_provider_label)
      setProviders(info.providers)
    } else {
      console.error("[ModelSelector] Failed to load model info:", modelResult.reason)
    }
    if (reasoningResult.status === "fulfilled") {
      setCurrentReasoning(reasoningResult.value.level)
    } else {
      console.error("[ReasoningSelector] Failed to load reasoning info:", reasoningResult.reason)
    }
    setModelLoading(false)
  }, [])
  const handleReasoningChange = useCallback(async (level: ReasoningLevel) => {
    if (reasoningChanging) return
    try {
      setReasoningChanging(true)
      const result = await setReasoning(level, activeSessionId || undefined)
      setCurrentReasoning(result.level)
      setToast({ text: `Reasoning effort set to ${level} and saved`, variant: "info" })
    } catch (err) {
      console.error("[ReasoningSelector] Failed to set reasoning:", err)
      setError(err instanceof Error ? err.message : "Failed to set reasoning effort")
    } finally {
      setReasoningChanging(false)
    }
  }, [activeSessionId, reasoningChanging])

  useEffect(() => {
    // Fire on mount too (no session yet): populates the model picker and
    // reasoning level on the Home view instead of showing "No model" /
    // hardcoded "medium" until the first chat starts.
    void loadModelInfo(activeSessionId || undefined)
  }, [activeSessionId, loadModelInfo])

  // ── Toast auto-dismiss ──────────────────────────────────────────────
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  // ── Cross-tab/device session poll ──────────────────────────────────────
  // While a session is open and not actively streaming, poll the backend
  // every 3 seconds for new messages (cron job outputs, replies from other
  // tabs, push action replies, etc.).
  const pollActiveSession = useCallback(async () => {
    const sessionId = activeSessionId
    if (!sessionId || isStreamingRef.current) return
    // Grace period after streaming ends: skip loadMessages for 5s to avoid
    // replacing the locally-committed message with a DB fetch, which causes
    // a visible jump/pop. The local commit already has the authoritative
    // content from the SSE stream; the poll's purpose is cross-tab sync,
    // not post-stream reconciliation.
    const sinceStreamEnd = performance.now() - streamingEndedAtRef.current
    if (streamingEndedAtRef.current > 0 && sinceStreamEnd < 5000) {
      return
    }
    const since = lastCheckedTsRef.current
    try {
      const result = await checkSession(sessionId, since)
      if (result.has_new && result.last_timestamp) {
        lastCheckedTsRef.current = result.last_timestamp
        await loadNewerMessages(sessionId)
      } else if (result.last_timestamp) {
        lastCheckedTsRef.current = result.last_timestamp
      }
    } catch {
      // Silently retry next tick — transient network blips are expected
    }
  }, [activeSessionId, loadNewerMessages])

  useEffect(() => {
    // Clean up previous poll interval
    if (sessionPollRef.current) {
      clearInterval(sessionPollRef.current)
      sessionPollRef.current = null
    }
    if (!activeSessionId) return

    lastCheckedTsRef.current = Date.now() / 1000

    sessionPollRef.current = setInterval(pollActiveSession, 3000)

    return () => {
      if (sessionPollRef.current) {
        clearInterval(sessionPollRef.current)
        sessionPollRef.current = null
      }
    }
  }, [activeSessionId, pollActiveSession])

  // ── Foreground catch-up ────────────────────────────────────────────────
  // Browsers heavily throttle setInterval in hidden tabs (mobile WebViews
  // pause timers entirely), so after locking the phone or switching apps
  // the next poll tick can be minutes away and the UI sits on stale
  // content. Whenever the tab becomes visible again, immediately run one
  // message poll and refresh the conversation list.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return
      void pollActiveSession()
      void refreshSessionList()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [pollActiveSession, refreshSessionList])

  const handleSelectSession = (sessionId: string) => {
    setActiveSessionId(sessionId)
    setError(null)
    if (!messagesBySession.has(sessionId)) {
      loadMessages(sessionId)
    } else {
      requestAnimationFrame(() => onContent())
    }
    // Update URL hash with session ID fragment
    window.history.replaceState(null, "", `#session=${sessionId.slice(0, 12)}`)
  }

  /** Global-search jump: switch to the session, then scroll to + flash the message. */
  const handleSearchJump = (sessionId: string, messageId: string) => {
    handleSelectSession(sessionId)
    // Wait for the session's messages to load, then scroll + flash.
    const tryScroll = () => {
      const el = document.querySelector(`[data-message-id="${messageId}"]`)
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" })
        el.classList.add("bookmark-highlight")
        setTimeout(() => el.classList.remove("bookmark-highlight"), 2200)
      }
    }
    const wait = (attempt: number) => {
      if (attempt > 20) return
      setTimeout(() => {
        const el = document.querySelector(`[data-message-id="${messageId}"]`)
        if (el) tryScroll()
        else wait(attempt + 1)
      }, 100)
    }
    wait(0)
  }

  const handleNewSession = () => {
    setActiveSessionId(null)
    setInput("")
    setError(null)
    // Clear URL hash
    window.history.replaceState(null, "", window.location.pathname)
  }

  /** Export the active session as markdown or JSON (client-side blob). */
  const handleExport = (format: "markdown" | "json") => {
    if (!activeSessionId) return
    const msgs = messagesBySession.get(activeSessionId)
    if (!msgs || msgs.length === 0) return
    const sessionTitle = sessions.find((s) => s.session_id === activeSessionId)?.title
    const session = { session_id: activeSessionId, title: sessionTitle }
    setExportMenuOpen(false)
    if (format === "markdown") {
      const md = sessionToMarkdown(session, msgs.map((m) => ({
        role: m.role,
        content: m.content,
        created_at: new Date(m.timestamp).getTime() / 1000,
      })))
      downloadBlob(`${activeSessionId}.md`, md, "text/markdown")
    } else {
      const json = JSON.stringify(
        { session_id: activeSessionId, title: sessionTitle, messages: msgs },
        null,
        2,
      )
      downloadBlob(`${activeSessionId}.json`, json, "application/json")
    }
  }

  const handleDeleteSession = async (sessionId: string) => {
    try {
      await apiDeleteSession(sessionId)
      messagesBySession.delete(sessionId)
      if (activeSessionId === sessionId) {
        setActiveSessionId(null)
      }
      await loadSessions()
      forceUpdate()
    } catch (err) {
      console.error("Failed to delete session:", err)
    }
  }

  const handleRenameSession = useCallback(async (sessionId: string, title: string) => {
    try {
      await renameSession(sessionId, title)
      await loadSessions()
    } catch (err) {
      console.error("Failed to rename session:", err)
    }
  }, [])

  const handleTogglePin = useCallback(async (sessionId: string) => {
    try {
      await togglePinSession(sessionId)
      await loadSessions()
    } catch (err) {
      console.error("Failed to toggle pin:", err)
    }
  }, [])

  const handleToggleArchive = useCallback(async (sessionId: string) => {
    try {
      await toggleArchiveSession(sessionId)
      await loadSessions()
    } catch (err) {
      console.error("Failed to toggle archive:", err)
    }
  }, [])

  // ── Helpers ─────────────────────────────────────────────────────────────

  /** Split concatenated content at tool-call boundaries into response variants. */
  const buildVariants = useCallback((
    fullContent: string,
    thinking: string,
    interactions: ChatInteraction[],
    blocks: any[],
    boundaries: number[],
  ): ResponseVariant[] => {
    const variants: ResponseVariant[] = []
    let prev = 0
    for (const b of boundaries) {
      variants.push({
        content: fullContent.slice(prev, b),
        thinking: "",
        interactions: [],
        blocks: [],
      })
      prev = b
    }
    // Final segment after all tool calls
    variants.push({
      content: fullContent.slice(prev),
      thinking,
      interactions: interactions.filter((i: ChatInteraction) => i.kind === "tool_call"),
      blocks,
    })
    return variants
  }, [])

  const handleStreamEvent = (event: StreamEvent) => {
    const content = event.content || ""
    if (event.type === "done") {
      if (event.message_created_at) {
        streamingCursorCreatedAtRef.current = event.message_created_at
      }
    }
    // Set message_id from the first event that has one, then never
    // change it. Stable ID means the streaming placeholder and finalized
    // message share the same React key, preventing a remount flicker.
    if (event.message_id && !streamingMessageIdRef.current) {
      streamingMessageIdRef.current = event.message_id
    }

    switch (event.type) {
      case "response":
        {
          // Detect new response segment: when message_id changes, the agent
          // started a new text output.  Save current content as a variant
          // and start fresh rather than appending.
          const isNewSegment =
            streamingMessageIdRef.current &&
            event.message_id &&
            streamingMessageIdRef.current !== event.message_id
          if (isNewSegment) {
            // Strip the gateway's live streaming cursor (▉) from the
            // snapshot — it's a display artifact appended to non-final
            // edits, not content. Without this, a mid-stream system
            // notice (e.g. fallback-model switch) snapshots content
            // ending in a stray block char.
            const prevContent = streamingContentRef.current.replace(/\s*▉\s*$/, "")
            if (prevContent.trim()) {
              streamingVariantsRef.current.push({
                content: prevContent,
                thinking: streamingThinkingRef.current,
                interactions: [...streamingToolCallsRef.current],
                blocks: [...streamingBlocksRef.current],
              })
            }
            // Start a fresh *response-text* segment only. Reasoning, ordered
            // reasoning/tool blocks, and tool-call history describe the whole
            // assistant turn, so they must survive continuation boundaries.
            // Clearing them here made the live disclosure briefly show only
            // later tool calls, then discard prior reasoning altogether.
            streamingContentRef.current = content
          } else {
            streamingContentRef.current += content
          }
          // NOTE: streamingMessageIdRef.current is NOT updated here — it was
          // set once from the first event at line 692 and must stay stable so
          // the streaming placeholder's React key never changes. Changing it
          // would cause AnimatePresence to animate the old key out and the
          // new key in, making both visible simultaneously (= message split).
        }
        setStreamingDisplay(streamingContentRef.current)
        onContent()
        break
      case "replace":
        {
          streamingContentRef.current = content
        }
        setStreamingDisplay(streamingContentRef.current)
        onContent()
        break
      case "thinking":
      case "reasoning":
        streamingThinkingRef.current += content
        // Accumulate the full reasoning trace in the ref for final persistence.
        // The live display uses only the last (active) text block so frozen
        // chunks (text blocks before a tool_call) are never re-rendered.
        {
          const blocks = streamingBlocksRef.current
          if (blocks.length > 0 && blocks[blocks.length - 1].type === "text") {
            blocks[blocks.length - 1].content += content
          } else {
            blocks.push({ type: "text", content })
          }
          // Bound the live chunk only if it gets very large (no tool calls
          // for a long time). Frozen chunks are always rendered in full.
          const lastBlock = blocks[blocks.length - 1]
          let liveContent = lastBlock.content
          let truncated = false
          if (liveContent.length > 8192) {
            const cut = liveContent.length - 8192
            const nextNl = liveContent.indexOf("\n", cut)
            const start = nextNl === -1 ? cut : nextNl + 1
            liveContent = liveContent.slice(start)
            truncated = true
          }
          setStreamingThinking(liveContent)
          setStreamingReasoningTruncated(truncated)
        }
        onContent()
        break
      case "interaction":
        if (event.interaction) {
          const interaction = event.interaction
          const updated = upsertInteraction(streamingInteractionsRef.current, interaction)
          streamingInteractionsRef.current = updated
          setStreamingInteractions([...updated])
          if (interaction.kind === "tool_call") {
            streamingToolCallsRef.current = upsertInteraction(streamingToolCallsRef.current, interaction)
            setStreamingToolCalls([...streamingToolCallsRef.current])

            const blocks = streamingBlocksRef.current
            const blockIndex = blocks.findIndex(
              (block) =>
                block?.type === "tool_call" &&
                block.interaction?.id === interaction.id,
            )
            const isNewToolCall = blockIndex === -1
            if (isNewToolCall) {
              blocks.push({ type: "tool_call", interaction })
            } else {
              // Completion events reuse the same interaction id. Replace the
              // existing ordered block instead of appending a duplicate.
              blocks[blockIndex] = { type: "tool_call", interaction }
            }
            setStreamingBlocks([...blocks])

            if (isNewToolCall) {
              // Reset the live thinking chunk — the next reasoning delta will
              // create a new text block. The previous text block is now frozen
              // (immutable) and rendered from the blocks array.
              setStreamingThinking("")
              setStreamingReasoningTruncated(false)
            }
            onContent()
          }
        }
        break
      case "todos":
        if (Array.isArray(event.todos)) {
          streamingTodosRef.current = event.todos
          setStreamingTodos([...event.todos])
        }
        break
      case "status":
        // Legacy status event — no longer injected into thinking.
        // Processing/thinking indicators are now handled via system_toast.
        break
      case "system_toast":
        if (content) {
          setToast({ text: content, variant: event.variant || "info" })
        }
        break
      case "typing":
        if (!streamingThinkingRef.current) {
          setStreamingThinking("Waiting for Hermes to start responding...")
        }
        break
      case "media":
        // Structured media event from adapter — append as MEDIA: marker
        // so the frontend's parseMediaMarkers() picks it up naturally.
        // The file path is served via /api/media.
        {
          const path = (event as any).path || ""
          if (path) {
            streamingContentRef.current += `\nMEDIA:${path}`
            setStreamingDisplay(streamingContentRef.current)
            onContent()
          }
        }
        break
      case "error":
        if (content) setError(content)
        break
      case "subagent": {
        const saId = event.subagent_id || "unknown"
        const saEvent = event.subagent_event || "progress"
        const now = Date.now() / 1000
        const map = streamingSubagentsRef.current
        let run = map.get(saId)
        if (!run) {
          run = {
            id: `${event.parent_message_id || ""}:${saId}`,
            parent_message_id: event.parent_message_id || "",
            parent_session_id: event.session_id || "",
            subagent_id: saId,
            task_index: event.task_index ?? 0,
            task_count: event.task_count ?? 1,
            goal: event.goal || "",
            model: event.model || "",
            child_session_id: event.child_session_id || "",
            status: "running",
            started_at: now,
            completed_at: null,
            duration_seconds: null,
            token_usage: {},
            summary: "",
            output: "",
            thinking: "",
            timeline: [],
          }
          map.set(saId, run)
        }
        if (event.goal) run.goal = event.goal
        if (event.model) run.model = event.model
        if (event.child_session_id) run.child_session_id = event.child_session_id
        if (event.task_index != null) run.task_index = event.task_index
        if (event.task_count != null) run.task_count = event.task_count

        const saText = event.content || event.preview || ""
        if (saEvent === "start") {
          run.status = "running"
        } else if (saEvent === "thinking") {
          run.thinking += saText
          run.timeline = [...run.timeline, { kind: "thinking", text: saText.slice(0, 1200), at: now }]
        } else if (saEvent === "tool") {
          const entry: SubagentTimelineEntry = {
            kind: "tool",
            text: saText.slice(0, 1200),
            at: now,
          }
          if (event.tool_name) entry.tool = event.tool_name.slice(0, 200)
          if (event.args) entry.args = JSON.stringify(event.args).slice(0, 1000)
          run.timeline = [...run.timeline, entry]
        } else if (saEvent === "progress") {
          run.timeline = [...run.timeline, { kind: "progress", text: saText.slice(0, 1200), at: now }]
        } else if (saEvent === "text") {
          run.output += saText
        } else if (saEvent === "complete") {
          run.status = (event as any).status || "completed"
          run.completed_at = now
          run.duration_seconds = event.duration_seconds ?? null
          run.summary = event.summary || saText
          run.token_usage = {
            input_tokens: (event as any).input_tokens ?? 0,
            output_tokens: (event as any).output_tokens ?? 0,
            reasoning_tokens: (event as any).reasoning_tokens ?? 0,
            api_calls: (event as any).api_calls ?? 0,
            cost_usd: (event as any).cost_usd ?? 0,
          }
          run.timeline = [...run.timeline, { kind: "complete", text: run.summary.slice(0, 1200), at: now }]
        }
        if (run.timeline.length > 100) run.timeline = run.timeline.slice(-100)
        setStreamingSubagents([...map.values()].sort((a, b) => a.task_index - b.task_index))
        break
      }
      case "sources_update":
        if (event.sources) {
          streamingSourcesRef.current = event.sources
        }
        break
      case "done":
        // Capture final sources and token usage from the done event
        if (event.sources) {
          streamingSourcesRef.current = event.sources
        }
        if (event.token_usage) {
          streamingTokenUsageRef.current = event.token_usage
        }
        clearBanner()
        break
    }
  }

  async function resumeLiveStream(sessionId: string) {
    if (isStreamingRef.current || resumingStreamsRef.current.has(sessionId)) {
      return
    }

    resumingStreamsRef.current.add(sessionId)
    resetStreamingBuffers()
    setLoading(true)
    updateStreamingState(true)
    streamingSessionIdRef.current = sessionId

    try {
      const { attached } = await streamSession(sessionId, handleStreamEvent)
      if (!attached) {
        return
      }

      const finalContent = streamingContentRef.current
      const finalThinking = streamingThinkingRef.current
      const finalInteractions = streamingInteractionsRef.current
      const finalBlocks = streamingBlocksRef.current

      if (finalContent || finalThinking || finalInteractions.length > 0) {
        const sessionMessages = messagesBySession.get(sessionId) || []
        const assistantId = streamingMessageIdRef.current || generateMessageId()
        const alreadyPresent = sessionMessages.some((message) => message.id === assistantId)
        if (!alreadyPresent) {
          const savedVariants = streamingVariantsRef.current
          // Same dedupe as the main finalize path: a mid-stream system
          // notice snapshots cursor-suffixed content as a variant; drop
          // variants that duplicate the clean final content.
          const stripCursor = (s: string) => s.replace(/\s*▉\s*$/, "").trim()
          const finalClean = stripCursor(finalContent)
          const uniqueSaved = savedVariants.filter(
            (v) => stripCursor(v.content) !== finalClean,
          )
          const rv: ResponseVariant[] | undefined =
            uniqueSaved.length > 0
              ? [...uniqueSaved, { content: finalContent, thinking: finalThinking, interactions: [...streamingToolCallsRef.current], blocks: [...finalBlocks] }]
              : undefined
          messagesBySession.set(sessionId, [
            ...sessionMessages,
            {
              role: "assistant",
              content: finalContent,
              thinking: finalThinking,
              interactions: finalInteractions,
              todos: streamingTodosRef.current.length > 0 ? streamingTodosRef.current : undefined,
              blocks: finalBlocks,
              id: assistantId,
              timestamp: new Date().toISOString(),
              sources: streamingSourcesRef.current.length > 0 ? streamingSourcesRef.current : undefined,
              token_usage: (streamingTokenUsageRef.current?.input_tokens || streamingTokenUsageRef.current?.output_tokens)
                ? streamingTokenUsageRef.current
                : undefined,
              responseVariants: rv,
              subagents: streamingSubagentsRef.current.size > 0
                ? [...streamingSubagentsRef.current.values()].sort((a, b) => a.task_index - b.task_index)
                : undefined,
              justStreamed: true,
            },
          ])
          // Populate the page cursor so the cross-tab poll doesn't replace
          // the locally-committed message with a DB fetch (causes a flash).
          const resumeCursor: MessageCursor = {
            created_at: streamingCursorCreatedAtRef.current || Date.now() / 1000,
            id: assistantId,
          }
          const existingPageState = messagePageBySessionRef.current.get(sessionId)
          if (existingPageState) {
            existingPageState.newest = resumeCursor
          } else {
            messagePageBySessionRef.current.set(sessionId, {
              hasMoreBefore: false,
              oldest: null,
              newest: resumeCursor,
              loadingOlder: false,
            })
          }
          updateStreamingState(false)
          forceUpdate()
        }
      }

      await loadSessions()
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to resume live response"
      setError(errorMsg)
    } finally {
      resumingStreamsRef.current.delete(sessionId)
      resetStreamingBuffers()
      setLoading(false)
      updateStreamingState(false)
      clearBanner()
    }
  }

  const handleSend = useCallback(async (files: File[] = []) => {
    const text = input.trim()
    if ((!text && files.length === 0) || (loading && !isStreamingRef.current)) return

    // If the agent is currently streaming, send as a /steer command
    if (isStreamingRef.current) {
      if (!text) return

      const currentSessionId = activeSessionId
      if (!currentSessionId || currentSessionId !== streamingSessionIdRef.current) {
        // The running response belongs to another conversation (or the user
        // has switched to a fresh chat). A second concurrent stream would
        // corrupt the single streaming buffer, so block with feedback and
        // keep the typed text.
        setToast({
          text: "A response is still running in the other conversation — wait for it to finish or press Stop",
          variant: "info",
        })
        return
      }

      const steerText = `/steer ${text}`
      setInput("")

      // Add the user message to the UI immediately
      const steerMessage: ChatMessage = {
        role: "user",
        content: text,
        id: generateMessageId(),
        timestamp: new Date().toISOString(),
      }
      const existingMessages = messagesBySession.get(currentSessionId) || []
      messagesBySession.set(currentSessionId, [...existingMessages, steerMessage])
      forceUpdate()

      scrollToBottom()

      // Fire-and-forget — no new SSE stream, the existing stream continues
      await sendCommand(steerText, currentSessionId).catch((err) => {
        console.error("[STEER] sendCommand error:", err)
        setError(err instanceof Error ? err.message : "Steer failed")
      })
      return
    }

    // ── Command panel detection ──
    const lowerText = text.toLowerCase().trim()
    const panelConfig = PANEL_CONFIGS[lowerText]
    if (panelConfig) {
      setInput("")

      let currentSessionId = activeSessionId
      if (!currentSessionId) {
        currentSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        setActiveSessionId(currentSessionId)
        messagesBySession.set(currentSessionId, [])
        window.history.replaceState(null, "", `#session=${currentSessionId.slice(0, 12)}`)
      }

      const allControls = [
        ...panelConfig.controls.map((c) => ({
          ...c,
          value: `${lowerText} ${c.value}`,
        })),
        ...(panelConfig.secondary_controls || []).map((c) => ({
          ...c,
          value: `${lowerText} ${c.value}`,
        })),
      ]

      const panelInteraction: ChatInteraction = {
        id: `panel-${Date.now()}`,
        kind: "command_panel",
        title: panelConfig.title,
        content: panelConfig.content,
        controls: allControls,
        disabled: false,
      }

      const sessionMessages = messagesBySession.get(currentSessionId) || []
      messagesBySession.set(currentSessionId, [
        ...sessionMessages,
        {
          role: "assistant",
          content: "",
          interactions: [panelInteraction],
          id: generateMessageId(),
          timestamp: new Date().toISOString(),
        },
      ])
      forceUpdate()
      scrollToBottom()
      return
    }

    setLoading(true)
    setError(null)
    updateStreamingState(true)
    resetStreamingBuffers()

    const userMessage: ChatMessage = {
      role: "user",
      content: text,
      attachments: files.map((file) => ({
        name: file.name,
        type: file.type || "application/octet-stream",
        size: file.size,
        url: URL.createObjectURL(file),
      })),
      id: generateMessageId(),
      timestamp: new Date().toISOString(),
    }

    let currentSessionId = activeSessionId

    if (!currentSessionId) {
      currentSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      setActiveSessionId(currentSessionId)
      messagesBySession.set(currentSessionId, [])
      // Update URL immediately so the conversation is navigable before the response starts
      window.history.replaceState(null, "", `#session=${currentSessionId.slice(0, 12)}`)
    }
    streamingSessionIdRef.current = currentSessionId

    const existingMessages = messagesBySession.get(currentSessionId) || []
    messagesBySession.set(currentSessionId, [...existingMessages, userMessage])
    forceUpdate()
    setInput("")

    // Always scroll to bottom when user sends — don't rely on sticky state
    scrollToBottom()

    try {
      const returnedSessionId = await sendMessage(
        text,
        currentSessionId,
        handleStreamEvent,
        files,
        {
          // Auto-reconnect: when the SSE stream drops (network error,
          // phone lock, tab backgrounded), re-attach to the live
          // server-side stream. The adapter replays all events to a late
          // subscriber, so reset the streaming buffers first and the
          // replay rebuilds them from scratch — otherwise response
          // events would double-append and variants would duplicate.
          onReconnect: () => resetStreamingBuffers(),
          onReconnecting: () => setToast({ text: "Connection lost — reconnecting…", variant: "info" }),
        },
      )
      const finalSessionId = returnedSessionId || currentSessionId || ""

      // If the server assigned a different session ID, migrate all messages
      // (user + any partial state) from the temp key to the real one. Without
      // this, the user message is stranded under the temp key and the poll's
      // loadMessages fetches from the DB without it, causing the user message
      // to appear out of order (below the assistant response).
      if (finalSessionId && currentSessionId && finalSessionId !== currentSessionId) {
        const tempMessages = messagesBySession.get(currentSessionId) || []
        const realMessages = messagesBySession.get(finalSessionId) || []
        // Merge: keep real messages that aren't duplicates of temp messages
        const tempIds = new Set(tempMessages.map((m) => m.id))
        const unique = realMessages.filter((m) => !tempIds.has(m.id))
        messagesBySession.set(finalSessionId, [...tempMessages, ...unique])
        messagesBySession.delete(currentSessionId)
        // Migrate cursor state too
        const tempPageState = messagePageBySessionRef.current.get(currentSessionId)
        if (tempPageState) {
          messagePageBySessionRef.current.set(finalSessionId, tempPageState)
          messagePageBySessionRef.current.delete(currentSessionId)
        }
      }

      const finalContent = streamingContentRef.current
      const finalThinking = streamingThinkingRef.current

      if (finalContent || finalThinking || streamingInteractionsRef.current.length > 0) {
        const sessionMessages = messagesBySession.get(finalSessionId) || []
        const ttftTiming = getLastTtftTiming()

        // Build response variants from saved segments + current content as last.
        // Use the last saved variant's thinking as fallback for the final variant
        // in case streamingThinkingRef was cleared between save and finalization.
        const savedVariants = streamingVariantsRef.current
        let responseVariants: ResponseVariant[] | undefined
        if (savedVariants.length > 0) {
          // Strip the gateway's live streaming cursor from saved variants
          // and drop any variant that duplicates the final content. A
          // mid-stream system notice (e.g. fallback-model switch) arrives
          // as a new response segment, snapshotting the streamed content
          // (which still ends with ▉) as a variant — the same text that
          // then arrives as the clean final. Keeping both produces a
          // spurious < 1/2 > pager on a one-message output.
          const stripCursor = (s: string) => s.replace(/\s*▉\s*$/, "").trim()
          const finalClean = stripCursor(finalContent)
          const uniqueSaved = savedVariants.filter(
            (v) => stripCursor(v.content) !== finalClean,
          )
          if (uniqueSaved.length > 0) {
            const lastSavedThinking = uniqueSaved[uniqueSaved.length - 1].thinking
            const effectiveThinking = finalThinking || lastSavedThinking
            responseVariants = [
              ...uniqueSaved,
              {
                content: finalContent,
                thinking: effectiveThinking,
                interactions: [...streamingToolCallsRef.current],
                blocks: [...streamingBlocksRef.current],
              },
            ]
          }
        }
        const assistantMessage: ChatMessage = {
          role: "assistant",
          content: finalContent,
          thinking: finalThinking,
          interactions: streamingInteractionsRef.current,
          todos: streamingTodosRef.current.length > 0 ? streamingTodosRef.current : undefined,
          blocks: streamingBlocksRef.current,
          id: streamingMessageIdRef.current || generateMessageId(),
          timestamp: new Date().toISOString(),
          sources: streamingSourcesRef.current.length > 0 ? streamingSourcesRef.current : undefined,
          token_usage: (streamingTokenUsageRef.current?.input_tokens || streamingTokenUsageRef.current?.output_tokens)
            ? streamingTokenUsageRef.current
            : ttftTiming ? {
                total: 0,
                input: 0,
                output: 0,
                duration_ms: ttftTiming.total_duration_ms,
              } : undefined,
          responseVariants,
          subagents: streamingSubagentsRef.current.size > 0
            ? [...streamingSubagentsRef.current.values()].sort((a, b) => a.task_index - b.task_index)
            : undefined,
          justStreamed: true,
        }
        messagesBySession.set(finalSessionId, [
          ...sessionMessages,
          assistantMessage,
        ])
        // Message-count colour mode is defined in terms of completed assistant
        // responses, not keystrokes or tool calls.
        recordCompletedTurn()
        // Populate the page cursor so the cross-tab poll's loadNewerMessages
        // doesn't fall through to loadMessages (which would replace the
        // locally-committed message with a DB fetch and cause a visible flash).
        const committedCursor: MessageCursor = {
          created_at: streamingCursorCreatedAtRef.current || Date.now() / 1000,
          id: assistantMessage.id,
        }
        const existingPageState = messagePageBySessionRef.current.get(finalSessionId)
        if (existingPageState) {
          existingPageState.newest = committedCursor
        } else {
          messagePageBySessionRef.current.set(finalSessionId, {
            hasMoreBefore: false,
            oldest: null,
            newest: committedCursor,
            loadingOlder: false,
          })
        }
        // CRITICAL: Clear streaming state BEFORE forceUpdate. If we don't,
        // the streaming placeholder (id: "streaming") is still appended to
        // allDisplayMessages because isStreamingRef is still true, creating
        // a duplicate assistant message.
        updateStreamingState(false)
        setLoading(false)
        setStreamingDisplay("")
        setStreamingThinking("")
        streamingContentRef.current = ""
        streamingThinkingRef.current = ""
        streamingInteractionsRef.current = []
        streamingVariantsRef.current = []
        streamingMessageIdRef.current = ""
        setStreamingInteractions([])

        forceUpdate()
      } else {
        updateStreamingState(false)
        setLoading(false)
        setStreamingDisplay("")
        setStreamingThinking("")
        streamingContentRef.current = ""
        streamingThinkingRef.current = ""
        streamingInteractionsRef.current = []
        streamingVariantsRef.current = []
        streamingMessageIdRef.current = ""
        setStreamingInteractions([])
      }

      if (finalSessionId && finalSessionId !== currentSessionId) {
        setActiveSessionId(finalSessionId)
      }

      await loadSessions({ reset: true })

      // Update URL hash with the session ID fragment
      const sid = finalSessionId || currentSessionId
      if (sid) {
        window.history.replaceState(null, "", `#session=${sid.slice(0, 12)}`)
      }

    } catch (err: any) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to send message"
      setError(errorMsg)
    } finally {
      setLoading(false)
      updateStreamingState(false)
    }
  }, [input, loading, activeSessionId, forceUpdate, resetStreamingBuffers, recordCompletedTurn])

  const handleStop = useCallback(async () => {
    const sessionId = streamingSessionIdRef.current || activeSessionId
    if (!sessionId || !isStreamingRef.current) {
      return
    }
    await sendCommand("/stop", sessionId).catch((err) => {
      console.error("[STOP] sendCommand error:", err)
      setError(err instanceof Error ? err.message : "Stop failed")
    })
  }, [activeSessionId])

  // Session features: edit, delete, search, slash, shortcuts, bookmarks
  const [bookmarkedMessages, setBookmarkedMessages] = useState<ChatMessage[]>([])
  const [showBookmarks, setShowBookmarks] = useState(false)
  const [scrollToMessageId, setScrollToMessageId] = useState<string | null>(null)

  const handleEditMessage = useCallback((messageId: string) => {
    const msg = activeMessages.find((m) => m.id === messageId)
    if (!msg) return
    setEditingMessageId(messageId)
    setEditingContent(msg.content)
    requestAnimationFrame(() => editInputRef.current?.focus())
  }, [activeMessages])

  const handleSaveEdit = useCallback(async () => {
    if (!activeSessionId || !editingMessageId) return
    try {
      await editSessionMessage(activeSessionId, editingMessageId, editingContent)
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(
        activeSessionId,
        msgs.map((m) => (m.id === editingMessageId ? { ...m, content: editingContent } : m)),
      )
      setEditingMessageId(null)
      setEditingContent("")
      forceUpdate()
    } catch (err) {
      console.error("[Workspace] Failed to edit message:", err)
    }
  }, [activeSessionId, editingMessageId, editingContent, messagesBySession, forceUpdate])

  const handleCancelEdit = useCallback(() => {
    setEditingMessageId(null)
    setEditingContent("")
  }, [])

  const handleDeleteMessage = useCallback(async (messageId: string) => {
    if (!activeSessionId) return
    if (!confirm("Delete this message?")) return
    try {
      await deleteSessionMessage(activeSessionId, messageId)
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(
        activeSessionId,
        msgs.filter((m) => m.id !== messageId),
      )
      forceUpdate()
    } catch (err) {
      console.error("[Workspace] Failed to delete message:", err)
    }
  }, [activeSessionId, messagesBySession, forceUpdate])

  const handleBookmarkMessage = useCallback(async (messageId: string) => {
    if (!activeSessionId) return
    try {
      const bookmarked = await toggleSessionMessageBookmark(activeSessionId, messageId)
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(
        activeSessionId,
        msgs.map((m) => (m.id === messageId ? { ...m, bookmarked } : m)),
      )
      forceUpdate()
    } catch (err) {
      console.error("[Workspace] Failed to toggle bookmark:", err)
    }
  }, [activeSessionId, messagesBySession, forceUpdate])

  const handleSearchMessages = useCallback(async () => {
    if (!activeSessionId || !searchQuery.trim()) return
    setSearching(true)
    try {
      const msgs = messagesBySession.get(activeSessionId) || []
      const q = searchQuery.trim().toLowerCase()
      const results = msgs
        .filter((m) => m.content.toLowerCase().includes(q))
        .map((m) => ({ id: m.id, role: m.role, content: m.content.slice(0, 200), timestamp: m.timestamp }))
      setSearchResults(results)
    } catch {
      // ignore
    } finally {
      setSearching(false)
    }
  }, [activeSessionId, searchQuery, messagesBySession])

  const toggleSearch = useCallback(() => {
    setShowSearch((v) => !v)
    setSearchQuery("")
    setSearchResults([])
    setShowBookmarks(false)
  }, [])

  const toggleBookmarks = useCallback(async () => {
    if (showBookmarks) {
      setShowBookmarks(false)
      return
    }
    setShowBookmarks(true)
    setShowSearch(false)
    try {
      const all = await fetchSessionBookmarkedMessages()
      setBookmarkedMessages(all)
    } catch (err) {
      console.error("[Workspace] Failed to fetch bookmarks:", err)
    }
  }, [showBookmarks])

  const handleBookmarkClick = useCallback((bm: ChatMessage) => {
    const targetSessionId = (bm as any).session_id as string | undefined
    if (!targetSessionId) return
    setShowBookmarks(false)
    setScrollToMessageId(null)
    if (activeSessionId !== targetSessionId) {
      setActiveSessionId(targetSessionId)
      if (!messagesBySession.has(targetSessionId)) {
        loadMessages(targetSessionId)
      }
    }
    // Defer the scroll target until after the session switch + render
    setTimeout(() => {
      setScrollToMessageId(bm.id)
      // Clear after the highlight animation so it can be re-triggered later
      setTimeout(() => setScrollToMessageId(null), 2500)
    }, activeSessionId !== targetSessionId ? 600 : 100)
  }, [showBookmarks, activeSessionId, messagesBySession, loadMessages])

  const handleSlashInput = useCallback((value: string) => {
    setInput(value)
    if (value.startsWith("/")) {
      const cmd = value.slice(1).split(" ")[0]
      setShowSlashMenu(true)
      setSlashSearch(cmd)
    } else if (showSlashMenu) {
      setShowSlashMenu(false)
      setSlashSearch("")
    }
  }, [showSlashMenu])

  const handleSlashSelect = useCallback((command: string) => {
    setInput(command + " ")
    setShowSlashMenu(false)
    requestAnimationFrame(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".message-input textarea")
      ta?.focus()
    })
  }, [])

  // Suggestion chip clicked: fill the composer (user edits, then sends).
  // Mirrors handleSlashSelect's focus pattern so the user can type immediately.
  const handleSuggestionClick = useCallback((text: string) => {
    setInput(text)
    setShowSlashMenu(false)
    requestAnimationFrame(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".message-input textarea")
      ta?.focus()
    })
  }, [])

  // ── Keyboard shortcuts ──────────────────────────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      const isInput = tag === "INPUT" || tag === "TEXTAREA"

      if (e.key === "Escape") {
        if (showSearch) { setShowSearch(false); e.preventDefault() }
        else if (showBookmarks) { setShowBookmarks(false); e.preventDefault() }
        else if (editingMessageId) { handleCancelEdit(); e.preventDefault() }
        else if (showSlashMenu) { setShowSlashMenu(false); e.preventDefault() }
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "F") {
        e.preventDefault(); toggleSearch()
        setTimeout(() => searchInputRef.current?.focus(), 100)
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "B") {
        e.preventDefault(); toggleBookmarks()
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "E") {
        e.preventDefault()
        // Workspace has no export-to-workspace, but keep the shortcut for consistency
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "n" && !isInput) {
        e.preventDefault(); handleNewSession()
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp" && !isInput) {
        e.preventDefault()
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" })
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowDown" && !isInput) {
        e.preventDefault()
        const el = scrollContainerRef.current
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })
      }
      if (e.key === "/" && !isInput) {
        e.preventDefault(); toggleSearch()
        setTimeout(() => searchInputRef.current?.focus(), 100)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !isInput) {
        e.preventDefault()
        // Open the sidebar so the Search conversations (FTS) box is visible.
        setSidebarOpen(true)
        window.dispatchEvent(new CustomEvent("hermes:focus-sidebar-search"))
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [showSearch, showSlashMenu, showBookmarks, editingMessageId, toggleSearch, toggleBookmarks, handleCancelEdit])

  const updateInteractionEverywhere = useCallback((interaction: ChatInteraction) => {
    if (!activeSessionId) return
    streamingInteractionsRef.current = upsertInteraction(
      streamingInteractionsRef.current,
      interaction,
    )
    setStreamingInteractions([...streamingInteractionsRef.current])
    const currentMessages = messagesBySession.get(activeSessionId) || []
    messagesBySession.set(
      activeSessionId,
      currentMessages.map((message) => ({
        ...message,
        interactions: message.interactions?.some((item) => item.id === interaction.id)
          ? upsertInteraction(message.interactions, interaction)
          : message.interactions,
      })),
    )
    forceUpdate()
  }, [activeSessionId, forceUpdate, messagesBySession])

  const handleAction = useCallback(async (interactionId: string, value: string) => {
    // ── Frontend-generated panel actions ──
    if (interactionId.startsWith("panel-")) {
      const command = value
      if (!command || !activeSessionId) return

      // Intercept /usage commands — show UsagePanel instead of sending to gateway
      if (command.startsWith("/usage ")) {
        const subCmd = command.split(" ")[1]
        setUsagePanelDefaultTab(subCmd === "insights" ? "history" : "overview")
        setShowUsagePanel(true)

        // Disable the panel interaction
        updateInteractionEverywhere({
          id: interactionId,
          kind: "command_panel",
          title: "",
          content: "",
          controls: [],
          disabled: true,
          selected: command,
        } as ChatInteraction)
        return
      }

      setLoading(true)
      updateStreamingState(true)
      resetStreamingBuffers()

      // Add user message
      const userMsg: ChatMessage = {
        role: "user",
        content: command,
        id: generateMessageId(),
        timestamp: new Date().toISOString(),
      }
      const msgs = messagesBySession.get(activeSessionId) || []
      messagesBySession.set(activeSessionId, [...msgs, userMsg])
      forceUpdate()
      scrollToBottom()

      try {
        await sendMessage(command, activeSessionId, handleStreamEvent)
      } catch (err: any) {
        const errMsg = err instanceof Error ? err.message : "Command failed"
        setError(errMsg)
        updateStreamingState(false)
        setLoading(false)
        return
      }

      // Finalize assistant message from streaming buffers
      const finalContent = streamingContentRef.current
      if (finalContent || streamingThinkingRef.current || streamingInteractionsRef.current.length > 0) {
        const sessionMessages = messagesBySession.get(activeSessionId) || []
        const savedVariants = streamingVariantsRef.current
        const assistantMsg: ChatMessage = {
          role: "assistant",
          content: finalContent,
          thinking: streamingThinkingRef.current,
          interactions: streamingInteractionsRef.current,
          blocks: streamingBlocksRef.current,
          id: streamingMessageIdRef.current || generateMessageId(),
          timestamp: new Date().toISOString(),
          responseVariants: savedVariants.length > 0
            ? [...savedVariants, { content: finalContent, thinking: streamingThinkingRef.current, interactions: [...streamingToolCallsRef.current], blocks: [...streamingBlocksRef.current] }]
            : undefined,
          token_usage: getLastTtftTiming() ? {
            total: 0, input: 0, output: 0,
            duration_ms: getLastTtftTiming()!.total_duration_ms,
          } : undefined,
        }
        messagesBySession.set(activeSessionId, [...sessionMessages, assistantMsg])
      }

      updateStreamingState(false)
      setLoading(false)
      resetStreamingBuffers()
      await loadSessions()

      // Disable the panel interaction
      updateInteractionEverywhere({
        id: interactionId,
        kind: "command_panel",
        title: "",
        content: "",
        controls: [],
        disabled: true,
        selected: command,
      } as ChatInteraction)

      return
    }

    try {
      const result = await performAction(interactionId, value)
      if (result.interaction) {
        updateInteractionEverywhere(result.interaction)
      }
      if (result.message && activeSessionId) {
        const message: ChatMessage = typeof result.message === "string"
          ? {
              id: generateMessageId(),
              role: "assistant",
              content: result.message,
              timestamp: new Date().toISOString(),
            }
          : result.message
        const messages = messagesBySession.get(activeSessionId) || []
        messagesBySession.set(activeSessionId, [...messages, message])
        forceUpdate()
        await loadSessions()

        // Refresh model badge after model picker changes model
        if (result.interaction?.kind === "model_select" && result.interaction.disabled) {
          loadModelInfo(activeSessionId)
        }
      }
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to perform action"
      setError(errorMsg)
    }
  }, [activeSessionId, forceUpdate, updateInteractionEverywhere, loadModelInfo, loadSessions, resetStreamingBuffers])

  const handleArtifactSidebar = useCallback((code: string, language: string, title?: string) => {
    setSidebarArtifact((prev) =>
      prev?.code === code && prev?.language === language ? null : { code, language, title }
    )
    setArtifactView("preview")
  }, [])

  const handleSidebarCopy = useCallback(async () => {
    if (!sidebarArtifact) return
    await navigator.clipboard.writeText(sidebarArtifact.code)
    setArtifactCopied(true)
    setTimeout(() => setArtifactCopied(false), 1500)
  }, [sidebarArtifact])

  const applySidebarWidth = useCallback((n: number) => {
    const c = clampArtifactSidebarWidth(n)
    sidebarWidthRef.current = c
    setSidebarWidth(c)
  }, [])

  // Dragging the sidebar's left edge resizes it (drawer animation is disabled
  // while dragging so the panel follows the cursor 1:1).
  const startSidebarDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    setSidebarDragging(true)
    const startX = e.clientX
    const startW = sidebarWidthRef.current
    const onMove = (ev: PointerEvent) => applySidebarWidth(startW + (startX - ev.clientX))
    const onUp = () => {
      setSidebarDragging(false)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
      try {
        localStorage.setItem(ARTIFACT_SIDEBAR_WIDTH_KEY, String(sidebarWidthRef.current))
      } catch {
        /* storage unavailable — ignore */
      }
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"
  }, [applySidebarWidth])

  // Same drag-resize for the connections data panel (mirrors startSidebarDrag).
  const applyConnPanelWidth = useCallback((n: number) => {
    const c = clampConnectionsPanelWidth(n)
    connPanelWidthRef.current = c
    setConnPanelWidth(c)
  }, [])

  const startConnPanelDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    setConnPanelDragging(true)
    const startX = e.clientX
    const startW = connPanelWidthRef.current
    const onMove = (ev: PointerEvent) => applyConnPanelWidth(startW + (startX - ev.clientX))
    const onUp = () => {
      setConnPanelDragging(false)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
      try {
        localStorage.setItem(CONNECTIONS_PANEL_WIDTH_KEY, String(connPanelWidthRef.current))
      } catch {
        /* storage unavailable — ignore */
      }
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"
  }, [applyConnPanelWidth])

  // Clicking the same file pill again closes the panel (toggle behaviour,
  // matching the artifact sidebar).
  const handlePreviewFile = useCallback((file: PreviewFile) => {
    setPreviewFile((prev) => (prev?.path === file.path ? null : file))
  }, [])

  const handleLogout = () => {
    logout()
    window.location.reload()
  }

  const handleModelChange = useCallback(async (provider: string, model: string) => {
    setModelChanging(true)
    try {
      const result = await setModel(provider, model, activeSessionId || undefined)

      // Update model state from POST response
      setCurrentModel(result.model)
      setCurrentProvider(result.provider)
      setCurrentProviderLabel(result.provider_label)

      // Refresh provider list — GET /api/model now respects session overrides
      if (activeSessionId) {
        await loadModelInfo(activeSessionId)
      }
    } catch (err: any) {
      const errorMsg =
        err instanceof Error ? err.message : "Failed to switch model"
      console.error("[ModelSelector] Switch failed:", errorMsg)
      setError(errorMsg)
    } finally {
      setModelChanging(false)
    }
  }, [activeSessionId])

  // Keep the committed conversation array referentially stable during a live
  // response. Only this one standalone row changes as SSE events arrive.
  // Gated on the owner session: if the user starts a new chat or switches
  // sessions mid-stream, the placeholder stays with the conversation that
  // owns the stream instead of leaking into the one on screen.
  const streamingMessage: ChatMessage | null = ((isStreamingRef.current || loading) &&
    streamingSessionIdRef.current === activeSessionId)
    ? {
        role: "assistant" as const,
        content: streamingDisplay,
        thinking: streamingThinking,
        streaming: true,
        interactions: streamingInteractions,
        todos: streamingTodos.length > 0 ? streamingTodos : undefined,
        blocks: streamingBlocks,
        subagents: streamingSubagents.length > 0 ? streamingSubagents : undefined,
        reasoningTruncated: streamingReasoningTruncated,
        // Stable key for the streaming placeholder. MUST NOT follow
        // streamingMessageIdRef: changing identity mid-stream causes the
        // duplicate/split-message AnimatePresence bug.
        id: "streaming",
        timestamp: new Date().toISOString(),
      }
    : null

  return (
    <div className="flex h-full bg-background text-foreground">
      {/* Mobile drawer backdrop */}
      {sidebarOpen && (
        <div
          className="sidebar-backdrop md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Desktop sidebar — inline */}
      <div className="hidden md:block">
        <SessionSidebar
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelect={handleSelectSession}
          onNew={handleNewSession}
          onDelete={handleDeleteSession}
          onRename={handleRenameSession}
          onTogglePin={handleTogglePin}
          onToggleArchive={handleToggleArchive}
          onLoadMore={loadMoreSessions}
          onSearch={handleSessionSearch}
          onFtsJump={handleSearchJump}
          hasMore={sessionsHasMore}
          isLoadingMore={sessionsLoading}
          totalSessionCount={sessionTotal}
          open={sidebarOpen}
        />
      </div>

      {/* Mobile sidebar — overlay drawer */}
      <div
        className={cn(
          "sidebar-drawer-mobile md:hidden",
          sidebarOpen ? "sidebar-drawer-mobile--open" : "sidebar-drawer-mobile--closed",
        )}
      >
        <SessionSidebar
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelect={(id) => { handleSelectSession(id); setSidebarOpen(false) }}
          onNew={() => { handleNewSession(); setSidebarOpen(false) }}
          onDelete={handleDeleteSession}
          onRename={handleRenameSession}
          onTogglePin={handleTogglePin}
          onToggleArchive={handleToggleArchive}
          onLoadMore={loadMoreSessions}
          onSearch={handleSessionSearch}
          onFtsJump={(sid, mid) => { handleSearchJump(sid, mid); setSidebarOpen(false) }}
          hasMore={sessionsHasMore}
          isLoadingMore={sessionsLoading}
          totalSessionCount={sessionTotal}
          open={true}
        />
      </div>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="chat-header glass z-20 flex items-center justify-between rounded-none border-x-0 border-t-0 border-b border-border/40 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title="Toggle sidebar"
            >
              {sidebarOpen ? <PanelLeftClose className="size-4" /> : <Menu className="size-4" />}
            </Button>
            <Button variant="outline" size="sm" onClick={handleNewSession}>
              <Plus className="size-3.5" />
              <span className="new-chat-label">New chat</span>
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {activeSessionId && (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggleSearch}
                  title="Search messages (Ctrl+Shift+F)"
                  className={cn(showSearch && "text-accent-text")}
                >
                  <Search className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={toggleBookmarks}
                  title="Bookmarked messages"
                  className={cn(showBookmarks && "text-yellow-500")}
                >
                  <Star className="size-3.5" />
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setShowConnectionsPanel((v) => !v)}
              title="Connections data"
              className={cn(showConnectionsPanel && "text-accent-text")}
            >
              <Cable className="size-4" />
            </Button>
            {onToggleDesktop && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onToggleDesktop}
                title="Open remote desktop"
              >
                <Monitor className="size-4" />
              </Button>
            )}
            {onToggleActivity && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onToggleActivity}
                title="Activity and automations"
                className="relative"
              >
                <Zap className={cn("size-4", activityUnread > 0 && "text-accent-text")} />
                {activityUnread > 0 && (
                  <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary" aria-label={`${activityUnread} unread activity items`} />
                )}
              </Button>
            )}
            <div className="relative" ref={exportMenuRef}>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setExportMenuOpen((v) => !v)}
                title="Export conversation"
                aria-label="Export conversation"
                disabled={!activeSessionId}
              >
                <Download className="size-4" />
              </Button>
              {exportMenuOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setExportMenuOpen(false)} />
                  <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-44 overflow-hidden rounded-lg border border-border/70 bg-popover py-1 shadow-lg">
                    <button
                      type="button"
                      onClick={() => handleExport("markdown")}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-foreground/90 transition-colors hover:bg-accent/50"
                    >
                      <FileTextIcon className="size-3.5" /> Export Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport("json")}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-foreground/90 transition-colors hover:bg-accent/50"
                    >
                      <FileJson className="size-3.5" /> Export JSON
                    </button>
                  </div>
                </>
              )}
            </div>
            {modelLoading ? (
              <div className="h-6 w-24 animate-pulse rounded-full bg-muted/50" />
            ) : null}
            {onToggleSettings && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onToggleSettings}
                title="Settings"
              >
                <Settings className="size-4" />
              </Button>
            )}
            {user && (
              <span className="header-user-info">
                <Button variant="ghost" size="sm" onClick={handleLogout} title="Sign out">
                  <LogOut className="size-3.5" />
                  {user.username}
                </Button>
              </span>
            )}
          </div>
        </header>

        {/* ── Search Panel ──────────────────────────────────────────────── */}
        <AnimatePresence>
          {showSearch && activeSessionId && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="overflow-hidden border-b border-border/20"
            >
              <div className="mx-auto max-w-3xl px-4 py-3">
                <div className="flex items-center gap-2">
                  <Search className="size-4 text-muted-foreground shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") handleSearchMessages() }}
                    placeholder="Search messages..."
                    className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-subtle"
                  />
                  {searchQuery && (
                    <button type="button" onClick={() => { setSearchQuery(""); setSearchResults([]) }} className="text-muted-foreground hover:text-foreground" aria-label="Clear search query">
                      <X className="size-3.5" />
                    </button>
                  )}
                  <Button variant="secondary" size="xs" onClick={handleSearchMessages} disabled={searching || !searchQuery.trim()}>
                    {searching ? "Searching..." : "Search"}
                  </Button>
                  <Button variant="ghost" size="icon-xs" onClick={toggleSearch} aria-label="Close search">
                    <X className="size-3.5" />
                  </Button>
                </div>
                {searchResults.length > 0 && (
                  <div className="mt-2 space-y-1 max-h-48 overflow-y-auto">
                    {searchResults.map((r) => (
                      <div key={r.id} className="flex items-start gap-2 rounded-lg bg-card/50 px-3 py-2 text-xs">
                        <Badge variant="outline" className="shrink-0 text-[9px] uppercase">{r.role}</Badge>
                        <span className="line-clamp-2 text-muted-foreground">{r.content}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── Bookmarks View ──────────────────────────────────────────── */}
        <AnimatePresence>
          {showBookmarks && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="overflow-hidden border-b border-border/20"
            >
              <div className="mx-auto max-w-3xl px-4 py-3">
                <div className="mb-2 flex items-center gap-2">
                  <Star className="size-4 fill-yellow-500 text-yellow-500" />
                  <span className="text-xs font-medium">Bookmarked Messages</span>
                  <Button variant="ghost" size="icon-xs" onClick={toggleBookmarks} aria-label="Close bookmarks">
                    <X className="size-3.5" />
                  </Button>
                </div>
                {bookmarkedMessages.length === 0 ? (
                  <p className="text-xs text-subtle">No bookmarked messages yet.</p>
                ) : (
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {bookmarkedMessages.map((bm) => (
                      <div
                        key={bm.id}
                        className="flex items-start gap-2 rounded-lg bg-card/50 px-3 py-2 text-xs cursor-pointer transition-colors hover:bg-accent/40"
                        onClick={() => handleBookmarkClick(bm)}
                      >
                        <Star className="size-3 shrink-0 fill-yellow-500/50 text-yellow-500/50 mt-0.5" />
                        <Badge variant="outline" className="shrink-0 text-[9px] uppercase">{bm.role}</Badge>
                        <span className="line-clamp-2 text-muted-foreground">{bm.content}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <main ref={scrollContainerRef} className="scroll-container chat-messages flex-1 overflow-y-auto pb-36">
          <div className="mx-auto w-full max-w-3xl">
            {activeSessionId && (
              <>
                {loadingOlderMessages && (
                  <div className="mx-auto max-w-3xl px-4 py-3 text-center text-xs text-muted-foreground">
                    Loading earlier messages…
                  </div>
                )}
                <MessageList
                  messages={activeMessages}
                  sessionId={activeSessionId || undefined}
                  onAction={handleAction}
                  onArtifactSidebar={handleArtifactSidebar}
                  onSuggestionClick={handleSuggestionClick}
                  onPreviewFile={handlePreviewFile}
                  onEdit={handleEditMessage}
                  onDelete={handleDeleteMessage}
                  onBookmark={handleBookmarkMessage}
                  scrollToMessageId={scrollToMessageId}
                />
                {streamingMessage && (
                  <MessageList
                    messages={[streamingMessage]}
                    sessionId={activeSessionId || undefined}
                    onAction={handleAction}
                    onArtifactSidebar={handleArtifactSidebar}
                    onSuggestionClick={handleSuggestionClick}
                    onPreviewFile={handlePreviewFile}
                    onEdit={handleEditMessage}
                    onDelete={handleDeleteMessage}
                    onBookmark={handleBookmarkMessage}
                    timerStartMs={streamStartTimeMs}
                  />
                )}
                {/* ── Inline editing UI ── */}
                {editingMessageId && (
                  <div className="mx-auto max-w-3xl px-4 py-3">
                    <div className="rounded-xl border border-primary/30 bg-card p-3 shadow-sm">
                      <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <Pencil className="size-3" />
                        <span>Editing message</span>
                      </div>
                      <textarea
                        ref={editInputRef}
                        value={editingContent}
                        onChange={(e) => setEditingContent(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSaveEdit() } }}
                        className="w-full resize-none rounded-lg border border-border/50 bg-background p-2 text-sm text-foreground outline-none focus:border-primary/50"
                        rows={3}
                      />
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <Button variant="ghost" size="xs" onClick={handleCancelEdit}>Cancel</Button>
                        <Button variant="default" size="xs" onClick={handleSaveEdit}>Save</Button>
                      </div>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} className="h-4" />
              </>
            )}
          </div>

          {showBanner && activeSessionId && (
            <AnimatePresence>
              {showBanner && (
                <motion.div
                  initial={{ opacity: 0, y: 16, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 16, scale: 0.9 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="sticky bottom-6 flex justify-center"
                >
                  <button
                    type="button"
                    onClick={jumpDown}
                    className={cn(
                      "glass flex items-center gap-1.5 rounded-full px-4 py-2 text-xs",
                      "text-muted-foreground shadow-lg transition-[color,box-shadow,transform]",
                      "hover:text-foreground hover:shadow-xl hover:glow-border",
                      "active:scale-[0.96]",
                    )}
                  >
                    <ArrowDownCircle className="size-4" />
                    New messages
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </main>

        {/* ── Slash Command Menu ────────────────────────────────────────── */}
        <SlashCommandMenu
          isOpen={showSlashMenu}
          searchText={slashSearch}
          onSelect={handleSlashSelect}
          inputRef={inputContainerRef as React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>}
        />

        {/* Floating message input — sits directly over scroll content so backdrop-filter sees messages */}
        <div
          ref={inputContainerRef}
          className="message-input-container pointer-events-none absolute inset-x-0 bottom-0 top-14 z-10 flex flex-col justify-end"
        >
          {/* ── System toast (transient status notifications) ── */}
          <AnimatePresence>
            {toast && (
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.96 }}
                transition={{ duration: 0.2 }}
                className="pointer-events-auto px-4 pb-2"
              >
                <div className={cn(
                  "mx-auto max-w-3xl glass-heavy rounded-lg px-3.5 py-2.5 shadow-lg border backdrop-blur-xl flex items-center gap-2.5",
                  toast.variant === "error" ? "border-destructive/30" :
                  toast.variant === "warning" ? "border-amber-500/30" :
                  "border-primary/30"
                )}>
                  {toast.variant === "error" ? (
                    <AlertCircle className="size-4 shrink-0 text-destructive" />
                  ) : toast.variant === "warning" ? (
                    <AlertCircle className="size-4 shrink-0 text-amber-500" />
                  ) : (
                    <Info className="size-4 shrink-0 text-accent-text" />
                  )}
                  <p className="text-sm text-foreground/90">{toast.text}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {error && (
            <div className="pointer-events-auto px-4 pb-2">
              <div className="mx-auto max-w-3xl">
                <Alert variant="destructive" className="glass py-2.5 border-destructive/30 backdrop-blur-xl">
                  <AlertDescription className="flex items-center justify-between gap-3 text-sm">
                    <span>{error}</span>
                    <Button variant="ghost" size="xs" onClick={() => setError(null)}>
                      Dismiss
                    </Button>
                  </AlertDescription>
                </Alert>
              </div>
            </div>
          )}

          {/* Composer unit — hero + input centred on the home screen, input
              pinned to the bottom once a conversation is active. The input
              snaps between the two positions when the home state flips. */}
          <motion.div
            className={cn(
              "pointer-events-none flex min-h-0 flex-col items-center",
              isHome ? "flex-1 justify-center" : "justify-end",
            )}
          >
            <AnimatePresence>
              {isHome && (
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -20, transition: { duration: 0.4, ease: "easeInOut" } }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                  className="relative flex flex-col items-center px-6 pb-8 text-center"
                >
                  {/* Halo: large soft radial glow centred behind the heading */}
                  <AuroraLogo
                    variant="radial"
                    clip={false}
                    glowStyle={{
                      filter: "blur(18px)",
                      borderRadius: "50%",
                      // `closest-side` makes the mask radius the actual
                      // circular canvas radius rather than the corner
                      // distance. It becomes transparent well before that
                      // edge, leaving room for the blur at every browser zoom.
                      maskImage:
                        "radial-gradient(circle closest-side at center, black 32%, rgb(0 0 0 / 0.72) 44%, transparent 76%)",
                      WebkitMaskImage:
                        "radial-gradient(circle closest-side at center, black 32%, rgb(0 0 0 / 0.72) 44%, transparent 76%)",
                    }}
                    className="absolute left-1/2 top-1/2 size-64 -translate-x-1/2 -translate-y-1/2"
                  />
                  <h1 className="relative text-2xl font-semibold tracking-tight">How can I help?</h1>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="w-full">
              <MessageInput
                value={input}
                onChange={handleSlashInput}
                onSend={handleSend}
                loading={loading}
                isStreaming={isStreaming}
                onStop={handleStop}
                currentModel={currentModel}
                currentProvider={currentProvider}
                providers={providers}
                onModelChange={handleModelChange}
                modelChanging={modelChanging}
                modelLoading={modelLoading}
                onModelPickerOpen={() => void loadModelInfo(activeSessionId || undefined)}
                currentReasoning={currentReasoning}
                onReasoningChange={handleReasoningChange}
                reasoningChanging={reasoningChanging}
              />
            </div>
          </motion.div>
        </div>
      </div>

      <AnimatePresence>
        {sidebarArtifact && (
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: sidebarWidth }}
            exit={{ width: 0 }}
            transition={sidebarDragging ? { duration: 0 } : { type: "tween", duration: 0.3, ease: "easeInOut" }}
            className="h-full overflow-hidden"
          >
            <div
              className="relative flex h-full flex-col border-l border-border/70 bg-background"
              style={{ width: sidebarWidth }}
            >
              {/* Resize handle — left edge */}
              <div
                onPointerDown={startSidebarDrag}
                className={cn(
                  "absolute -left-1 top-0 z-10 h-full w-1.5 cursor-col-resize touch-none",
                  sidebarDragging ? "bg-primary/50" : "bg-transparent hover:bg-primary/30",
                )}
                title="Drag to resize"
              />
              <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Play className="size-4 shrink-0 text-accent-text" />
                  <span
                    className="truncate text-sm font-medium text-foreground"
                    title={sidebarArtifact.title ?? "Untitled artifact"}
                  >
                    {sidebarArtifact.title ?? "Untitled artifact"}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Tabs
                    value={artifactView}
                    onValueChange={(v) => setArtifactView(v as "preview" | "source")}
                  >
                    <TabsList className="h-8">
                      <TabsTrigger value="preview" className="h-6 px-2.5 text-xs">Preview</TabsTrigger>
                      <TabsTrigger value="source" className="h-6 px-2.5 text-xs">Source</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={handleSidebarCopy}
                      title="Copy artifact source"
                    >
                      {artifactCopied ? <Check className="size-4" /> : <Copy className="size-4" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => artifactPlayerRef.current?.requestFullscreen()}
                      title="Fullscreen preview"
                    >
                      <Maximize2 className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setSidebarArtifact(null)}
                      title="Close sidebar"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                <ArtifactErrorBoundary resetKey={`${sidebarArtifact.language}:${sidebarArtifact.code}`}>
                  <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading artifact…</div>}>
                    <ArtifactRenderer
                      ref={artifactPlayerRef}
                      code={sidebarArtifact.code}
                      language={sidebarArtifact.language}
                      view={artifactView}
                    />
                  </Suspense>
                </ArtifactErrorBoundary>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Connections data panel (right sidebar) ───────────────────── */}
      <AnimatePresence>
        {showConnectionsPanel && (
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: connPanelWidth }}
            exit={{ width: 0 }}
            transition={connPanelDragging ? { duration: 0 } : { type: "tween", duration: 0.3, ease: "easeInOut" }}
            className="h-full overflow-hidden"
          >
            <div className="relative flex h-full flex-col" style={{ width: connPanelWidth }}>
              {/* Resize handle — left edge */}
              <div
                onPointerDown={startConnPanelDrag}
                className={cn(
                  "absolute -left-1 top-0 z-10 h-full w-1.5 cursor-col-resize touch-none",
                  connPanelDragging ? "bg-primary/50" : "bg-transparent hover:bg-primary/30",
                )}
                title="Drag to resize"
              />
              <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading connections…</div>}>
                <ConnectionsDataPanel onClose={() => setShowConnectionsPanel(false)} />
              </Suspense>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {previewFile && <FilePreviewPanel file={previewFile} onClose={() => setPreviewFile(null)} />}
      </AnimatePresence>

      <AnimatePresence>
        {showUsagePanel && (
          <Suspense fallback={<div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 text-sm text-muted-foreground">Loading usage…</div>}>
            <UsagePanel
              key={usagePanelDefaultTab}
              defaultTab={usagePanelDefaultTab}
              onClose={() => setShowUsagePanel(false)}
            />
          </Suspense>
        )}
      </AnimatePresence>
    </div>
  )
}
