/**
 * Hermes Web Chat API Client
 *
 * A thin, typed client for communicating with the Hermes Web Chat platform
 * adapter. Handles authentication, message sending with SSE streaming, and
 * session management.
 *
 * Architecture:
 * - JWT token is stored in localStorage and attached to all requests
 * - Messages are sent via POST /api/send with stream: true
 * - Responses come back as Server-Sent Events over the same HTTP connection
 * - Sessions are managed via the REST API and persisted in SQLite on the backend
 *
 * All methods return typed responses. Errors are thrown as ChatError instances
 * so the UI can display them consistently.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A chat message displayed in the UI */
/** A single response variant — one segment of model output between tool-call boundaries.
 *  When the model produces multiple output segments (text before tool call, text after, etc.),
 *  each segment is stored as a variant so the user can cycle through them. */
export interface ResponseVariant {
  content: string
  /** Reasoning/blocks/interactions are stored at message level; only
   *  content is guaranteed on variants loaded from the server. */
  thinking?: string
  interactions?: ChatInteraction[]
  blocks?: any[]
}

export interface ChatMessage {
  role: "user" | "assistant" | "system"
  content: string
  thinking?: string
  /** True when a reasoning trace exists server-side but is not in this payload
   *  (lazy-loaded via fetchMessageExtras on disclosure open). */
  has_thinking?: boolean
  /** True while this message is still receiving SSE events. UI-only. */
  streaming?: boolean
  attachments?: ChatAttachment[]
  interactions?: ChatInteraction[]
  /** Frozen todo-list snapshot for this message (todo tool state at the end
   *  of the run). Live streams also carry it; DB-loaded messages derive it
   *  from the "todos" block. */
  todos?: TodoItem[]
  reactions?: Record<string, string[]>
  /** Chronologically-ordered blocks for streaming — text + tool_call segments */
  blocks?: any[]
  sources?: Array<{title?: string; url?: string; favicon?: string; snippet?: string}>
  token_usage?: {input?: number; output?: number; total?: number; cost?: number; input_tokens?: number; output_tokens?: number; total_tokens?: number; estimated_cost_usd?: number; duration_ms?: number}
  bookmarked?: boolean
  /** Model name used for this response */
  model?: string
  /** Unique ID for this message, used for rendering keys and references */
  id: string
  /** ISO timestamp of when this message was received/created */
  timestamp: string
  /** Response variants — each segment of model output between tool-call boundaries.
   *  When present with >1 entry, a variant selector is shown. */
  responseVariants?: ResponseVariant[]
  /** Number of response variants stored server-side; bodies are lazy-loaded
   *  via fetchMessageExtras when the user opens the picker. */
  variant_count?: number
  /** True when the streaming reasoning viewport has discarded older content. UI-only. */
  reasoningTruncated?: boolean
  /** Subagent runs attached to this assistant message (delegation activity) */
  subagents?: SubagentRun[]
  /** Transient flag: this message was just committed from a streaming placeholder.
   *  Suppresses the enter animation so the message appears in place without popping. */
  justStreamed?: boolean
}

export interface ChatInteractionControl {
  label: string
  value: string
  variant?: "default" | "secondary" | "ghost" | "destructive"
  disabled?: boolean
}

export interface ChatInteraction {
  id: string
  kind: string
  title: string
  content: string
  controls: ChatInteractionControl[]
  disabled?: boolean
  selected?: string
  created_at?: number
}

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled"

export interface TodoItem {
  id: string
  content: string
  status: TodoStatus
}

export interface ChatAttachment {
  name: string
  type: string
  size: number
  url: string
}

/** A conversation session */
export interface Session {
  session_id: string
  title: string
  created_at: number
  updated_at: number
  message_count: number
  pinned: number
  archived: number
  type?: string
}

/** One page of sessions returned by the virtualised sidebar. */
export interface SessionPage {
  sessions: Session[]
  has_more: boolean
  next_offset: number | null
  total: number
}

export interface MessageCursor {
  created_at: number
  id: string
}

export interface MessagePage {
  messages: ChatMessage[]
  has_more_before: boolean
  has_more_after: boolean
  next_before: MessageCursor | null
  next_after: MessageCursor | null
}

/** User information returned from login */
export interface User {
  username: string
  user_id: string
  role?: "admin" | "user"
}

/** A managed account (admin user list) */
export interface ManagedUser {
  user_id: string
  username: string
  role: "admin" | "user"
  created_at: number
  created_by: string
}

/** Login response from the API */
export interface LoginResponse {
  token: string
  user: User
}

/** A web search source result */
export interface Source {
  url: string
  title: string
  snippet: string
  domain: string
}

/** SSE event received from the streaming response */
export interface StreamEvent {
  type: "typing" | "response" | "replace" | "thinking" | "reasoning" | "interaction" | "status" | "done" | "error" | "media" | "sources_update" | "system_toast" | "subagent"
  content?: string
  session_id?: string
  message_id?: string
  /** Persisted DB timestamp from the server for the final assistant message. */
  message_created_at?: number
  final?: boolean
  interaction?: ChatInteraction
  status?: string
  /** Path to a media file (for type: "media" events) */
  path?: string
  /** Search sources (for type: "sources_update" events) */
  sources?: Source[]
  /** Token usage (for type: "done" events) */
  token_usage?: { input?: number; output?: number; total?: number; cost?: number; input_tokens?: number; output_tokens?: number; total_tokens?: number; estimated_cost_usd?: number; duration_ms?: number; model?: string }
  /** Model name used for this response (on type: "done") */
  model?: string
  /** Toast variant: info, warning, error (for type: "system_toast" events) */
  variant?: string
  /** ── Subagent events (type: "subagent") ── */
  subagent_event?: string
  subagent_id?: string
  parent_message_id?: string
  task_index?: number
  task_count?: number
  goal?: string
  child_session_id?: string
  tool_name?: string
  args?: Record<string, unknown>
  preview?: string
  summary?: string
  duration_seconds?: number
  input_tokens?: number
  output_tokens?: number
  reasoning_tokens?: number
  api_calls?: number
  cost_usd?: number
}

/** A delegated subagent run — live or completed */
export interface SubagentRun {
  id: string
  parent_message_id: string
  parent_session_id: string
  subagent_id: string
  task_index: number
  task_count: number
  goal: string
  model: string
  child_session_id: string
  status: string
  started_at: number
  completed_at: number | null
  duration_seconds: number | null
  token_usage: Record<string, number>
  summary: string
  output: string
  thinking: string
  timeline: SubagentTimelineEntry[]
}

export interface SubagentTimelineEntry {
  kind: string
  text: string
  at: number
  tool?: string
  args?: string
}

export interface ActionResponse {
  status: string
  resolved?: number
  interaction?: ChatInteraction
  message?: ChatMessage | string | null
}

/** A provider entry from the model info endpoint */
export interface ModelProvider {
  slug: string
  name: string
  is_current: boolean
  is_user_defined: boolean
  models: string[]
  total_models: number
  source: string
}

/** Response from GET /api/model */
export interface ModelInfo {
  current_model: string
  current_provider: string
  current_provider_label: string
  providers: ModelProvider[]
}

export interface ReasoningInfo {
  level: "off" | "low" | "medium" | "high" | "xhigh" | "max"
  scope: "global" | "session"
  model: string
  levels: Array<"off" | "low" | "medium" | "high" | "xhigh" | "max">
}

/** Response from POST /api/model */
export interface SetModelResponse {
  status: string
  message: string
  model: string
  provider: string
  provider_label: string
}

/**
 * True when the SPA is running inside the Android WebView wrapper. The native
 * shell injects `window.ReactNativeWebView`; we use this to tell the backend
 * (and therefore the agent) that a message was sent from mobile.
 */
export function isMobileApp(): boolean {
  return typeof window !== "undefined" && !!(window as any).ReactNativeWebView
}

export function authedFileUrl(url: string): string {
  const token = getToken()
  const separator = url.includes("?") ? "&" : "?"
  return `${API_BASE}${url}${token ? `${separator}token=${encodeURIComponent(token)}` : ""}`
}

/** Custom error class for API errors */
export class ChatError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message)
    this.name = "ChatError"
  }
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/**
 * Base URL of the webchat adapter.
 * In development, this is the local adapter server.
 * In production, this is chat.xeniox.uk.
 *
 * Override with VITE_API_BASE_URL env var at build time.
 */
const API_BASE = import.meta.env.VITE_API_BASE_URL || ""

/** localStorage keys */
const TOKEN_KEY = "webchat_token"
const USER_KEY = "webchat_user"

// ---------------------------------------------------------------------------
// Token management
// ---------------------------------------------------------------------------

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
  // Notify native Android wrapper of token for push notification registration
  try {
    if ((window as any).ReactNativeWebView) {
      (window as any).ReactNativeWebView.postMessage(
        JSON.stringify({ type: 'token', token })
      )
    }
  } catch {
    // Not running inside a WebView wrapper — silently ignore
  }
  window.dispatchEvent(new Event('auth-changed'))
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
  window.dispatchEvent(new Event('auth-changed'))
}

export function getStoredUser(): User | null {
  try {
    const data = localStorage.getItem(USER_KEY)
    return data ? JSON.parse(data) : null
  } catch {
    return null
  }
}

function setStoredUser(user: User): void {
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

/**
 * Make an authenticated API request.
 * Automatically attaches the JWT token if available.
 */
async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  }

  // Attach JWT token for authenticated endpoints
  if (token) {
    headers["Authorization"] = `Bearer ${token}`
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  })

  if (!response.ok) {
    // Handle 401 by clearing stored credentials (session expired)
    if (response.status === 401) {
      clearToken()
      throw new ChatError("Session expired. Please log in again.", 401)
    }

    // Try to parse error message from response body
    try {
      const errorData = await response.json()
      throw new ChatError(
        errorData.error || `Request failed with status ${response.status}`,
        response.status,
      )
    } catch (e) {
      if (e instanceof ChatError) throw e
      throw new ChatError(
        `Request failed with status ${response.status}`,
        response.status,
      )
    }
  }

  return response.json() as Promise<T>
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Authenticate with username and password.
 *
 * On success, stores the JWT token and user info in localStorage
 * for subsequent requests.
 */
export async function login(username: string, password: string): Promise<User> {
  const data: LoginResponse = await apiRequest("/api/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  })

  setToken(data.token)
  setStoredUser(data.user)
  return data.user
}

/** Log out: clear stored credentials. */
export function logout(): void {
  clearToken()
}

/** Check if the user is currently logged in (has a stored token). */
export function isLoggedIn(): boolean {
  return !!getToken()
}

/** Backoff delays (ms) between stream reconnect attempts. */
const RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000, 30000]

/**
 * Sleep that wakes early when the browser regains connectivity or the tab
 * becomes visible again (phone unlock, app switch-back), so the next
 * reconnect attempt fires immediately instead of waiting out the backoff.
 */
function reconnectDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      setTimeout(resolve, ms)
      return
    }
    const timer = setTimeout(finish, ms)
    const onOnline = () => finish()
    const onVisible = () => {
      if (document.visibilityState === "visible") finish()
    }
    function finish() {
      clearTimeout(timer)
      window.removeEventListener("online", onOnline)
      document.removeEventListener("visibilitychange", onVisible)
      resolve()
    }
    window.addEventListener("online", onOnline)
    document.addEventListener("visibilitychange", onVisible)
  })
}

/** Outcome of the auto-reconnect loop. */
export type ReconnectOutcome = "completed" | "no-live-stream" | "gave-up"

/**
 * Re-attach to a live server-side response stream after the original
 * connection dropped (network error, phone lock, tab backgrounded).
 *
 * The adapter keeps per-session stream state alive for the whole turn —
 * even with zero connected subscribers — and replays all events to late
 * subscribers. So a successful attach recovers the full stream: the
 * onReconnect callback resets the streaming buffers first, then the
 * replay rebuilds them from scratch (idempotent because replace events
 * set content and response/thinking events append onto the reset state).
 */
export async function reconnectToLiveStream(
  sessionId: string,
  onEvent?: (event: StreamEvent) => void,
  options: { onReconnect?: () => void; maxAttempts?: number; backoff?: number[] } = {},
): Promise<ReconnectOutcome> {
  const backoff = options.backoff ?? RECONNECT_BACKOFF_MS
  const maxAttempts = options.maxAttempts ?? backoff.length
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const delay = backoff[Math.min(attempt, backoff.length - 1)]
    console.log(`[RECONNECT] attempt ${attempt + 1}/${maxAttempts} session=${sessionId.slice(-12)} delay=${delay}ms`)
    await reconnectDelay(delay)
    try {
      const { attached, sawDone } = await streamSession(sessionId, onEvent, {
        onReconnect: options.onReconnect,
      })
      if (sawDone) {
        console.log(`[RECONNECT] attempt ${attempt + 1}/${maxAttempts} — stream completed`)
        return "completed"
      }
      if (!attached) {
        // The turn finished server-side while we were offline. The full
        // response is persisted in the DB; clear the partial buffers so
        // the poll's DB fetch (which dedupes by message id) shows the
        // complete message instead of a stuck partial commit.
        options.onReconnect?.()
        console.log(`[RECONNECT] attempt ${attempt + 1}/${maxAttempts} — no live stream server-side`)
        return "no-live-stream"
      }
      console.log(`[RECONNECT] attempt ${attempt + 1}/${maxAttempts} — reconnected but dropped again`)
    } catch (err) {
      if (err instanceof ChatError && err.status === 401) {
        clearToken()
        throw err
      }
      console.warn(`[RECONNECT] attempt ${attempt + 1}/${maxAttempts} failed:`, err)
    }
  }
  console.warn(`[RECONNECT] gave up after ${maxAttempts} attempts session=${sessionId.slice(-12)}`)
  return "gave-up"
}

export interface SendMessageOptions {
  /** When false, no auto-reconnect is attempted after a dropped stream. */
  reconnect?: boolean
  /** Reset streaming buffers before a replayed stream is processed. */
  onReconnect?: () => void
  /** Fired once when the stream drops and reconnecting begins. */
  onReconnecting?: () => void
}

/**
 * Send a message to the agent and stream the response back.
 *
 * Instead of waiting for the full response, this returns an async generator
 * that yields SSE events as they arrive. The UI can update incrementally:
 * first a typing indicator, then the response text, then completion.
 *
 * @param message - The user's message text
 * @param sessionId - Existing session ID to continue, or omit for a new conversation
 * @param onChunk - Callback for each streaming chunk
 * @param options - Auto-reconnect behaviour (onReconnect resets buffers before replay)
 * @returns The session_id for this conversation
 */
export async function sendMessage(
  message: string,
  sessionId?: string,
  onEvent?: (event: StreamEvent) => void,
  files: File[] = [],
  options: SendMessageOptions = {},
): Promise<string> {
  const token = getToken()
  if (!token) {
    throw new ChatError("Not authenticated", 401)
  }

  // ---- TTFT: start timing ----
  const t0 = performance.now()
  let t_headers: number | null = null
  let t_first_event: number | null = null
  let t_first_reasoning: number | null = null
  let t_first_response: number | null = null
  let t_done: number | null = null
  let firstEventType: string | null = null

  console.log("[TTFT t0=" + (performance.now() - t0).toFixed(1) + "] Sending message (session=" + (sessionId || "new") + ', text="' + message.slice(0, 50) + '")')

  const channel = isMobileApp() ? "mobile" : "web"

  let response: Response
  try {
    if (files.length > 0) {
      const form = new FormData()
      form.append("message", message)
      if (sessionId) form.append("session_id", sessionId)
      files.forEach((file) => form.append("files", file, file.name))
      const params = new URLSearchParams()
      if (sessionId) params.set("session_id", sessionId)
      params.set("client", channel)
      response = await fetch(`${API_BASE}/api/send?${params.toString()}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: form,
      })
    } else {
      response = await fetch(`${API_BASE}/api/send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          message,
          session_id: sessionId,
          client: channel,
        }),
      })
    }
  } catch (fetchErr) {
    // Network failure before any response. The server may still have
    // registered the turn (response lost in transit), so try to attach
    // to the live stream before declaring the send lost. Never blindly
    // re-POST: that could double-dispatch the message.
    const sid = sessionId || ""
    if (options.reconnect !== false && sid) {
      console.warn("[SEND] initial POST failed — attempting to attach to live stream:", fetchErr)
      options.onReconnecting?.()
      const outcome = await reconnectToLiveStream(sid, onEvent, {
        onReconnect: options.onReconnect,
        maxAttempts: 4,
        backoff: [1000, 2000, 4000],
      })
      if (outcome === "completed") return sid
      if (outcome === "no-live-stream") {
        // The POST never reached the server — the message was not sent.
        throw new ChatError("Connection lost — your message may not have been sent. Please try again.")
      }
    }
    throw fetchErr instanceof Error ? fetchErr : new ChatError("Connection lost", 0)
  }

  t_headers = performance.now()
  console.log(`[TTFT t0→headers: ${(t_headers - t0).toFixed(1)}ms] HTTP ${response.status} received`)

  if (!response.ok) {
    if (response.status === 401) {
      clearToken()
      throw new ChatError("Session expired. Please log in again.", 401)
    }
    throw new ChatError(
      `Send failed with status ${response.status}`,
      response.status,
    )
  }

  // The response is an SSE stream. We read it as text/event-stream
  // using the ReadableStream API. Each "data: {...}" line is parsed
  // as a JSON event and passed to the callback.
  const reader = response.body?.getReader()
  if (!reader) {
    throw new ChatError("Response body is not readable")
  }

  // SSE parsing state
  let buffer = ""
  let resolvedSessionId = sessionId || ""
  let sawDone = false
  const decoder = new TextDecoder()

  try {
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>
      try {
        chunk = await reader.read()
      } catch (readErr) {
        // Network drop mid-stream (phone lock, tab backgrounded, Wi-Fi
        // switch). Handled by the auto-reconnect block after the loop.
        console.warn("[SSE] stream read interrupted:", readErr)
        break
      }
      const { done, value } = chunk
      if (done) break

      // Decode the chunk and append to our line buffer
      buffer += decoder.decode(value, { stream: true })

      // SSE events are separated by double newlines.
      // Each event has "data: {json}\n\n" format.
      const parts = buffer.split("\n\n")
      // Keep the last (potentially incomplete) part in the buffer
      buffer = parts.pop() || ""

      for (const part of parts) {
        // Extract the data line (skip empty parts)
        const dataLine = part.trim()
        if (!dataLine) continue
        if (dataLine.startsWith(":")) continue

        // Parse "data: {...}" lines
        const jsonStr = dataLine.startsWith("data: ")
          ? dataLine.slice(6)
          : dataLine

        try {
          const event: StreamEvent = JSON.parse(jsonStr)

          // ---- [SSE] Event tracking: skip reasoning/typing spam, log first only ----
          const evtNow = performance.now()
          const cLen = event.content ? event.content.length : 0
          if (event.type !== "reasoning" && event.type !== "typing") {
            console.log(
              `[SSE] t=${(evtNow - t0).toFixed(0)}ms type=${event.type.padEnd(12)} c_len=${String(cLen).padStart(5)} msg_id=${(event.message_id || "-").slice(-12)}`,
            )
          }

          // ---- TTFT: track first events ----
          const now = performance.now()
          if (t_first_event === null) {
            t_first_event = now
            firstEventType = event.type
            console.log(`[TTFT t0→first_event: ${(t_first_event - t0).toFixed(1)}ms] type="${event.type}"`)
          }
          if (event.type === "reasoning" && t_first_reasoning === null) {
            t_first_reasoning = now
            console.log(`[TTFT t0→first_reasoning: ${(t_first_reasoning - t0).toFixed(1)}ms]`)
          }
          if ((event.type === "response" || event.type === "replace") && t_first_response === null) {
            t_first_response = now
            console.log(`[TTFT t0→first_response: ${(t_first_response - t0).toFixed(1)}ms] "${(event.content || "").slice(0, 40)}"`)
          }
          if (event.type === "done") {
            sawDone = true
            t_done = now
            console.log(`[TTFT t0→done: ${(t_done - t0).toFixed(1)}ms] msgId=${event.message_id} abs_t=${now.toFixed(0)}ms`)
            console.log(`[TTFT SUMMARY] headers=${(t_headers! - t0).toFixed(0)}ms | first_event(${firstEventType})=${(t_first_event! - t0).toFixed(0)}ms | first_reasoning=${t_first_reasoning ? (t_first_reasoning - t0).toFixed(0) : "N/A"}ms | first_response=${t_first_response ? (t_first_response - t0).toFixed(0) : "N/A"}ms | done=${(t_done - t0).toFixed(0)}ms`)
            // Expose TTFT timing to the UI
            try {
              setLastTtftTiming({
                ttft_headers_ms: Math.round((t_headers! - t0)),
                ttft_first_event_ms: Math.round((t_first_event! - t0)),
                ttft_first_reasoning_ms: t_first_reasoning ? Math.round((t_first_reasoning - t0)) : -1,
                ttft_first_response_ms: t_first_response ? Math.round((t_first_response - t0)) : -1,
                ttft_done_ms: Math.round((t_done - t0)),
                total_duration_ms: Math.round((t_done - t0)),
              })
            } catch {}
          }

          // Debug: log key events for interactive features
          if (event.type === "interaction" && event.interaction) {
            console.log(`📡 SSE interaction: kind=${event.interaction.kind} id=${event.interaction.id} title="${event.interaction.title}" controls=${event.interaction.controls.map(c => c.label).join(",")}`)
          } else if (event.type === "sources_update") {
            console.log(`📡 SSE sources_update: ${event.sources?.length || 0} sources`)
          } else if (event.type === "done") {
            console.log(`📡 SSE done: session=${event.session_id} msgId=${event.message_id}`)
          }

          // Capture the session_id from the response if provided
          if (event.session_id) {
            resolvedSessionId = event.session_id
          }

          onEvent?.(event)
        } catch {
          // Ignore malformed JSON events
          console.warn("Failed to parse SSE event:", jsonStr)
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  // ── Auto-reconnect ────────────────────────────────────────────────
  // The stream ended without a done event: the connection dropped
  // mid-response. The server keeps the turn running and can replay all
  // events to a late subscriber, so re-attach with backoff instead of
  // making the user refresh. On success the streamed content rebuilds
  // via replay; if the server already finished, the poll reconciles
  // from the DB.
  if (!sawDone && options.reconnect !== false && resolvedSessionId) {
    console.warn(`[SSE] stream ended without done (session=${resolvedSessionId.slice(-12)}) — reconnecting`)
    options.onReconnecting?.()
    const outcome = await reconnectToLiveStream(resolvedSessionId, onEvent, {
      onReconnect: options.onReconnect,
    })
    if (outcome === "gave-up") {
      throw new ChatError("Connection lost — the live response could not be recovered. Please try again.")
    }
  }

  return resolvedSessionId
}

/**
 * Attach to an already-running response for a session.
 *
 * Returns false when there is no live server-side stream to resume.
 */
export async function streamSession(
  sessionId: string,
  onEvent?: (event: StreamEvent) => void,
  options?: { onReconnect?: () => void },
): Promise<{ attached: boolean; sawDone: boolean }> {
  const token = getToken()
  if (!token) {
    throw new ChatError("Not authenticated", 401)
  }

  const response = await fetch(
    `${API_BASE}/api/sessions/${encodeURIComponent(sessionId)}/stream`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  )

  if (response.status === 204) {
    return { attached: false, sawDone: false }
  }

  if (!response.ok) {
    if (response.status === 401) {
      clearToken()
      throw new ChatError("Session expired. Please log in again.", 401)
    }
    throw new ChatError(
      `Stream attach failed with status ${response.status}`,
      response.status,
    )
  }

  const reader = response.body?.getReader()
  if (!reader) {
    throw new ChatError("Response body is not readable")
  }

  // The server replays every event recorded so far before live events.
  // Callers use this hook to reset streaming buffers so the replay
  // rebuilds state from scratch instead of double-appending onto it.
  options?.onReconnect?.()

  let buffer = ""
  let sawDone = false
  const decoder = new TextDecoder()

  try {
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>
      try {
        chunk = await reader.read()
      } catch (readErr) {
        console.warn("[SSE] stream read interrupted:", readErr)
        break
      }
      const { done, value } = chunk
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split("\n\n")
      buffer = parts.pop() || ""

      for (const part of parts) {
        const dataLine = part.trim()
        if (!dataLine || dataLine.startsWith(":")) continue

        const jsonStr = dataLine.startsWith("data: ")
          ? dataLine.slice(6)
          : dataLine

        try {
          const evt = JSON.parse(jsonStr) as StreamEvent
          if (evt.type === "done") sawDone = true
          // ---- [SSE] Event tracking: skip reasoning/typing spam ----
          const cLen = evt.content ? evt.content.length : 0
          if (evt.type !== "reasoning" && evt.type !== "typing") {
            console.log(
              `[SSE] type=${evt.type.padEnd(12)} c_len=${String(cLen).padStart(5)} msg_id=${(evt.message_id || "-").slice(-12)}`,
            )
          }
          onEvent?.(evt)
        } catch {
          console.warn("Failed to parse SSE event:", jsonStr)
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  return { attached: true, sawDone }
}

/**
 * Send a command message without opening an SSE stream.
 *
 * Designed for steer/stop commands sent while the agent is already
 * streaming a response.  The message is POSTed to /api/send but the
 * SSE response body is discarded — the command is processed by the
 * gateway immediately and the existing SSE stream handles the rest.
 */
export async function sendCommand(
  message: string,
  sessionId?: string,
): Promise<void> {
  const token = getToken()
  if (!token) throw new ChatError("Not authenticated", 401)

  console.log("[SENDCMD] POST /api/command:", JSON.stringify({ message: message.slice(0, 80), session_id: sessionId }))
  const res = await fetch(`${API_BASE}/api/command`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message, session_id: sessionId }),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => "")
    console.log("[SENDCMD] Response:", res.status, body.slice(0, 200))
    throw new ChatError(`sendCommand failed: ${res.status} ${body.slice(0, 100)}`, res.status)
  }
  console.log("[SENDCMD] OK —", res.status)
}

/** Fetch one page of conversation sessions. */
export async function fetchSessionPage(options: {
  limit?: number
  offset?: number
  search?: string
  filter?: string
} = {}): Promise<SessionPage> {
  const params = new URLSearchParams()
  if (options.limit !== undefined) params.set("limit", String(options.limit))
  if (options.offset !== undefined) params.set("offset", String(options.offset))
  if (options.search) params.set("search", options.search)
  if (options.filter) params.set("filter", options.filter)
  const query = params.toString()
  return apiRequest<SessionPage>(`/api/sessions${query ? `?${query}` : ""}`)
}

/**
 * Compatibility helper for callers that explicitly need the full list.
 * The main webchat sidebar uses fetchSessionPage instead, so initial page
 * load never requests the entire conversation history.
 */
export async function fetchSessions(): Promise<Session[]> {
  const firstPage = await fetchSessionPage({ limit: 100 })
  const sessions = [...firstPage.sessions]
  let offset = firstPage.next_offset
  while (offset !== null) {
    const page = await fetchSessionPage({ limit: 100, offset })
    sessions.push(...page.sessions)
    offset = page.next_offset
  }
  return sessions
}

export async function fetchMessagePage(
  sessionId: string,
  options: {
    limit?: number
    before?: MessageCursor
    after?: MessageCursor
  } = {},
): Promise<MessagePage> {
  const params = new URLSearchParams({ limit: String(options.limit ?? 10) })
  if (options.before) {
    params.set("before_created_at", String(options.before.created_at))
    params.set("before_id", options.before.id)
  }
  if (options.after) {
    params.set("after_created_at", String(options.after.created_at))
    params.set("after_id", options.after.id)
  }
  return apiRequest<MessagePage>(`/api/sessions/${sessionId}/messages?${params}`)
}

/** Lazy-loaded per-message extras: reasoning trace + response variants. */
export interface MessageExtras {
  thinking: string
  responseVariants: ResponseVariant[]
}

export async function fetchMessageExtras(
  sessionId: string,
  messageId: string,
): Promise<MessageExtras> {
  return apiRequest<MessageExtras>(
    `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/extras`,
  )
}

/** Compatibility helper for callers that explicitly need every message. */
export async function fetchMessages(sessionId: string): Promise<ChatMessage[]> {
  const firstPage = await fetchMessagePage(sessionId, { limit: 50 })
  const messages = [...firstPage.messages]
  let cursor = firstPage.next_before
  while (cursor && firstPage.has_more_before) {
    const page = await fetchMessagePage(sessionId, { limit: 50, before: cursor })
    messages.unshift(...page.messages)
    if (!page.has_more_before) break
    cursor = page.next_before
  }
  return messages
}

/** Result of a session check poll. */
export interface SessionCheckResult {
  has_new: boolean
  last_timestamp: number | null
}

/** Lightweight poll — checks if a session has messages newer than `since` timestamp. */
export async function checkSession(
  sessionId: string,
  since?: number,
): Promise<SessionCheckResult> {
  const qs = since !== undefined ? `?since=${since}` : ""
  return apiRequest<SessionCheckResult>(
    `/api/sessions/${sessionId}/check${qs}`,
  )
}

export async function performAction(
  actionId: string,
  value: string,
): Promise<ActionResponse> {
  return apiRequest<ActionResponse>(`/api/actions/${actionId}`, {
    method: "POST",
    body: JSON.stringify({ value }),
  })
}

/**
 * Delete a conversation session.
 */
export async function deleteSession(sessionId: string): Promise<void> {
  await apiRequest<void>(`/api/sessions/${sessionId}`, {
    method: "DELETE",
  })
}

/**
 * Fetch current model info and available providers.
 * Pass sessionId to get session-accurate model info (after switches).
 */
export async function fetchModelInfo(sessionId?: string): Promise<ModelInfo> {
  const path = sessionId
    ? `/api/model?session_id=${encodeURIComponent(sessionId)}`
    : "/api/model"
  return apiRequest<ModelInfo>(path)
}

/**
 * Switch the model for a webchat session.
 */
export async function setModel(
  provider: string,
  model: string,
  sessionId?: string,
): Promise<SetModelResponse> {
  return apiRequest<SetModelResponse>("/api/model", {
    method: "POST",
    body: JSON.stringify({ provider, model, session_id: sessionId }),
  })
}

export async function fetchReasoningInfo(sessionId?: string): Promise<ReasoningInfo> {
  const path = sessionId
    ? `/api/reasoning?session_id=${encodeURIComponent(sessionId)}`
    : "/api/reasoning"
  return apiRequest<ReasoningInfo>(path)
}

export async function setReasoning(
  level: ReasoningInfo["level"],
  sessionId?: string,
): Promise<ReasoningInfo & { status: string; message?: string }> {
  return apiRequest<ReasoningInfo & { status: string; message?: string }>("/api/reasoning", {
    method: "POST",
    body: JSON.stringify({ level, session_id: sessionId || "" }),
  })
}

/**
 * Rename a conversation session.
 */
export async function renameSession(sessionId: string, title: string): Promise<void> {
  await apiRequest<void>(`/api/sessions/${sessionId}/rename`, {
    method: "POST",
    body: JSON.stringify({ title }),
  })
}

/**
 * Toggle pin status on a session.
 */
export async function togglePinSession(sessionId: string): Promise<void> {
  await apiRequest<void>(`/api/sessions/${sessionId}/pin`, {
    method: "POST",
  })
}

/**
 * Toggle archive status on a session.
 */
export async function toggleArchiveSession(sessionId: string): Promise<void> {
  await apiRequest<void>(`/api/sessions/${sessionId}/archive`, {
    method: "POST",
  })
}

// ---------------------------------------------------------------------------
// User accounts (multi-user)
// ---------------------------------------------------------------------------

/** Fetch the current authenticated user (incl. role). */
export async function fetchMe(): Promise<User> {
  return apiRequest<User>("/api/me")
}

/** List all accounts (admin only). */
export async function fetchUsers(): Promise<ManagedUser[]> {
  const data = await apiRequest<{ users: ManagedUser[] }>("/api/users")
  return data.users
}

/** Create a new account (admin only). */
export async function createUser(
  username: string,
  password: string,
  role: "admin" | "user" = "user",
): Promise<ManagedUser> {
  const data = await apiRequest<{ user: ManagedUser }>("/api/users", {
    method: "POST",
    body: JSON.stringify({ username, password, role }),
  })
  return data.user
}

/** Delete an account (admin only). */
export async function deleteUser(userId: string): Promise<void> {
  await apiRequest<void>(`/api/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  })
}

/** Set a user's password (admin for anyone; users for themselves). */
export async function resetUserPassword(
  userId: string,
  password: string,
): Promise<void> {
  await apiRequest<void>(`/api/users/${encodeURIComponent(userId)}/password`, {
    method: "POST",
    body: JSON.stringify({ password }),
  })
}

/**
 * Get the HTTP-accessible URL for an uploaded file.
 */
export function mediaFileUrl(sessionId: string, filename: string): string {
  const token = getToken()
  return `${API_BASE}/api/files/${encodeURIComponent(sessionId)}/${encodeURIComponent(filename)}?token=${encodeURIComponent(token || "")}`
}

/**
 * Get the HTTP-accessible URL for a generic local media path.
 */
export function localMediaUrl(absolutePath: string): string {
  const token = getToken()
  return `${API_BASE}/api/media?path=${encodeURIComponent(absolutePath)}&token=${encodeURIComponent(token || "")}`
}

// ---------------------------------------------------------------------------
// Process event streaming (/api/events SSE)
// ---------------------------------------------------------------------------

/** SSE process event received from /api/events */
export interface ProcessEvent {
  type: "process_event"
  event_type: string
  session_id: string
  command: string
  exit_code?: number
  output: string
  pattern?: string
  message?: string
}

/** Callback for process events */
export type OnProcessEvent = (event: ProcessEvent) => void

/**
 * Connect to /api/events SSE for background process completion notifications.
 * Auto-reconnects on drop (EventSource built-in). Returns an AbortController.
 */
export function connectProcessEvents(onEvent: OnProcessEvent): AbortController {
  const controller = new AbortController()
  const token = getToken()
  if (!token) return controller

  const url = `${API_BASE}/api/events?token=${encodeURIComponent(token)}`
  const source = new EventSource(url)

  source.onmessage = (msg) => {
    try {
      onEvent(JSON.parse(msg.data))
    } catch {
      // skip malformed
    }
  }

  source.onerror = () => {
    // EventSource auto-reconnects
  }

  const origAbort = controller.abort.bind(controller)
  controller.abort = () => {
    source.close()
    origAbort()
  }

  return controller
}

// ---------------------------------------------------------------------------
// Chat mode API (sessionless conversations)
// ---------------------------------------------------------------------------

export interface Conversation {
  conversation_id: string
  last_preview: string
  last_role: string
  last_timestamp: string
}

export interface ConversationMessage {
  id: string
  role: "user" | "assistant" | "system"
  content: string
  thinking?: string
  attachments?: ChatAttachment[]
  interactions?: ChatInteraction[]
  blocks?: any[]
  sources?: Array<{title?: string; url?: string; favicon?: string; snippet?: string}>
  token_usage?: {input?: number; output?: number; total?: number; cost?: number; input_tokens?: number; output_tokens?: number; total_tokens?: number; estimated_cost_usd?: number; duration_ms?: number}
  bookmarked?: boolean
  /** Model name used for this response */
  model?: string
  timestamp: string
  /** Response variants — each segment of model output between tool-call boundaries.
   *  When present with >1 entry, a variant selector is shown. */
  responseVariants?: ResponseVariant[]
  /** Subagent runs attached to this assistant message (delegation activity) */
  subagents?: SubagentRun[]
}

/** List all conversations for the current user. */
export async function fetchConversations(): Promise<Conversation[]> {
  const data = await apiRequest<{ conversations: Conversation[] }>(
    "/api/chat/conversations",
  )
  return data.conversations
}

/** Get messages for a conversation, with optional pagination support. */
export async function fetchConversationMessages(
  conversationId: string,
  limit?: number,
  before?: string,
): Promise<{ messages: ConversationMessage[]; has_more?: boolean }> {
  let url = `/api/chat/conversations/${encodeURIComponent(conversationId)}`
  const params: string[] = []
  if (limit) params.push(`limit=${limit}`)
  if (before) params.push(`before=${before}`)
  if (params.length > 0) url += `?${params.join("&")}`
  const data = await apiRequest<{ messages: ConversationMessage[]; has_more?: boolean }>(url)
  return data
}

/** Get or create the main conversation for the current user. */
export async function fetchMainConversation(): Promise<{ conversation_id: string }> {
  return apiRequest<{ conversation_id: string }>("/api/chat/conversation/main")
}

/** Edit a conversation message content. */
export async function editConversationMessage(
  conversationId: string,
  messageId: string,
  content: string,
): Promise<void> {
  await apiRequest<void>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ content }),
    },
  )
}

/** Delete a single conversation message. */
export async function deleteConversationMessage(
  conversationId: string,
  messageId: string,
): Promise<void> {
  await apiRequest<void>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
    { method: "DELETE" },
  )
}

/** Search messages within a conversation. */
export async function searchConversationMessages(
  conversationId: string,
  query: string,
): Promise<{ id: string; role: string; content: string; timestamp: string }[]> {
  const data = await apiRequest<{ results: { id: string; role: string; content: string; timestamp: string }[] }>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/search?q=${encodeURIComponent(query)}`,
  )
  return data.results
}

/** Toggle bookmark on a conversation message. */
export async function toggleBookmarkMessage(
  conversationId: string,
  messageId: string,
): Promise<boolean> {
  const data = await apiRequest<{ bookmarked: boolean }>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/bookmark`,
    { method: "POST" },
  )
  return data.bookmarked
}

/** Get all bookmarked messages across all conversations. */
export async function fetchBookmarkedMessages(): Promise<ConversationMessage[]> {
  const data = await apiRequest<{ messages: ConversationMessage[] }>(
    "/api/chat/conversations/bookmarked",
  )
  return data.messages
}

/** Delete a conversation and all its messages. */
export async function deleteConversation(
  conversationId: string,
): Promise<void> {
  await apiRequest<void>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}`,
    { method: "DELETE" },
  )
}

/**
 * Send a message in Chat mode and stream the response back.
 *
 * Chat mode uses the gateway's normal session lifecycle (with timeout)
 * instead of pinned sessions. Messages are stored permanently server-side
 * in the conversation_messages table.
 *
 * @param conversationId - Existing conversation to continue, or omit for new
 * @param message - The user's message text
 * @param onEvent - Callback for each streaming SSE event
 * @param files - Optional file attachments
 * @returns The conversation_id for this conversation
 */
export async function sendChatMessage(
  conversationId: string | undefined,
  message: string,
  onEvent?: (event: StreamEvent) => void,
  files: File[] = [],
): Promise<string> {
  const token = getToken()
  if (!token) {
    throw new ChatError("Not authenticated", 401)
  }

  const t0 = performance.now()
  console.log(
    `[CHAT] Sending (conv=${
      conversationId || "new"
    }, text="${message.slice(0, 50)}")`,
  )

  const channel = isMobileApp() ? "mobile" : "web"

  let response: Response
  if (files.length > 0) {
    const form = new FormData()
    form.append("message", message)
    if (conversationId) form.append("conversation_id", conversationId)
    files.forEach((file) => form.append("files", file, file.name))
    const params = new URLSearchParams()
    if (conversationId) params.set("conversation_id", conversationId)
    params.set("client", channel)
    response = await fetch(`${API_BASE}/api/chat/send?${params.toString()}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: form,
    })
  } else {
    response = await fetch(`${API_BASE}/api/chat/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        message,
        conversation_id: conversationId,
        client: channel,
      }),
    })
  }

  if (!response.ok) {
    if (response.status === 401) {
      clearToken()
      throw new ChatError("Session expired. Please log in again.", 401)
    }
    if (response.status === 409) {
      throw new ChatError(
        "A response is already running for this conversation",
        409,
      )
    }
    throw new ChatError(
      `Chat send failed with status ${response.status}`,
      response.status,
    )
  }

  // Parse SSE stream
  const reader = response.body?.getReader()
  if (!reader) {
    throw new ChatError("Response body is not readable")
  }

  let buffer = ""
  let resolvedConversationId = conversationId || ""
  const decoder = new TextDecoder()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split("\n\n")
      buffer = parts.pop() || ""

      for (const part of parts) {
        const dataLine = part.trim()
        if (!dataLine || dataLine.startsWith(":")) continue

        const jsonStr = dataLine.startsWith("data: ")
          ? dataLine.slice(6)
          : dataLine

        try {
          const event: StreamEvent = JSON.parse(jsonStr)
          if (event.session_id) {
            // chat-sess-xxx -> strip prefix to get conversation_id
            if (event.session_id.startsWith("chat-")) {
              resolvedConversationId = event.session_id.slice(5)
            }
          }
          onEvent?.(event)
        } catch {
          console.warn("[CHAT] Failed to parse SSE event:", jsonStr)
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  return resolvedConversationId
}

/** Export a Chat conversation to a Workspace session. Returns the session_id. */
export async function exportConversationToWorkspace(
  conversationId: string,
): Promise<string> {
  const data = await apiRequest<{ status: string; session_id: string }>(
    `/api/chat/export/${encodeURIComponent(conversationId)}`,
    { method: "POST" },
  )
  return data.session_id
}

// ── Workspace session message operations ─────────────────────────────────

/** Edit a workspace session message. */
export async function editSessionMessage(
  sessionId: string,
  messageId: string,
  content: string,
): Promise<void> {
  await apiRequest<void>(
    `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ content }),
    },
  )
}

/** Delete a workspace session message. */
export async function deleteSessionMessage(
  sessionId: string,
  messageId: string,
): Promise<void> {
  await apiRequest<void>(
    `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`,
    { method: "DELETE" },
  )
}

/** Toggle bookmark on a workspace session message. */
export async function toggleSessionMessageBookmark(
  sessionId: string,
  messageId: string,
): Promise<boolean> {
  const data = await apiRequest<{ bookmarked: boolean }>(
    `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/bookmark`,
    { method: "POST" },
  )
  return data.bookmarked
}

/** Get all bookmarked messages across all workspace sessions. */
export async function fetchSessionBookmarkedMessages(): Promise<ConversationMessage[]> {
  const data = await apiRequest<{ messages: ConversationMessage[] }>(
    "/api/sessions/bookmarked",
  )
  return data.messages
}

// ---------------------------------------------------------------------------
// Usage/TTFT analytics
// ---------------------------------------------------------------------------

/** Per-model token usage breakdown */
export interface ModelUsage {
  model: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  reasoning_tokens: number
  total_tokens: number
  cost: number
  models_dev_cost?: number
  sessions: number
  avg_ttft_ms: number
  p50_ttft_ms?: number
  avg_tps: number
}

/** Daily usage aggregate */
export interface DailyUsage {
  date: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cost: number
  models_dev_cost?: number
  sessions: number
}

/** Single TTFT/TPS performance record */
export interface PerfRecord {
  ts: number
  session_id: string
  model: string
  ttft_ms: number
  tps: number
  output_tokens: number
}

/** Aggregated usage statistics from /api/usage */
export interface UsageStats {
  status: string
  totals: {
    input_tokens: number
    output_tokens: number
    cache_read_tokens: number
    cache_write_tokens: number
    reasoning_tokens: number
    total_tokens: number
    cost: number
    models_dev_cost?: number
    sessions: number
  }
  by_model: ModelUsage[]
  daily: DailyUsage[]
  history: Array<{
    session_id: string
    model: string
    timestamp: number
    input_tokens: number
    output_tokens: number
    cache_read_tokens: number
    total_tokens: number
    cost: number
    models_dev_cost?: number
  }>
  perf: PerfRecord[]
  session_totals: {
    input_tokens: number
    output_tokens: number
    total_tokens: number
    cost: number
  }
}

/** Tracks per-send TTFT timing data, accessible by the UI */
export interface TtftTiming {
  ttft_headers_ms: number
  ttft_first_event_ms: number
  /** t0 → first reasoning delta (-1 if the model emitted none) */
  ttft_first_reasoning_ms: number
  ttft_first_response_ms: number
  ttft_done_ms: number
  total_duration_ms: number
}

let _lastTtftTiming: TtftTiming | null = null

/** Store the last TTFT timing for the UI to display */
export function setLastTtftTiming(t: TtftTiming) {
  _lastTtftTiming = t
}

/** Read the last TTFT timing */
export function getLastTtftTiming(): TtftTiming | null {
  return _lastTtftTiming
}

/** Fetch aggregated usage statistics from the backend */
export async function fetchUsageStats(): Promise<UsageStats> {
  return apiRequest<UsageStats>("/api/usage")
}

/** Provider account-limit usage returned by /api/usage/accounts */
export interface AccountUsageWindow {
  label: string
  used_percent: number | null
  reset_at: string | null
  detail?: string | null
}

export interface ProviderAccountUsage {
  provider: string
  title: string
  source: string
  status: "ok" | "web_only" | "unavailable" | string
  plan?: string | null
  configured?: boolean
  settings_url?: string
  windows: AccountUsageWindow[]
  details: string[]
  unavailable_reason?: string | null
  fetched_at?: string | null
}

export interface AccountUsageResponse {
  status: string
  accounts: ProviderAccountUsage[]
}

export async function fetchAccountUsage(): Promise<AccountUsageResponse> {
  return apiRequest<AccountUsageResponse>("/api/usage/accounts")
}

// ---------------------------------------------------------------------------
// User Settings
// ---------------------------------------------------------------------------

export interface ExtraSettings {
  custom_colors?: string[]
  color_mode?: "static" | "time" | "message_count"
  blur_strength?: number
  blur_overrides?: Partial<
    Record<"glass" | "glass_heavy" | "backdrop" | "glass_input", number>
  >
  ca_strength?: number
  ca_direction?: "horizontal" | "vertical" | "both"
  ui_font?: "inter" | "google_sans" | "system" | "jetbrains_mono"
  message_font?: "inter" | "google_sans" | "system" | "jetbrains_mono"
  reasoning_font?: "inter" | "google_sans" | "system" | "jetbrains_mono"
  reduced_motion?: boolean
}

export interface UserSettings {
  accent_color: string
  bg_color: string
  theme: "dark" | "light" | "system"
  extra?: ExtraSettings
}

/**
 * Fetch the current user's settings.
 */
export async function fetchUserSettings(): Promise<UserSettings> {
  return apiRequest<UserSettings>("/api/settings")
}

/**
 * Save user settings. Pass only the fields you want to update.
 */
export async function saveUserSettings(
  settings: Partial<UserSettings>,
): Promise<UserSettings> {
  return apiRequest<UserSettings>("/api/settings", {
    method: "POST",
    body: JSON.stringify(settings),
  })
}

// ---------------------------------------------------------------------------
// Connections (user-scoped OAuth service connections)
// ---------------------------------------------------------------------------

/** A single service within a provider (e.g. Outlook, Calendar, Drive) */
export interface ServiceDef {
  id: string
  name: string
  type: string
  icon: string
}

/** A provider definition (Microsoft, Google, etc.) with its available services */
export interface ProviderDef {
  id: string
  name: string
  color: string
  services: ServiceDef[]
}

/** A user's connection to a specific service */
export interface UserConnection {
  id: string
  user_id: string
  provider_id: string
  service_id: string
  service_name: string
  service_type: string
  account_email: string
  account_avatar: string
  status: "available" | "connecting" | "connected" | "error"
  token_expiry: number
  error_message: string
  created_at: number
  updated_at: number
}

/** Response from POST /api/connections/{service_id}/connect */
export interface ConnectResponse {
  auth_url: string
  state: string
  connection: UserConnection
}

/**
 * Fetch all connections for the current user.
 */
export async function fetchConnections(): Promise<UserConnection[]> {
  return apiRequest<UserConnection[]>("/api/connections")
}

// ── Connection data (read) ──────────────────────────────────────────────

export interface ConnEmail {
  id: string
  subject: string
  from: string
  preview?: string
  date?: string
  is_read?: boolean
  link?: string
  snippet?: string
}

export interface ConnEmailPage {
  items: ConnEmail[]
  next_page_token: string
}

export interface ConnEvent {
  id: string
  summary?: string
  subject?: string
  start?: string
  end?: string
  location?: string
}

export interface ConnDriveFile {
  id: string
  name: string
  type?: string
  is_folder?: boolean
  size?: number
  modified?: string
  web_view_link?: string
  download_url?: string
}

export interface ConnDrivePage {
  items: ConnDriveFile[]
  next_page_token: string
}

export interface ConnTask {
  id: string
  title: string
  notes?: string
  due?: string
  status?: string
  name?: string
}

export async function fetchConnectionEmails(
  connectionId: string,
  q = "",
  pageToken = "",
): Promise<ConnEmailPage> {
  const params = new URLSearchParams()
  if (q) params.set("q", q)
  if (pageToken) params.set("page_token", pageToken)
  const qs = params.toString()
  return apiRequest<ConnEmailPage>(
    `/api/connections/${encodeURIComponent(connectionId)}/emails${qs ? `?${qs}` : ""}`,
  )
}

export async function fetchConnectionEmail(connectionId: string, emailId: string): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(`/api/connections/${encodeURIComponent(connectionId)}/emails/${encodeURIComponent(emailId)}`)
}

export async function fetchConnectionEvents(
  connectionId: string,
  timeMin?: string,
  timeMax?: string,
): Promise<ConnEvent[]> {
  const params = new URLSearchParams()
  if (timeMin) params.set("time_min", timeMin)
  if (timeMax) params.set("time_max", timeMax)
  const qs = params.toString()
  return apiRequest<ConnEvent[]>(
    `/api/connections/${encodeURIComponent(connectionId)}/events${qs ? `?${qs}` : ""}`,
  )
}

export async function fetchConnectionDrive(
  connectionId: string,
  folderId?: string,
  pageToken = "",
): Promise<ConnDrivePage> {
  const params = new URLSearchParams()
  if (folderId) params.set("folder_id", folderId)
  if (pageToken) params.set("page_token", pageToken)
  const qs = params.toString()
  return apiRequest<ConnDrivePage>(
    `/api/connections/${encodeURIComponent(connectionId)}/drive${qs ? `?${qs}` : ""}`,
  )
}

/** Download a drive file as a blob via the authenticated content proxy. */
export async function downloadConnectionDriveFile(connectionId: string, fileId: string): Promise<Blob> {
  const token = getToken()
  const headers: Record<string, string> = {}
  if (token) headers["Authorization"] = `Bearer ${token}`
  const response = await fetch(
    `${API_BASE}/api/connections/${encodeURIComponent(connectionId)}/drive/${encodeURIComponent(fileId)}/content`,
    { headers },
  )
  if (!response.ok) {
    if (response.status === 401) {
      clearToken()
      throw new ChatError("Session expired. Please log in again.", 401)
    }
    try {
      const errorData = await response.json()
      throw new ChatError(errorData.error || `Download failed with status ${response.status}`, response.status)
    } catch (e) {
      if (e instanceof ChatError) throw e
      throw new ChatError(`Download failed with status ${response.status}`, response.status)
    }
  }
  return response.blob()
}

export async function fetchConnectionTasks(connectionId: string): Promise<ConnTask[]> {
  return apiRequest<ConnTask[]>(`/api/connections/${encodeURIComponent(connectionId)}/tasks`)
}

// ── Connection data (write) ─────────────────────────────────────────────

export async function sendConnectionEmail(
  connectionId: string,
  body: { to: string; subject: string; body: string },
): Promise<{ status: string; id?: string }> {
  return apiRequest<{ status: string; id?: string }>(`/api/connections/${encodeURIComponent(connectionId)}/send`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function createConnectionEvent(
  connectionId: string,
  body: { summary: string; start: string; end?: string; description?: string; location?: string },
): Promise<{ status: string; id?: string; link?: string }> {
  return apiRequest<{ status: string; id?: string; link?: string }>(`/api/connections/${encodeURIComponent(connectionId)}/events`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function createConnectionTask(
  connectionId: string,
  body: { title: string; notes?: string; due?: string },
): Promise<{ status: string; id?: string; title?: string }> {
  return apiRequest<{ status: string; id?: string; title?: string }>(`/api/connections/${encodeURIComponent(connectionId)}/tasks`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function uploadConnectionFile(
  connectionId: string,
  body: { name: string; content: string; mimeType?: string; folderId?: string },
): Promise<{ status: string; id?: string; name?: string }> {
  return apiRequest<{ status: string; id?: string; name?: string }>(`/api/connections/${encodeURIComponent(connectionId)}/drive/upload`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function createConnectionFolder(
  connectionId: string,
  name: string,
  folderId?: string,
): Promise<{ status: string; id?: string; name?: string }> {
  return apiRequest<{ status: string; id?: string; name?: string }>(`/api/connections/${encodeURIComponent(connectionId)}/drive/folder`, {
    method: "POST",
    body: JSON.stringify({ name, ...(folderId ? { folderId } : {}) }),
  })
}

export async function createConnectionDoc(
  connectionId: string,
  body: { title: string; content?: string },
): Promise<{ status: string; id?: string }> {
  return apiRequest<{ status: string; id?: string }>(`/api/connections/${encodeURIComponent(connectionId)}/docs`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

/** Decode a Gmail full-format message payload to plain text (base64 body, first text part). */
export function decodeGmailBody(msg: Record<string, unknown>): string {
  const payload = (msg.payload as { mimeType?: string; body?: { data?: string }; parts?: unknown[] }) || {}
  const findText = (part: { mimeType?: string; body?: { data?: string }; parts?: unknown[] }): string => {
    if (part.mimeType === "text/plain" && part.body?.data) {
      try {
        return atob(part.body.data.replace(/-/g, "+").replace(/_/g, "/"))
      } catch {
        return ""
      }
    }
    for (const p of part.parts || []) {
      const t = findText(p as { mimeType?: string; body?: { data?: string }; parts?: unknown[] })
      if (t) return t
    }
    return ""
  }
  return findText(payload)
}

/** Decode the HTML part of a Gmail message (prefers text/html, falls back to
 *  text/plain wrapped in <pre>). Returns raw HTML ready for an iframe/srcdoc. */
export function decodeGmailHtml(msg: Record<string, unknown>): string {
  const payload = (msg.payload as { mimeType?: string; body?: { data?: string }; parts?: unknown[] }) || {}
  const decode = (data?: string): string => {
    if (!data) return ""
    try {
      return atob(data.replace(/-/g, "+").replace(/_/g, "/"))
    } catch {
      return ""
    }
  }
  const findHtml = (part: { mimeType?: string; body?: { data?: string }; parts?: unknown[] }): string => {
    if (part.mimeType === "text/html" && part.body?.data) return decode(part.body.data)
    for (const p of part.parts || []) {
      const t = findHtml(p as { mimeType?: string; body?: { data?: string }; parts?: unknown[] })
      if (t) return t
    }
    return ""
  }
  const html = findHtml(payload)
  if (html) return html
  // Fallback: plain text in a <pre> so formatting is preserved.
  const text = decodeGmailBody(msg)
  return text ? `<pre style="white-space:pre-wrap;font-family:inherit;margin:0">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>` : ""
}

/** Decode a Microsoft Graph email body (already base64 or plain content). */
export function decodeMsBody(full: Record<string, unknown>): { html: string; text: string } {
  const body = (full.body as { content?: string; contentType?: string } | undefined) || {}
  const content = body.content || ""
  const isBase64 = /^[A-Za-z0-9+/]+={0,2}$/.test(content) && content.length > 200
  const decoded = isBase64 ? (() => {
    try { return atob(content) } catch { return content }
  })() : content
  if (body.contentType === "html" || decoded.trim().startsWith("<")) {
    return { html: decoded, text: "" }
  }
  return { html: "", text: decoded }
}

// ── Global search (staged endpoint) ──────────────────────────────────────

export interface SearchResult {
  id: string
  session_id: string
  role: string
  content: string
  created_at: number
  title: string
  snip: string
}

export async function globalSearch(q: string, limit = 50): Promise<{ query: string; results: SearchResult[] }> {
  return apiRequest<{ query: string; results: SearchResult[] }>(
    `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`,
  )
}

// ── Memory + skills viewer (staged endpoints) ────────────────────────────

export interface MemoryPayload {
  memory: string
  user: string
  memory_chars: number
  user_chars: number
}

export interface SkillInfo {
  name: string
  category: string
  description: string
}

export async function fetchMemory(): Promise<MemoryPayload> {
  return apiRequest<MemoryPayload>("/api/memory")
}

export async function fetchSkills(): Promise<{ skills: SkillInfo[] }> {
  return apiRequest<{ skills: SkillInfo[] }>("/api/skills")
}

// ── Conversation export (client-side) ────────────────────────────────────

/** Render a session's messages as a Markdown document. */
export function sessionToMarkdown(
  session: { session_id: string; title?: string },
  messages: { role: string; content: string; created_at?: number }[],
): string {
  const lines = [`# ${session.title || session.session_id}`, ""]
  for (const m of messages) {
    const role = m.role === "user" ? "**User**" : "**Assistant**"
    lines.push(`${role}${m.created_at ? ` · ${new Date(m.created_at * 1000).toISOString()}` : ""}:`, "", m.content || "", "")
  }
  return lines.join("\n")
}

/** Trigger a browser download of a string blob. */
export function downloadBlob(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Fetch the static provider/service definitions.
 */
export async function fetchProviders(): Promise<ProviderDef[]> {
  return apiRequest<ProviderDef[]>("/api/connections/providers")
}

/**
 * Initiate an OAuth connection for a service.
 * Returns the auth URL to open in a new browser tab.
 * When connectionId is given (re-auth of an existing failed connection),
 * the backend reuses that row instead of creating a duplicate.
 */
export async function connectService(
  serviceId: string,
  connectionId?: string,
): Promise<ConnectResponse> {
  return apiRequest<ConnectResponse>(
    `/api/connections/${encodeURIComponent(serviceId)}/connect`,
    {
      method: "POST",
      body: JSON.stringify(connectionId ? { connection_id: connectionId } : {}),
    },
  )
}

/**
 * Fetch bulk re-auth flows for every broken/expired connection.
 * Returns one flow per affected provider (each is a bulk-connect URL
 * covering all of that provider's services).
 */
export interface ReauthFlow {
  provider_id: string
  provider_name: string
  auth_url: string
  state: string
}

export async function reauthAll(): Promise<{ flows: ReauthFlow[] }> {
  return apiRequest<{ flows: ReauthFlow[] }>(
    "/api/connections/reauth-all",
    { method: "POST" },
  )
}

/**
 * Disconnect a service by connection ID.
 */
export interface DisconnectConnectionResponse {
  status: string
  bulk_disconnected?: boolean
  disconnected_count?: number
}

export async function disconnectConnection(
  connectionId: string,
): Promise<DisconnectConnectionResponse> {
  return apiRequest<DisconnectConnectionResponse>(
    `/api/connections/${encodeURIComponent(connectionId)}/disconnect`,
    { method: "POST" },
  )
}

/**
 * Refresh an expiring token for a connection.
 */
export async function refreshConnection(
  connectionId: string,
): Promise<UserConnection> {
  return apiRequest<UserConnection>(
    `/api/connections/${encodeURIComponent(connectionId)}/refresh`,
    { method: "POST" },
  )
}

/** Get stored provider credentials (returns client_id + whether configured) */
export async function getProviderCredentials(
  providerId: string,
): Promise<{ client_id: string; configured: boolean }> {
  return apiRequest(`/api/connections/providers/${encodeURIComponent(providerId)}/credentials`)
}

/** Save provider OAuth credentials */
export async function setProviderCredentials(
  providerId: string,
  clientId: string,
  clientSecret: string,
  siteUrl?: string,
): Promise<{ status: string; client_id: string; configured: boolean; has_site_url?: boolean }> {
  return apiRequest(
    `/api/connections/providers/${encodeURIComponent(providerId)}/credentials`,
    { method: "POST", body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, site_url: siteUrl || "" }) },
  )
}

/** Connect ALL services for a provider at once */
export async function linkAllServices(
  providerId: string,
): Promise<ConnectResponse & { provider_id?: string; services?: string[] }> {
  return apiRequest(
    `/api/connections/${encodeURIComponent(providerId)}/link-all`,
    { method: "POST" },
  )
}

