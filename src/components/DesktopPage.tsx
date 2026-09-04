import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { motion, AnimatePresence } from "framer-motion"
import {
  AlertCircle,
  Check,
  Clipboard,
  Copy,
  Keyboard,
  Loader2,
  Maximize2,
  Monitor,
  RefreshCw,
  Send,
  SlidersHorizontal,
  X,
} from "lucide-react"
import RFB from "@novnc/novnc"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { createVncTicket, websocketUrl } from "../api/client"

interface DesktopPageProps {
  onClose: () => void
}

type ConnectionState = "connecting" | "connected" | "disconnected" | "error"
type ViewportMode = "fit" | "native"

// The VNC server remains password-protected. This is supplied to noVNC at
// connection time only, so the user never sees a second password prompt and
// the value is never written to localStorage.
const VNC_PASSWORD = "tlockwood123"
const RFB_DISCONNECT_TIMEOUT_MS = 1200
const DESKTOP_PANEL_WIDTH_KEY = "webchat_remote_desktop_width"
const DESKTOP_PANEL_MIN = 420
const DESKTOP_PANEL_MAX = 900

function clampPanelWidth(value: number): number {
  if (!Number.isFinite(value)) return 720
  return Math.min(DESKTOP_PANEL_MAX, Math.max(DESKTOP_PANEL_MIN, Math.round(value)))
}

function initialPanelWidth(): number {
  if (typeof window === "undefined") return 720
  try {
    const stored = parseInt(localStorage.getItem(DESKTOP_PANEL_WIDTH_KEY) || "", 10)
    if (Number.isFinite(stored)) return clampPanelWidth(stored)
  } catch {
    // Storage is optional.
  }
  return clampPanelWidth(window.innerWidth * 0.42)
}

function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.innerWidth < 768)

  useEffect(() => {
    const update = () => setNarrow(window.innerWidth < 768)
    window.addEventListener("resize", update)
    return () => window.removeEventListener("resize", update)
  }, [])

  return narrow
}

function statusLabel(status: ConnectionState): string {
  if (status === "connected") return "Connected"
  if (status === "connecting") return "Connecting"
  if (status === "error") return "Connection failed"
  return "Disconnected"
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return "Unable to connect to the remote desktop"
}

function disconnectRfb(rfb: RFB | null): Promise<void> {
  if (!rfb) return Promise.resolve()

  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      rfb.removeEventListener("disconnect", finish)
      resolve()
    }
    const timeout = window.setTimeout(finish, RFB_DISCONNECT_TIMEOUT_MS)

    rfb.addEventListener("disconnect", finish)
    try {
      rfb.disconnect()
    } catch {
      finish()
    }
  })
}

export default function DesktopPage({ onClose }: DesktopPageProps) {
  const narrowViewport = useNarrowViewport()
  const screenRef = useRef<HTMLDivElement>(null)
  const screenShellRef = useRef<HTMLDivElement>(null)
  const rfbRef = useRef<RFB | null>(null)
  const viewOnlyRef = useRef(false)
  const viewportModeRef = useRef<ViewportMode>("fit")
  const panelWidthRef = useRef(initialPanelWidth())
  const [panelWidth, setPanelWidth] = useState(panelWidthRef.current)
  const [panelDragging, setPanelDragging] = useState(false)
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const [status, setStatus] = useState<ConnectionState>("connecting")
  const [error, setError] = useState<string | null>(null)
  const [desktopName, setDesktopName] = useState("")
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const [actionsOpen, setActionsOpen] = useState(!narrowViewport)
  const [viewOnly, setViewOnly] = useState(false)
  const [viewportMode, setViewportMode] = useState<ViewportMode>("fit")
  const [clipboardText, setClipboardText] = useState("")
  const [actionNotice, setActionNotice] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    let instance: RFB | null = null

    const connect = async () => {
      setStatus("connecting")
      setError(null)
      setActionNotice(null)
      setDesktopName("")
      setClipboardText("")
      screenRef.current?.replaceChildren()

      try {
        const ticket = await createVncTicket()
        if (!active || !screenRef.current) return

        // Keep the drawer at a real width while it animates with translateX.
        // noVNC can therefore measure its screen immediately instead of
        // starting in an element whose width is animated from zero.
        instance = new RFB(
          screenRef.current,
          websocketUrl(`/api/vnc/ws?ticket=${encodeURIComponent(ticket.ticket)}`),
          {
            shared: false,
            // The authenticated aiohttp bridge does not negotiate a named
            // WebSocket subprotocol. noVNC still sends/receives binary frames
            // with its default protocol list; requesting "binary" here makes
            // Chromium/aiohttp reject the handshake before RFB starts.
            credentials: { password: VNC_PASSWORD },
          },
        )
        instance.scaleViewport = viewportModeRef.current === "fit"
        instance.clipViewport = viewportModeRef.current === "native"
        instance.dragViewport = viewportModeRef.current === "native"
        instance.resizeSession = false
        instance.showDotCursor = true
        instance.viewOnly = viewOnlyRef.current
        rfbRef.current = instance

        instance.addEventListener("connect", () => {
          if (!active) return
          setStatus("connected")
          setError(null)
        })
        instance.addEventListener("disconnect", (event) => {
          if (!active) return
          const detail = (event as CustomEvent<{ clean?: boolean }>).detail
          setStatus("disconnected")
          if (!detail?.clean) setError("The desktop connection closed unexpectedly.")
        })
        instance.addEventListener("credentialsrequired", () => {
          if (!active) return
          setStatus("error")
          setError("The remote desktop could not be pre-authenticated.")
        })
        instance.addEventListener("securityfailure", (event) => {
          if (!active) return
          const detail = (event as CustomEvent<{ reason?: string }>).detail
          setStatus("error")
          setError(detail?.reason || "The remote desktop password was rejected.")
        })
        instance.addEventListener("desktopname", (event) => {
          if (!active) return
          const detail = (event as CustomEvent<{ name?: string }>).detail
          if (detail?.name) setDesktopName(detail.name)
        })
        instance.addEventListener("clipboard", (event) => {
          if (!active) return
          const detail = (event as CustomEvent<{ text?: string }>).detail
          if (typeof detail?.text !== "string") return
          setClipboardText(detail.text)
          setActionNotice("Received clipboard text from the desktop.")
        })

        // The transform animation does not affect layout, but this second
        // measurement also covers a browser restoring the drawer from a
        // backgrounded tab while the first ResizeObserver callback was paused.
        window.requestAnimationFrame(() => {
          if (active && rfbRef.current === instance && instance) {
            instance.scaleViewport = viewportModeRef.current === "fit"
          }
        })
      } catch (caught) {
        if (!active) return
        setStatus("error")
        setError(errorMessage(caught))
      }
    }

    void connect()

    return () => {
      active = false
      if (rfbRef.current === instance) rfbRef.current = null
      instance?.disconnect()
    }
  }, [connectionAttempt])

  const reconnect = useCallback(() => {
    rfbRef.current?.disconnect()
    setConnectionAttempt((value) => value + 1)
  }, [])

  const closeDesktop = useCallback(async () => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    const instance = rfbRef.current
    await disconnectRfb(instance)
    if (rfbRef.current === instance) rfbRef.current = null
    onClose()
  }, [onClose])

  const enterFullscreen = useCallback(async () => {
    try {
      await screenShellRef.current?.requestFullscreen()
    } catch {
      setError("The browser did not allow fullscreen mode.")
    }
  }, [])

  const startPanelDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (narrowViewport || event.button !== 0) return
    event.preventDefault()
    setPanelDragging(true)
    const startX = event.clientX
    const startWidth = panelWidthRef.current

    const onMove = (moveEvent: PointerEvent) => {
      const nextWidth = clampPanelWidth(startWidth + (startX - moveEvent.clientX))
      panelWidthRef.current = nextWidth
      setPanelWidth(nextWidth)
    }
    const onUp = () => {
      setPanelDragging(false)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
      try {
        localStorage.setItem(DESKTOP_PANEL_WIDTH_KEY, String(panelWidthRef.current))
      } catch {
        // Storage is optional.
      }
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"
  }, [narrowViewport])

  const sendCtrlAltDel = useCallback(() => {
    if (status !== "connected" || !rfbRef.current) return
    if (viewOnlyRef.current) {
      setActionNotice("Turn off View only before sending keyboard actions.")
      return
    }
    rfbRef.current.sendCtrlAltDel()
    setActionNotice("Ctrl+Alt+Del sent to the desktop.")
  }, [status])

  const toggleViewOnly = useCallback(() => {
    const next = !viewOnlyRef.current
    viewOnlyRef.current = next
    setViewOnly(next)
    if (rfbRef.current) rfbRef.current.viewOnly = next
    setActionNotice(next ? "Input disabled: View only is on." : "Keyboard and pointer input enabled.")
  }, [])

  const changeViewportMode = useCallback((mode: ViewportMode) => {
    viewportModeRef.current = mode
    setViewportMode(mode)
    const instance = rfbRef.current
    if (instance) {
      instance.scaleViewport = mode === "fit"
      instance.clipViewport = mode === "native"
      instance.dragViewport = mode === "native"
    }
  }, [])

  const sendClipboard = useCallback(() => {
    if (status !== "connected" || !rfbRef.current) return
    if (viewOnlyRef.current) {
      setActionNotice("Turn off View only before sending clipboard text.")
      return
    }
    rfbRef.current.clipboardPasteFrom(clipboardText)
    setActionNotice("Clipboard text sent to the desktop.")
  }, [clipboardText, status])

  const pasteLocalClipboard = useCallback(async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      setActionNotice("The browser does not provide clipboard access.")
      return
    }
    try {
      const text = await navigator.clipboard.readText()
      setClipboardText(text)
      if (status === "connected" && rfbRef.current && !viewOnlyRef.current) {
        rfbRef.current.clipboardPasteFrom(text)
        setActionNotice("Local clipboard text pasted into the desktop.")
      } else {
        setActionNotice("Local clipboard text loaded. Send it when the desktop is interactive.")
      }
    } catch {
      setActionNotice("Clipboard permission was denied by the browser.")
    }
  }, [status])

  const copyToLocalClipboard = useCallback(async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
      setActionNotice("The browser does not provide clipboard access.")
      return
    }
    try {
      await navigator.clipboard.writeText(clipboardText)
      setActionNotice("Clipboard text copied to the local device.")
    } catch {
      setActionNotice("Clipboard permission was denied by the browser.")
    }
  }, [clipboardText])

  const statusColour = status === "connected"
    ? "text-emerald-500"
    : status === "error"
      ? "text-destructive"
      : "text-muted-foreground"

  return (
    <>
      {narrowViewport && (
        <motion.button
          type="button"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={() => void closeDesktop()}
          className="fixed inset-0 z-30 bg-background/30"
          aria-label="Close remote desktop"
        />
      )}

      <motion.div
        initial={narrowViewport ? { x: "100%" } : { width: 0 }}
        animate={narrowViewport ? { x: 0 } : { width: panelWidth }}
        exit={narrowViewport ? { x: "100%" } : { width: 0 }}
        transition={panelDragging ? { duration: 0 } : { type: "tween", duration: 0.28, ease: "easeInOut" }}
        className={cn(
          "h-full overflow-hidden",
          narrowViewport
            ? "fixed inset-y-0 right-0 z-40 w-full max-w-full"
            : "relative z-40 shrink-0",
        )}
        aria-label="Remote desktop viewer"
      >
        <aside className="relative flex h-full w-full min-w-0 flex-col border-l border-border/70 bg-background shadow-2xl">
          {!narrowViewport && (
            <div
              onPointerDown={startPanelDrag}
              className={cn(
                "absolute -left-1 top-0 z-30 h-full w-1.5 cursor-col-resize touch-none",
                panelDragging ? "bg-primary/50" : "bg-transparent hover:bg-primary/30",
              )}
              title="Drag to resize"
            />
          )}

          <header className="glass z-20 flex shrink-0 items-center justify-between border-x-0 border-t-0 border-b border-border/40 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Monitor className="size-4 shrink-0 text-accent-text" />
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
                  <span>Remote desktop</span>
                  {desktopName && (
                    <span className="truncate text-xs font-normal text-muted-foreground">{desktopName}</span>
                  )}
                </div>
                <div className={`flex items-center gap-1.5 text-[11px] ${statusColour}`}>
                  <span className="size-1.5 rounded-full bg-current" />
                  {statusLabel(status)}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant={actionsOpen ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setActionsOpen((value) => !value)}
                disabled={closing}
                title="Show desktop actions and clipboard"
                aria-label="Show desktop actions and clipboard"
                aria-expanded={actionsOpen}
              >
                <SlidersHorizontal className="size-3.5" />
                <span className="hidden sm:inline">Actions</span>
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={reconnect}
                disabled={closing}
                title="Reconnect desktop"
                aria-label="Reconnect desktop"
              >
                <RefreshCw className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={enterFullscreen}
                disabled={closing}
                title="Fullscreen desktop"
                aria-label="Fullscreen desktop"
              >
                <Maximize2 className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => void closeDesktop()}
                disabled={closing}
                title="Close remote desktop"
                aria-label="Close remote desktop"
              >
                <X className="size-4" />
              </Button>
            </div>
          </header>

          <AnimatePresence initial={false}>
            {actionsOpen && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="shrink-0 overflow-hidden border-b border-border/70"
              >
                <div className="grid gap-3 p-3 md:grid-cols-[minmax(170px,0.8fr)_minmax(0,1.2fr)]">
                  <div className="min-w-0">
                    <p className="text-xs font-medium">Desktop actions</p>
                    <p className="mt-1 text-[11px] leading-4 text-muted-foreground">Send keys, change input mode, or adjust the viewport.</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={sendCtrlAltDel}
                        disabled={status !== "connected" || closing}
                        title="Send Ctrl-Alt-Delete"
                      >
                        <Keyboard className="size-3.5" /> Ctrl-Alt-Del
                      </Button>
                      <Button
                        variant={viewOnly ? "secondary" : "outline"}
                        size="sm"
                        onClick={toggleViewOnly}
                        disabled={status !== "connected" || closing}
                        aria-pressed={viewOnly}
                        title="Toggle keyboard and pointer input"
                      >
                        <Monitor className="size-3.5" /> {viewOnly ? "View only" : "Interactive"}
                      </Button>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Button
                        variant={viewportMode === "fit" ? "secondary" : "outline"}
                        size="sm"
                        onClick={() => changeViewportMode("fit")}
                        aria-pressed={viewportMode === "fit"}
                      >
                        Fit to viewer
                      </Button>
                      <Button
                        variant={viewportMode === "native" ? "secondary" : "outline"}
                        size="sm"
                        onClick={() => changeViewportMode("native")}
                        aria-pressed={viewportMode === "native"}
                      >
                        Native size
                      </Button>
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium">Clipboard</p>
                        <p className="mt-1 text-[11px] leading-4 text-muted-foreground">Remote copy events appear here. Edit the text before sending it back.</p>
                      </div>
                      <Clipboard className="size-4 shrink-0 text-muted-foreground" />
                    </div>
                    <textarea
                      value={clipboardText}
                      onChange={(event) => setClipboardText(event.target.value)}
                      rows={3}
                      placeholder="Clipboard text"
                      className="mt-2 w-full resize-y rounded-md border border-input bg-background/70 px-2.5 py-2 font-mono text-xs leading-5 outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label="Remote desktop clipboard text"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void pasteLocalClipboard()}
                        disabled={closing}
                        title="Read the local clipboard and paste it into the desktop"
                      >
                        <Clipboard className="size-3.5" /> Paste local
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={sendClipboard}
                        disabled={status !== "connected" || viewOnly || closing}
                        title="Send the text to the remote desktop clipboard"
                      >
                        <Send className="size-3.5" /> Send to desktop
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void copyToLocalClipboard()}
                        disabled={!clipboardText || closing}
                        title="Copy the text to the local clipboard"
                      >
                        <Copy className="size-3.5" /> Copy locally
                      </Button>
                    </div>
                    {actionNotice && <p className="mt-1.5 text-[11px] text-muted-foreground">{actionNotice}</p>}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex min-h-0 flex-1 flex-col p-2">
            <div
              ref={screenShellRef}
              data-vnc-viewer="true"
              className="relative flex min-h-[240px] min-w-0 flex-1 overflow-hidden rounded-lg border border-border/50 bg-black shadow-sm"
            >
              <div ref={screenRef} className="vnc-screen h-full min-h-0 w-full select-none" />
              {status !== "connected" && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]">
                  <div className="flex max-w-md flex-col items-center gap-2 rounded-lg border border-border/50 bg-card/95 px-4 py-3 text-center shadow-lg">
                    {status === "error" ? (
                      <AlertCircle className="size-4 text-destructive" />
                    ) : (
                      <Loader2 className="size-4 animate-spin text-accent-text" />
                    )}
                    <p className="text-sm">
                      {status === "error" ? "Desktop unavailable" : `${statusLabel(status)}…`}
                    </p>
                    {error && <p className="text-xs text-muted-foreground">{error}</p>}
                    {status === "error" && (
                      <Button variant="outline" size="sm" onClick={reconnect} disabled={closing}>
                        Reconnect
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
            <p className="shrink-0 px-1 pt-2 text-[11px] text-muted-foreground">
              Click inside the desktop to interact. The remote session disconnects when this viewer closes.
            </p>
          </div>
        </aside>
      </motion.div>
    </>
  )
}
