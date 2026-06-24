import { useCallback, useEffect, useRef, useState } from "react"
import { motion } from "framer-motion"
import { Bot, LogOut, Moon, Sun } from "lucide-react"
import MessageList from "./MessageList"
import MessageInput from "./MessageInput"
import { useAutoScroll } from "../hooks/useAutoScroll"
import type { ChatMessage, Session, StreamEvent } from "../api/client"
import {
  fetchSessions,
  fetchMessages,
  checkSession,
  sendMessage,
  streamSession,
  logout,
  getStoredUser,
} from "../api/client"
import { Button } from "@/components/ui/button"

const AGENT_SESSION = "agent:main"
const POLL_INTERVAL = 3000

export default function AgentPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [darkMode, setDarkMode] = useState(
    () => localStorage.getItem("webchat_theme") === "dark",
  )
  const [user, setUser] = useState(getStoredUser)

  // Streaming state
  const streamingContentRef = useRef("")
  const streamingThinkingRef = useRef("")
  const streamingMessageIdRef = useRef("")
  const [streamingDisplay, setStreamingDisplay] = useState("")
  const [streamingThinking, setStreamingThinking] = useState("")
  const [isStreaming, setIsStreaming] = useState(false)
  const isStreamingRef = useRef(false)
  const lastCheckedTsRef = useRef(0)
  const sessionPollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const { scrollRef, showBanner, onContent, clearBanner, jumpDown, scrollToBottom } = useAutoScroll()

  const updateStreamingState = useCallback((val: boolean) => {
    isStreamingRef.current = val
    setIsStreaming(val)
  }, [])

  const resetStreamingBuffers = useCallback(() => {
    streamingContentRef.current = ""
    streamingThinkingRef.current = ""
    streamingMessageIdRef.current = ""
    setStreamingDisplay("")
    setStreamingThinking("")
  }, [])

  // Load agent:main messages on mount
  useEffect(() => {
    loadMessages()
  }, [])

  // Cross-tab polling for new agent messages
  useEffect(() => {
    lastCheckedTsRef.current = Date.now() / 1000
    sessionPollRef.current = setInterval(async () => {
      if (isStreamingRef.current) return
      const since = lastCheckedTsRef.current
      try {
        const result = await checkSession(AGENT_SESSION, since)
        if (result.has_new && result.last_timestamp) {
          lastCheckedTsRef.current = result.last_timestamp
          await loadMessages()
        } else if (result.last_timestamp) {
          lastCheckedTsRef.current = result.last_timestamp
        }
      } catch {
        // retry next tick
      }
    }, POLL_INTERVAL)
    return () => {
      if (sessionPollRef.current) clearInterval(sessionPollRef.current)
    }
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode)
    localStorage.setItem("webchat_theme", darkMode ? "dark" : "light")
  }, [darkMode])

  const loadMessages = async () => {
    try {
      const msgs = await fetchMessages(AGENT_SESSION)
      setMessages(msgs)
      requestAnimationFrame(() => onContent())
    } catch (err) {
      console.error("Failed to load agent messages:", err)
    }
  }

  const handleStreamEvent = useCallback((event: StreamEvent) => {
    const content = event.content || ""
    if (event.message_id && !streamingMessageIdRef.current) {
      streamingMessageIdRef.current = event.message_id
    }
    switch (event.type) {
      case "response":
        streamingContentRef.current += content
        setStreamingDisplay(streamingContentRef.current)
        onContent()
        break
      case "replace":
        streamingContentRef.current = content
        setStreamingDisplay(streamingContentRef.current)
        onContent()
        break
      case "thinking":
      case "reasoning":
        streamingThinkingRef.current += content
        setStreamingThinking(streamingThinkingRef.current)
        onContent()
        break
      case "typing":
        if (!streamingThinkingRef.current) {
          setStreamingThinking("Hermes is thinking...")
        }
        break
      case "error":
        if (content) setError(content)
        break
      case "done":
        clearBanner()
        break
    }
  }, [onContent, clearBanner])

  const handleSend = async (files: File[] = []) => {
    const text = input.trim()
    if ((!text && files.length === 0) || loading) return

    setInput("")
    setLoading(true)
    setError(null)
    resetStreamingBuffers()
    updateStreamingState(true)

    // Add user message
    const userMsg: ChatMessage = {
      role: "user",
      content: text,
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, userMsg])
    scrollToBottom()

    try {
      const sessionId = await sendMessage(text, AGENT_SESSION, handleStreamEvent, files)

      const finalContent = streamingContentRef.current
      const finalThinking = streamingThinkingRef.current

      if (finalContent || finalThinking) {
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: finalContent,
            thinking: finalThinking,
            id: streamingMessageIdRef.current || `msg-${Date.now()}`,
            timestamp: new Date().toISOString(),
          },
        ])
      }

      await loadMessages()
    } catch (err: any) {
      setError(err instanceof Error ? err.message : "Send failed")
    } finally {
      resetStreamingBuffers()
      setLoading(false)
      updateStreamingState(false)
      clearBanner()
    }
  }

  // Display messages + streaming placeholder
  const allDisplayMessages: ChatMessage[] = [
    ...messages,
    ...(isStreaming && streamingDisplay
      ? [
          {
            role: "assistant" as const,
            content: streamingDisplay,
            thinking: streamingThinking,
            streaming: true,
            id: streamingMessageIdRef.current || "streaming",
            timestamp: new Date().toISOString(),
          },
        ]
      : []),
  ]

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border/40 bg-card/30 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-primary" />
          <span className="text-sm font-semibold">Agent</span>
          <span className="text-[10px] text-muted-foreground/50">agent:main</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setDarkMode((d) => !d)}
            title="Toggle theme"
          >
            {darkMode ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => { logout(); window.location.reload() }}
            title="Log out"
          >
            <LogOut className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {allDisplayMessages.length === 0 && !loading ? (
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <div className="mb-4 flex size-14 items-center justify-center rounded-2xl border border-border bg-card shadow-sm">
              <Bot className="size-5 text-muted-foreground" />
            </div>
            <p className="text-sm text-muted-foreground">
              Proactive messages from Hermes appear here.
            </p>
            <p className="mt-1 text-xs text-muted-foreground/50">
              You can also type to start a conversation.
            </p>
          </div>
        ) : (
          <MessageList messages={allDisplayMessages} sessionId={AGENT_SESSION} />
        )}
        {error && (
          <div className="px-4 py-2">
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          </div>
        )}
      </div>

      {/* Jump-down banner */}
      {showBanner && (
        <div className="flex justify-center py-1">
          <button
            type="button"
            onClick={jumpDown}
            className="inline-flex items-center gap-1 rounded-full border border-border/40 bg-card/60 px-3 py-1 text-xs text-muted-foreground shadow-xs backdrop-blur transition-colors hover:bg-card hover:text-foreground"
          >
            New messages below
          </button>
        </div>
      )}

      {/* Input */}
      <div className="border-t border-border/40 bg-card/20 px-4 py-3">
        <MessageInput
          value={input}
          onChange={setInput}
          onSend={handleSend}
          loading={loading}
          placeholder="Message the agent..."
        />
      </div>
    </div>
  )
}
