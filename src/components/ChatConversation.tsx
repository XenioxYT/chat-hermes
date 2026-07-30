import { useCallback, useEffect, useRef, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import {
  Bot,
  LogOut,
  Moon,
  Sun,
  Square,
  ExternalLink,
  X,
  Activity,
  SlashIcon,
  Pencil,
  AlertCircle,
  Info,
} from "lucide-react"
import { cn } from "@/lib/utils"
import MessageList from "./MessageList"
import MessageInput from "./MessageInput"
import SlashCommandMenu from "./SlashCommandMenu"
import UsagePanel from "./UsagePanel"
import { useAutoScroll } from "../hooks/useAutoScroll"
import type {
  ChatInteraction,
  ChatMessage,
  ConversationMessage,
  ResponseVariant,
  StreamEvent,
  SubagentRun,
  SubagentTimelineEntry,
} from "../api/client"
import {
  sendChatMessage,
  fetchConversationMessages,
  fetchMainConversation,
  exportConversationToWorkspace,
  performAction,
  logout,
  getStoredUser,
  fetchModelInfo,
  setModel,
  editConversationMessage,
  deleteConversationMessage,
  toggleBookmarkMessage,
  getLastTtftTiming,
} from "../api/client"
import type { ModelProvider } from "../api/client"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"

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

// ── Helpers ─────────────────────────────────────────────────────────────

const STORAGE_KEY = "webchat_conversation_id"

function generateMessageId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function upsertInteraction(
  interactions: ChatInteraction[],
  next: ChatInteraction,
): ChatInteraction[] {
  const index = interactions.findIndex((i) => i.id === next.id)
  if (index === -1) return [...interactions, next]
  return interactions.map((i, idx) => (idx === index ? next : i))
}

// ── Animation variants ──────────────────────────────────────────────────

const welcomeVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.4, ease: "easeOut" },
  },
}

// ── Chat page — single conversation ──────────────────────────────────────

export default function ChatConversation() {
  const [conversationId, setConversationId] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEY),
  )
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; variant: string } | null>(null)
  const [darkMode, setDarkMode] = useState(
    () => localStorage.getItem("webchat_theme") === "dark",
  )
  const [exporting, setExporting] = useState(false)
  // Model state
  const [currentModel, setCurrentModel] = useState("")
  const [currentProvider, setCurrentProvider] = useState("")
  const [providers, setProviders] = useState<ModelProvider[]>([])
  const [modelChanging, setModelChanging] = useState(false)
  const [modelLoading, setModelLoading] = useState(false)
  // Pending model override for first message (before conversationId exists)
  const pendingModelRef = useRef<{ provider: string; model: string } | null>(null)

  // Infinite scroll state
  const [hasMore, setHasMore] = useState(true)
  const [oldestMessageId, setOldestMessageId] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const loadingMoreRef = useRef(false)

  // Editing state
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState("")
  const editInputRef = useRef<HTMLTextAreaElement>(null)

  // Usage/token analytics overlay
  const [showUsagePanel, setShowUsagePanel] = useState(false)

  // Slash command state
  const [showSlashMenu, setShowSlashMenu] = useState(false)
  const [slashSearch, setSlashSearch] = useState("")
  const inputContainerRef = useRef<HTMLDivElement>(null)

  // Streaming state
  const streamingContentRef = useRef("")
  const streamingThinkingRef = useRef("")
  const streamingInteractionsRef = useRef<ChatInteraction[]>([])
  const streamingMessageIdRef = useRef("")
  const streamingBlocksRef = useRef<any[]>([])
  const streamingModelRef = useRef("")
  // ── Subagent streaming state ──
  const streamingSubagentsRef = useRef<Map<string, SubagentRun>>(new Map())
  const [streamingSubagents, setStreamingSubagents] = useState<SubagentRun[]>([])
  const [streamingDisplay, setStreamingDisplay] = useState("")
  const [streamingThinking, setStreamingThinking] = useState("")
  const [streamingInteractions, setStreamingInteractions] = useState<
    ChatInteraction[]
  >([])
  const [streamingBlocks, setStreamingBlocks] = useState<any[]>([])
  // Streaming variants: track content at each response-boundary.
  // When a new response event arrives with a different message_id, the
  // current content is saved as a variant and the display starts fresh.
  const streamingVariantsRef = useRef<ResponseVariant[]>([])
  const streamingToolCallsRef = useRef<ChatInteraction[]>([])
  const [streamingToolCalls, setStreamingToolCalls] = useState<
    ChatInteraction[]
  >([])
  const [isStreaming, setIsStreaming] = useState(false)
  const isStreamingRef = useRef(false)
  const updateStreamingState = useCallback((val: boolean) => {
    isStreamingRef.current = val
    setIsStreaming(val)
  }, [])

  const {
    scrollRef,
    showBanner,
    onContent,
    clearBanner,
    jumpDown,
    scrollToBottom,
  } = useAutoScroll()

  const [user, setUser] = useState(getStoredUser)
  const [, setRenderKey] = useState(0)
  const forceUpdate = useCallback(() => setRenderKey((k) => k + 1), [])

  const resetStreamingBuffers = useCallback(() => {
    streamingContentRef.current = ""
    streamingThinkingRef.current = ""
    streamingInteractionsRef.current = []
    streamingToolCallsRef.current = []
    streamingBlocksRef.current = []
    streamingVariantsRef.current = []
    streamingMessageIdRef.current = ""
    streamingModelRef.current = ""
    streamingSubagentsRef.current = new Map()
    setStreamingSubagents([])
    setStreamingDisplay("")
    setStreamingThinking("")
    setStreamingInteractions([])
    setStreamingToolCalls([])
    setStreamingBlocks([])
  }, [])

  // ── Toast auto-dismiss ──────────────────────────────────────────────
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  // On mount: load model info, then try to restore or create main conversation
  useEffect(() => {
    loadModelInfo()
    if (conversationId) {
      loadConversationMessages(conversationId, { limit: 50 })
    } else {
      // No saved conversation — get or create the main one
      fetchMainConversation()
        .then((res) => {
          const convId = res.conversation_id
          setConversationId(convId)
          localStorage.setItem(STORAGE_KEY, convId)
          loadConversationMessages(convId, { limit: 50 })
        })
        .catch((err) => {
          console.error("[Chat] Failed to get main conversation:", err)
        })
    }
  }, [])

  // Poll for pending messages when conversation loads but last message
  // is from the user (assistant response may still be arriving via the
  // background _finalize_stream_state task that survived an SSE disconnect).
  const pollCountRef = useRef(0)
  useEffect(() => {
    if (!conversationId) return
    if (messages.length === 0) return
    const last = messages[messages.length - 1]
    if (last.role !== "user") return
    // Last message is unanswered — poll for up to ~8 seconds
    pollCountRef.current = 0
    const interval = setInterval(async () => {
      pollCountRef.current++
      if (pollCountRef.current > 4) {
        clearInterval(interval)
        return
      }
      try {
        const fresh = await fetchConversationMessages(conversationId!)
        if (fresh.messages.length > messages.length) {
          setMessages(fresh.messages)
          requestAnimationFrame(() => onContent())
          clearInterval(interval)
        }
      } catch {
        // ignore poll errors
      }
    }, 2000)
    return () => clearInterval(interval)
  }, [conversationId, messages.length])

  // ── Slash command: detect / at input start ──────────────────────────────
  const handleInputChange = useCallback((value: string) => {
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
    // Focus the input
    requestAnimationFrame(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(".message-input textarea")
      ta?.focus()
    })
  }, [])

  // ── Theme sync ──────────────────────────────────────────────────────────
  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode)
    localStorage.setItem("webchat_theme", darkMode ? "dark" : "light")
  }, [darkMode])

  const loadModelInfo = async () => {
    try {
      setModelLoading(true)
      const info = await fetchModelInfo()
      setCurrentModel(info.current_model)
      setCurrentProvider(info.current_provider)
      setProviders(info.providers)
    } catch (err) {
      console.error("[Chat] Failed to load model info:", err)
    } finally {
      setModelLoading(false)
    }
  }

  const loadConversationMessages = async (
    convId: string,
    options?: { limit?: number; before?: string; append?: boolean },
  ) => {
    try {
      const { messages: msgs, has_more } = await fetchConversationMessages(
        convId,
        options?.limit,
        options?.before,
      )
      if (options?.append && options?.before) {
        // Prepend older messages
        setMessages((prev) => [...msgs, ...prev])
      } else {
        setMessages(msgs)
      }
      setHasMore(has_more !== false)
      if (msgs.length > 0) {
        setOldestMessageId(msgs[0].id)
      }
      requestAnimationFrame(() => onContent())
    } catch (err) {
      console.error("[Chat] Failed to load messages:", err)
    }
  }

  // ── Infinite scroll: load older messages ──────────────────────────────
  const loadOlderMessages = useCallback(async () => {
    if (!conversationId || loadingMoreRef.current || !hasMore || !oldestMessageId) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const { messages: msgs, has_more: more } = await fetchConversationMessages(
        conversationId,
        50,
        oldestMessageId,
      )
      if (msgs.length > 0) {
        setMessages((prev) => [...msgs, ...prev])
        setOldestMessageId(msgs[0].id)
      }
      setHasMore(more !== false && msgs.length === 50)
    } catch (err) {
      console.error("[Chat] Failed to load older messages:", err)
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [conversationId, hasMore, oldestMessageId])

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget
      // Load older messages when scrolled near the top
      if (el.scrollTop < 150 && !loadingMoreRef.current && hasMore && oldestMessageId) {
        // Save scroll height before loading
        const prevScrollHeight = el.scrollHeight
        loadOlderMessages().then(() => {
          // Restore scroll position after prepending
          requestAnimationFrame(() => {
            el.scrollTop = el.scrollHeight - prevScrollHeight
          })
        })
      }
    },
    [hasMore, oldestMessageId, loadOlderMessages],
  )

  // ── Message actions: edit, delete, bookmark ────────────────────────────
  const handleEditMessage = useCallback((messageId: string) => {
    const msg = messages.find((m) => m.id === messageId)
    if (!msg) return
    setEditingMessageId(messageId)
    setEditingContent(msg.content)
    // Focus the edit input after render
    requestAnimationFrame(() => {
      editInputRef.current?.focus()
    })
  }, [messages])

  const handleSaveEdit = useCallback(async () => {
    if (!conversationId || !editingMessageId) return
    try {
      await editConversationMessage(conversationId, editingMessageId, editingContent)
      setMessages((prev) =>
        prev.map((m) => (m.id === editingMessageId ? { ...m, content: editingContent } : m)),
      )
      setEditingMessageId(null)
      setEditingContent("")
    } catch (err) {
      console.error("[Chat] Failed to edit message:", err)
    }
  }, [conversationId, editingMessageId, editingContent])

  const handleCancelEdit = useCallback(() => {
    setEditingMessageId(null)
    setEditingContent("")
  }, [])

  const handleDeleteMessage = useCallback(async (messageId: string) => {
    if (!conversationId) return
    if (!confirm("Delete this message?")) return
    try {
      await deleteConversationMessage(conversationId, messageId)
      setMessages((prev) => prev.filter((m) => m.id !== messageId))
    } catch (err) {
      console.error("[Chat] Failed to delete message:", err)
    }
  }, [conversationId])

  const handleBookmarkMessage = useCallback(async (messageId: string) => {
    if (!conversationId) return
    try {
      const bookmarked = await toggleBookmarkMessage(conversationId, messageId)
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, bookmarked } : m)),
      )
    } catch (err) {
      console.error("[Chat] Failed to toggle bookmark:", err)
    }
  }, [conversationId])

  const handleExport = async () => {
    if (!conversationId) return
    setExporting(true)
    try {
      const sessionId = await exportConversationToWorkspace(conversationId)
      window.dispatchEvent(
        new CustomEvent("workspace-open", { detail: { sessionId } }),
      )
    } catch (err: any) {
      setError(err instanceof Error ? err.message : "Export failed")
    } finally {
      setExporting(false)
    }
  }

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
    variants.push({
      content: fullContent.slice(prev),
      thinking,
      interactions: interactions.filter((i: ChatInteraction) => i.kind === "tool_call"),
      blocks,
    })
    return variants
  }, [])

  const handleStreamEvent = useCallback(
    (event: StreamEvent) => {
      const content = event.content || ""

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
              const prevContent = streamingContentRef.current
              if (prevContent.trim()) {
                streamingVariantsRef.current.push({
                  content: prevContent,
                  thinking: streamingThinkingRef.current,
                  interactions: [...streamingToolCallsRef.current],
                  blocks: [...streamingBlocksRef.current],
                })
              }
              streamingContentRef.current = content
              // NOTE: Do NOT reset streamingBlocksRef or streamingToolCallsRef
              // here. Reasoning (thinking text + tool-call bubbles) spans the
              // entire turn and must not be truncated to the last segment.
              // Only the content buffer is reset for variant splitting.
            } else {
              streamingContentRef.current += content
            }
            // NOTE: streamingMessageIdRef.current is NOT updated here — same
            // fix as ChatPage.tsx. See ChatPage.tsx line 731 for full rationale.
            // streamingMessageIdRef.current = event.message_id || streamingMessageIdRef.current
            console.log(
              `[SSE RESP] ${isNewSegment ? "NEW" : "APPEND"} prev=${streamingContentRef.current.length - content.length} added=${content.length} new=${streamingContentRef.current.length} msg_id=${(event.message_id || "-").slice(-12)}`,
            )
          }
          setStreamingDisplay(streamingContentRef.current)
          onContent()
          break
        case "replace":
          {
            const prevLen = streamingContentRef.current.length
            streamingContentRef.current = content
            console.log(
              `[SSE REPL] SET    prev=${prevLen} new=${content.length} final=${event.final} msg_id=${(event.message_id || "-").slice(-12)}`,
            )
          }
          setStreamingDisplay(streamingContentRef.current)
          onContent()
          break
        case "thinking":
        case "reasoning":
          {
            const wasEmpty = !streamingThinkingRef.current
            streamingThinkingRef.current += content
            if (wasEmpty && content.trim()) {
              console.log(`[SSE THNK] FIRST chunk len=${content.length} total=${streamingThinkingRef.current.length}`)
            }
          }
          setStreamingThinking(streamingThinkingRef.current)
          {
            const blocks = streamingBlocksRef.current
            if (
              blocks.length > 0 &&
              blocks[blocks.length - 1].type === "text"
            ) {
              blocks[blocks.length - 1].content += content
            } else {
              blocks.push({ type: "text", content })
            }
            setStreamingBlocks([...blocks])
          }
          onContent()
          break
        case "interaction":
          if (event.interaction) {
            const updated = upsertInteraction(
              streamingInteractionsRef.current,
              event.interaction,
            )
            streamingInteractionsRef.current = updated
            setStreamingInteractions([...updated])
            if (event.interaction.kind === "tool_call") {
              streamingToolCallsRef.current = upsertInteraction(
                streamingToolCallsRef.current,
                event.interaction,
              )
              setStreamingToolCalls([...streamingToolCallsRef.current])
              streamingBlocksRef.current.push({
                type: "tool_call",
                interaction: event.interaction,
              })
              setStreamingBlocks([...streamingBlocksRef.current])
              onContent()
            }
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
        case "media": {
          const path = (event as any).path || ""
          if (path) {
            streamingContentRef.current += `\nMEDIA:${path}`
            setStreamingDisplay(streamingContentRef.current)
            onContent()
          }
          break
        }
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
          // Update identity fields if provided
          if (event.goal) run.goal = event.goal
          if (event.model) run.model = event.model
          if (event.child_session_id) run.child_session_id = event.child_session_id
          if (event.task_index != null) run.task_index = event.task_index
          if (event.task_count != null) run.task_count = event.task_count

          const text = event.content || event.preview || ""
          if (saEvent === "start") {
            run.status = "running"
          } else if (saEvent === "thinking") {
            run.thinking += text
            run.timeline = [...run.timeline, { kind: "thinking", text: text.slice(0, 1200), at: now }]
          } else if (saEvent === "tool") {
            const entry: SubagentTimelineEntry = {
              kind: "tool",
              text: text.slice(0, 1200),
              at: now,
            }
            if (event.tool_name) entry.tool = event.tool_name.slice(0, 200)
            if (event.args) entry.args = JSON.stringify(event.args).slice(0, 1000)
            run.timeline = [...run.timeline, entry]
          } else if (saEvent === "progress") {
            run.timeline = [...run.timeline, { kind: "progress", text: text.slice(0, 1200), at: now }]
          } else if (saEvent === "text") {
            run.output += text
          } else if (saEvent === "complete") {
            run.status = event.status || "completed"
            run.completed_at = now
            run.duration_seconds = event.duration_seconds ?? null
            run.summary = event.summary || text
            run.token_usage = {
              input_tokens: event.input_tokens ?? 0,
              output_tokens: event.output_tokens ?? 0,
              reasoning_tokens: event.reasoning_tokens ?? 0,
              api_calls: event.api_calls ?? 0,
              cost_usd: event.cost_usd ?? 0,
            }
            run.timeline = [...run.timeline, { kind: "complete", text: run.summary.slice(0, 1200), at: now }]
          }
          if (run.timeline.length > 100) run.timeline = run.timeline.slice(-100)
          setStreamingSubagents([...map.values()].sort((a, b) => a.task_index - b.task_index))
          break
        }
        case "done":
          if (event.model) streamingModelRef.current = event.model
          clearBanner()
          break
      }
    },
    [onContent, clearBanner],
  )

  const handleSend = useCallback(
    async (files: File[] = []) => {
      const text = input.trim()
      if ((!text && files.length === 0) || (loading && !isStreamingRef.current))
        return

      // If streaming, send as steer
      if (isStreamingRef.current) {
        if (!text) return
        if (!conversationId) return

        const steerMsg: ConversationMessage = {
          role: "user",
          content: text,
          id: generateMessageId(),
          timestamp: new Date().toISOString(),
        }
        setMessages((prev) => [...prev, steerMsg])
        setInput("")
        scrollToBottom()

        try {
          await sendChatMessage(conversationId, `/steer ${text}`)
        } catch (err: any) {
          setError(err instanceof Error ? err.message : "Steer failed")
        }
        return
      }

      // ── Command panel detection ──
      const lowerText = text.toLowerCase().trim()
      const panelConfig = PANEL_CONFIGS[lowerText]
      if (panelConfig) {
        setInput("")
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
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: "",
            interactions: [panelInteraction],
            id: generateMessageId(),
            timestamp: new Date().toISOString(),
          } as ConversationMessage,
        ])
        scrollToBottom()
        return
      }

      setLoading(true)
      setError(null)
      updateStreamingState(true)
      resetStreamingBuffers()

      const userMessage: ConversationMessage = {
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

      setMessages((prev) => [...prev, userMessage])
      setInput("")
      scrollToBottom()

      try {
        const returnedConvId = await sendChatMessage(
          conversationId || undefined,
          text,
          handleStreamEvent,
          files,
        )

        const finalConvId = returnedConvId || conversationId || ""
        const finalContent = streamingContentRef.current
        const finalThinking = streamingThinkingRef.current
        const finalInteractions = streamingInteractionsRef.current
        const finalBlocks = streamingBlocksRef.current

        console.log(
          `[SSE FINAL] content_len=${finalContent.length} thinking_len=${finalThinking.length} interactions=${finalInteractions.length} saved_variants=${streamingVariantsRef.current.length} preview=«${finalContent.slice(0, 120).replace(/\n/g, "\\n")}»`,
        )

        if (finalContent || finalThinking || finalInteractions.length > 0 || streamingSubagentsRef.current.size > 0) {
          const ttftTiming = getLastTtftTiming()
          // Build response variants from saved segments + current content as last.
          // Use the last saved variant's thinking as fallback for the final variant
          // in case streamingThinkingRef was cleared between save and finalization.
          const savedVariants = streamingVariantsRef.current
          let responseVariants: ResponseVariant[] | undefined
          if (savedVariants.length > 0) {
            const lastSavedThinking = savedVariants[savedVariants.length - 1].thinking
            const effectiveThinking = finalThinking || lastSavedThinking
            responseVariants = [
              ...savedVariants,
              {
                content: finalContent,
                thinking: effectiveThinking,
                interactions: [...streamingToolCallsRef.current],
                blocks: [...finalBlocks],
              },
            ]
          }
          if (responseVariants) {
            console.log(
              `[SSE VARS] ${responseVariants.length} variants: sizes=${responseVariants.map(v => v.content.length).join(",")}`,
            )
          }
          const assistantMessage: ConversationMessage = {
            role: "assistant",
            content: finalContent,
            thinking: finalThinking,
            interactions: finalInteractions,
            blocks: finalBlocks,
            responseVariants,
            subagents: streamingSubagentsRef.current.size > 0
              ? [...streamingSubagentsRef.current.values()].sort((a, b) => a.task_index - b.task_index)
              : undefined,
            id: streamingMessageIdRef.current || generateMessageId(),
            timestamp: new Date().toISOString(),
            model: streamingModelRef.current || undefined,
            token_usage: ttftTiming ? {
              total: 0,
              input: 0,
              output: 0,
              duration_ms: ttftTiming.total_duration_ms,
            } : undefined,
          }
          setMessages((prev) => [...prev, assistantMessage])
        }

        updateStreamingState(false)
        setLoading(false)
        resetStreamingBuffers()

        // Persist the conversation ID for next load
        if (finalConvId) {
          setConversationId(finalConvId)
          localStorage.setItem(STORAGE_KEY, finalConvId)

          // Apply pending model override now that we have a conversation ID
          if (pendingModelRef.current) {
            const pm = pendingModelRef.current
            setModel(pm.provider, pm.model, `chat-${finalConvId}`)
              .then((r) => {
                setCurrentModel(r.model)
                setCurrentProvider(r.provider)
              })
              .catch(() => {})
            pendingModelRef.current = null
          }
        }
      } catch (err: any) {
        const errorMsg =
          err instanceof Error ? err.message : "Failed to send message"
        setError(errorMsg)
        updateStreamingState(false)
        setLoading(false)
        resetStreamingBuffers()
      }
    },
    [
      input,
      loading,
      conversationId,
      handleStreamEvent,
      resetStreamingBuffers,
      scrollToBottom,
      updateStreamingState,
    ],
  )

  const handleStop = useCallback(async () => {
    if (!conversationId || !isStreamingRef.current) return
    try {
      await sendChatMessage(conversationId, "/stop")
    } catch {
      // ignore
    }
  }, [conversationId])

  const handleAction = useCallback(
    async (interactionId: string, value: string) => {
      try {
        const result = await performAction(interactionId, value)
        if (result.interaction) {
          setMessages((prev) =>
            prev.map((msg) => ({
              ...msg,
              interactions: msg.interactions?.some(
                (i) => i.id === result.interaction!.id,
              )
                ? msg.interactions.map((i) =>
                    i.id === result.interaction!.id ? result.interaction! : i,
                  )
                : msg.interactions,
            })),
          )
          forceUpdate()
        }
        if (result.message) {
          const msg: ChatMessage =
            typeof result.message === "string"
              ? {
                  id: generateMessageId(),
                  role: "assistant",
                  content: result.message,
                  timestamp: new Date().toISOString(),
                }
              : result.message
          setMessages((prev) => [
            ...prev,
            { ...msg, role: msg.role as ConversationMessage["role"] },
          ])
          forceUpdate()
        }
        if (
          result.interaction?.kind === "model_select" &&
          result.interaction.disabled
        ) {
          loadModelInfo()
        }
      } catch (err) {
        console.error("[Chat] Action failed:", err)
      }
    },
    [forceUpdate],
  )

  const handleLogout = () => {
    logout()
    window.location.reload()
  }

  const handleModelChange = useCallback(
    async (provider: string, model: string) => {
      setModelChanging(true)
      try {
        // Use conversationId as session key so the override is stored against
        // the correct session_key for Chat mode (which uses chat-{convId})
        const sessionKey = conversationId ? `chat-${conversationId}` : undefined
        const result = await setModel(provider, model, sessionKey)
        setCurrentModel(result.model)
        setCurrentProvider(result.provider)
        // If no conversationId yet, store as pending override for first message
        if (!conversationId) {
          pendingModelRef.current = { provider, model }
        }
      } catch (err: any) {
        setError(
          err instanceof Error ? err.message : "Failed to switch model",
        )
      } finally {
        setModelChanging(false)
      }
    },
    [conversationId],
  )

  // Build display messages (history + streaming placeholder)
  const allDisplayMessages: ChatMessage[] = [
    ...messages.map((m) => ({
      ...m,
      streaming: false,
    })),
  ]
  if (isStreaming || loading) {
    allDisplayMessages.push({
      role: "assistant" as const,
      content: streamingDisplay,
      thinking: streamingThinking,
      streaming: true,
      interactions: streamingInteractions,
      blocks: streamingBlocks,
      subagents: streamingSubagents.length > 0 ? streamingSubagents : undefined,
      id: streamingMessageIdRef.current || "streaming",
      timestamp: new Date().toISOString(),
    })
  }

  return (
    <div className="flex h-full bg-background text-foreground">
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* ── Header ────────────────────────────────────────────────── */}
        <header className="chat-header glass z-20 flex items-center justify-between rounded-none border-x-0 border-t-0 border-b border-border/40 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-2 text-xs text-muted-foreground/60">
              <Bot className="size-4 text-primary/60" />
              <span>Chat</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {conversationId && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleExport}
                  disabled={exporting || isStreaming}
                  className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                  title="Export to Workspace (Ctrl+Shift+E)"
                >
                  <ExternalLink className="size-3.5" />
                  <span className="hidden sm:inline">
                    {exporting ? "Exporting..." : "Export"}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setShowUsagePanel(true)}
                  title="Usage statistics"
                  className={cn(showUsagePanel && "text-primary")}
                >
                  <Activity className="size-3.5" />
                </Button>
              </>
            )}

            {modelLoading ? (
              <div className="h-6 w-24 animate-pulse rounded-full bg-muted/50" />
            ) : (
              <Badge
                variant="outline"
                className="desktop-badge hidden border-border/70 bg-card text-xs text-muted-foreground sm:inline-flex"
              >
                Chat
              </Badge>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setDarkMode((value) => !value)}
              title="Toggle theme"
            >
              {darkMode ? (
                <Sun className="size-4" />
              ) : (
                <Moon className="size-4" />
              )}
            </Button>
            {user && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleLogout}
                title="Sign out"
              >
                <LogOut className="size-3.5" />
                {user.username}
              </Button>
            )}
          </div>
        </header>

        {/* ── Messages ──────────────────────────────────────────────── */}
        <main
          ref={scrollRef}
          onScroll={handleScroll}
          className="scroll-container chat-messages flex-1 overflow-y-auto pb-36"
        >
          <div className="mx-auto w-full max-w-3xl">
            {/* Loading more indicator */}
            {loadingMore && (
              <div className="flex items-center justify-center py-4">
                <div className="size-5 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
              </div>
            )}

            {messages.length === 0 && !loading && (
              <motion.div
                variants={welcomeVariants}
                initial="hidden"
                animate="visible"
                className="flex flex-col items-center justify-center px-6 py-32 text-center"
              >
                <motion.div
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{
                    delay: 0.1,
                    type: "spring",
                    stiffness: 200,
                  }}
                  className="mb-5 flex size-16 items-center justify-center rounded-3xl border border-border/60 bg-card shadow-sm"
                >
                  <Bot className="size-7 text-primary" />
                </motion.div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  Hermes Chat
                </h1>
                <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground/80">
                  Ask your agent anything. Sessions time out naturally, but
                  your history is always here.
                </p>
              </motion.div>
            )}

            {messages.length > 0 && (
              <>
                <MessageList
                  messages={allDisplayMessages}
                  onAction={handleAction}
                  onEdit={handleEditMessage}
                  onDelete={handleDeleteMessage}
                  onBookmark={handleBookmarkMessage}
                />
                <div className="h-4" />
              </>
            )}

            {/* ── Inline editing UI ──────────────────────────────────── */}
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
                    <Button variant="ghost" size="xs" onClick={handleCancelEdit}>
                      Cancel
                    </Button>
                    <Button variant="default" size="xs" onClick={handleSaveEdit}>
                      Save
                    </Button>
                  </div>
                </div>
              </div>
            )}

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
                      "text-muted-foreground shadow-lg transition-all",
                      "hover:text-foreground hover:shadow-xl hover:glow-border",
                      "active:scale-95",
                    )}
                  >
                    New messages ↓
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </main>

        {/* ── Slash Command Menu ────────────────────────────────────────── */}
        <SlashCommandMenu
          isOpen={showSlashMenu}
          searchText={slashSearch}
          onSelect={handleSlashSelect}
          inputRef={inputContainerRef as React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>}
        />

        {/* ── Input ──────────────────────────────────────────────────── */}
        <div ref={inputContainerRef} className="message-input-container pointer-events-none absolute bottom-0 left-0 right-0 z-10">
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
                    <Info className="size-4 shrink-0 text-primary" />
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
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setError(null)}
                    >
                      Dismiss
                    </Button>
                  </AlertDescription>
                </Alert>
              </div>
            </div>
          )}

          <MessageInput
            value={input}
            onChange={handleInputChange}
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
            modelsReady={!modelLoading && !!currentModel}
          />
        </div>
      </div>

      {/* Usage Panel Overlay */}
      <AnimatePresence>
        {showUsagePanel && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
            onClick={() => setShowUsagePanel(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="relative mx-4 w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border border-border/40 bg-card p-5 shadow-2xl backdrop-blur-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setShowUsagePanel(false)}
                className="absolute right-3 top-3 flex size-7 items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" />
              </button>
              <UsagePanel onClose={() => setShowUsagePanel(false)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
