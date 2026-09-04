import { useEffect, useMemo, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Download, ExternalLink, FileText, Loader2, Mail, Maximize2 } from "lucide-react"
import { fetchConnectionEmail, decodeGmailHtml, decodeMsBody, localMediaUrl } from "@/api/client"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

export type QuoteKind = "email" | "whatsapp" | "file"

export interface QuoteSpec {
  connection_id?: string
  email_id?: string
  snippet?: string
  chat?: string
  from?: string
  text?: string
  time?: string
  type?: string
  name?: string
  path?: string
  size?: string
  modified?: string
  /** Optional platform override: "whatsapp" (default) | "discord" */
  platform?: string
}

/** Parse a quote fence body. Invalid JSON → null (caller degrades to code block). */
export function parseQuoteSpec(code: string): QuoteSpec | null {
  try {
    const raw = JSON.parse(code.trim())
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
    return raw as QuoteSpec
  } catch {
    return null
  }
}

/** Collapse whitespace runs to single spaces (for snippet matching across line reflow). */
function normalise(s: string): string {
  return s.replace(/\s+/g, " ").trim()
}

function quoteCardClass(): string {
  return "my-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm"
}

/** EmailQuote root: NOT-prose is safe here (body renders in an iframe, no
 *  nested markdown), and it stops the outer prose wrapper's p/img margins
 *  inflating the card. */
function emailCardClass(): string {
  return "not-prose my-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm"
}

/** Provider brand icon (favicon service, same pattern as ConnectionsTab). */
function BrandIcon({ platform, className }: { platform: string; className?: string }) {
  const domain = platform === "discord" ? "discord.com" : "whatsapp.com"
  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
      alt={platform}
      className={cn("size-4 shrink-0 rounded-sm", className)}
      draggable={false}
    />
  )
}

/** Body HTML with the snippet wrapped in <mark> via a DOM text-node walk.
 *  Preserves images/formatting; highlight is best-effort (text-node matching,
 *  whitespace-reflow tolerant). */
function highlightHtmlSnippet(bodyHtml: string, snippet: string): { html: string; found: boolean } {
  const normSnippet = normalise(snippet)
  if (!normSnippet || normSnippet.length < 3) return { html: bodyHtml, found: false }
  let found = false
  try {
    const doc = new DOMParser().parseFromString(`<body>${bodyHtml}</body>`, "text/html")
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    while (walker.nextNode()) nodes.push(walker.currentNode as Text)
    for (const node of nodes) {
      const normNode = normalise(node.nodeValue || "")
      const idx = normNode.indexOf(normSnippet)
      if (idx === -1) continue
      // Map the normalised index back into the raw text (collapse-aware).
      let rawStart = 0
      let normCount = 0
      let pendingSpace = false
      const raw = node.nodeValue || ""
      let rawTarget = -1
      for (let i = 0; i < raw.length; i++) {
        if (normCount >= idx) { rawTarget = i; break }
        if (/\s/.test(raw[i])) {
          pendingSpace = normCount > 0
        } else {
          if (pendingSpace) { normCount++; pendingSpace = false }
          normCount++
        }
      }
      if (rawTarget === -1) rawTarget = 0
      // Find the end of the match in raw text.
      let rawEnd = rawTarget
      let matched = 0
      let nIdx = idx
      let pSpace = false
      for (let i = rawTarget; i < raw.length && matched < normSnippet.length; i++) {
        if (/\s/.test(raw[i])) {
          pSpace = matched > 0
        } else {
          if (pSpace) { matched++; pSpace = false }
          matched++
        }
        rawEnd = i + 1
      }
      const before = raw.slice(0, rawTarget)
      const match = raw.slice(rawTarget, rawEnd)
      const after = raw.slice(rawEnd)
      const mark = doc.createElement("mark")
      mark.className = "rounded bg-yellow-300/70 px-0.5 text-black"
      mark.textContent = match
      const frag = doc.createDocumentFragment()
      frag.append(before, mark, after)
      node.parentNode?.replaceChild(frag, node)
      found = true
      break
    }
    if (found) return { html: doc.body.innerHTML, found: true }
  } catch {
    // fall through
  }
  return { html: bodyHtml, found: false }
}

function EmailBodyFrame({ html, snippet }: { html: string; snippet?: string }) {
  const { html: highlighted, found } = useMemo(
    () => (snippet ? highlightHtmlSnippet(html, snippet) : { html, found: true }),
    [html, snippet],
  )
  return (
    <div>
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
        </style></head><body>${highlighted}</body></html>`}
        className="h-full min-h-40 w-full border-0"
      />
      {snippet && !found && (
        <div className="mt-2">
          <p className="text-[10px] font-medium text-muted-foreground/70">Quoted snippet:</p>
          <p className="mt-1 whitespace-pre-wrap rounded-lg border border-yellow-400/30 bg-yellow-400/10 p-2 text-xs text-foreground/90">
            {snippet}
          </p>
        </div>
      )}
    </div>
  )
}

function EmailQuote({ spec }: { spec: QuoteSpec }) {
  const [data, setData] = useState<{
    state: "loading" | "ok" | "error"
    subject?: string
    from?: string
    date?: string
    html?: string
    text?: string
  }>({ state: "loading" })
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!spec.connection_id || !spec.email_id) {
      setData({ state: "error" })
      return
    }
    fetchConnectionEmail(spec.connection_id, spec.email_id)
      .then((full: Record<string, unknown>) => {
        if (cancelled) return
        let subject = ""
        let from = ""
        let date = ""
        let html = ""
        let text = ""
        if (full.payload && typeof full.payload === "object") {
          // Gmail full format
          html = decodeGmailHtml(full)
          const headers = ((full as { payload?: { headers?: { name: string; value: string }[] } }).payload?.headers) || []
          for (const h of headers) {
            const n = h.name.toLowerCase()
            if (n === "subject") subject = h.value
            else if (n === "from") from = h.value
            else if (n === "date") date = h.value
          }
        } else {
          // Microsoft Graph
          const msg = full as {
            subject?: string
            from?: { emailAddress?: { address?: string } }
            receivedDateTime?: string
            body?: { content?: string; contentType?: string }
          }
          subject = msg.subject || ""
          from = msg.from?.emailAddress?.address || ""
          date = msg.receivedDateTime || ""
          const decoded = decodeMsBody(full)
          html = decoded.html
          text = decoded.text
        }
        setData({ state: "ok", subject, from, date, html, text })
      })
      .catch(() => {
        if (!cancelled) setData({ state: "error" })
      })
    return () => {
      cancelled = true
    }
  }, [spec.connection_id, spec.email_id])

  if (data.state === "loading") {
    return (
      <div className={`${emailCardClass()} flex items-center gap-2 text-xs text-muted-foreground`}>
        <Loader2 className="size-4 animate-spin text-accent-text" />
        Loading email…
      </div>
    )
  }

  // Fallback: render the snippet with a stale note (live fetch failed).
  if (data.state === "error" || (!data.html && !data.text)) {
    return (
      <div className={emailCardClass()}>
        <div className="flex items-center gap-2">
          <Mail className="size-4 shrink-0 text-accent-text" />
          <span className="truncate text-sm font-medium text-foreground">{data.subject || "Email"}</span>
        </div>
        {spec.snippet && (
          <p className="mt-2 whitespace-pre-wrap rounded-lg border border-border/40 bg-muted/30 p-2.5 text-xs text-foreground/90">
            {spec.snippet}
          </p>
        )}
        <p className="mt-1.5 text-[10px] text-muted-foreground/60">
          Original unavailable (connection may have been re-linked) — showing quoted snippet
        </p>
      </div>
    )
  }

  return (
    <div className={emailCardClass()}>
      <div className="flex items-center gap-2">
        <Mail className="size-4 shrink-0 text-accent-text" />
        <span className="min-w-0 truncate text-sm font-medium text-foreground" title={data.subject}>
          {data.subject}
        </span>
        <button
          type="button"
          onClick={() => setFullscreen(true)}
          className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-border/60 px-1.5 py-1 text-[10px] text-foreground/70 transition-colors hover:bg-accent"
          title="Open fullscreen"
        >
          <Maximize2 className="size-3" /> Fullscreen
        </button>
      </div>
      {(data.from || data.date) && (
        <p className="mt-1 text-[10px] text-muted-foreground/70">
          {data.from}
          {data.from && data.date ? " · " : ""}
          {data.date}
        </p>
      )}
      {data.html ? (
        <div className="mt-2 max-h-96 overflow-hidden rounded-lg border border-border/40 bg-white">
          <EmailBodyFrame html={data.html} snippet={spec.snippet} />
        </div>
      ) : (
        <div className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border/40 bg-muted/20 p-2.5 text-xs leading-relaxed text-foreground/90">
          {data.text}
          {spec.snippet && !data.text.includes(spec.snippet) && (
            <p className="mt-2 rounded-lg border border-yellow-400/30 bg-yellow-400/10 p-2 text-foreground/90">
              <span className="font-medium">Quoted snippet:</span> {spec.snippet}
            </p>
          )}
        </div>
      )}

      <Dialog open={fullscreen} onOpenChange={setFullscreen}>
        <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-[min(1500px,92vw)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Mail className="size-4 text-accent-text" />
              <span className="truncate">{data.subject}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-border/40 bg-white">
            {data.html ? (
              <iframe
                title="Email body (fullscreen)"
                sandbox="allow-same-origin"
                srcDoc={`<!doctype html><html><head><style>
                  body { font-family: system-ui, sans-serif; font-size: 14px; line-height: 1.6; color: #111; padding: 24px; margin: 0; }
                  img { max-width: 100%; height: auto; }
                  a { color: #1a56db; }
                  pre, code { white-space: pre-wrap; word-break: break-word; }
                  blockquote { border-left: 3px solid #ccc; margin: 8px 0; padding-left: 10px; color: #555; }
                  table { border-collapse: collapse; max-width: 100%; }
                  table[border="1"] td, table[border="1"] th { border: 1px solid #ddd; padding: 4px 8px; }
                </style></head><body>${data.html}</body></html>`}
                className="h-full min-h-[70vh] w-full border-0"
              />
            ) : (
              <pre className="h-full overflow-y-auto whitespace-pre-wrap p-4 text-xs leading-relaxed">{data.text}</pre>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const PLATFORM_STYLES: Record<string, { box: string; accent: string; label: string }> = {
  whatsapp: {
    box: "border-[#25D366]/30 bg-[#25D366]/10",
    accent: "text-[#25D366]",
    label: "WhatsApp",
  },
  discord: {
    box: "border-[#5865F2]/30 bg-[#5865F2]/10",
    accent: "text-[#5865F2]",
    label: "Discord",
  },
}

function WhatsAppQuote({ spec }: { spec: QuoteSpec }) {
  const platform = spec.platform === "discord" ? "discord" : "whatsapp"
  const style = PLATFORM_STYLES[platform]
  return (
    <div className={cn("not-prose my-3 flex items-start gap-2.5 rounded-xl border px-4 py-3", style.box)}>
      <BrandIcon platform={platform} className="mt-0.5" />
      <div className="min-w-0 flex-1 text-sm text-foreground/90">
        <span className="font-medium text-foreground">{spec.chat || spec.from || style.label}</span>
        {spec.time && (
          <span className="ml-1.5 text-[10px] font-normal text-muted-foreground/60">{spec.time}</span>
        )}
        {spec.text && <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{spec.text}</p>}
      </div>
    </div>
  )
}

function FileQuote({ spec }: { spec: QuoteSpec }) {
  const url = spec.path ? localMediaUrl(spec.path) : null
  const [preview, setPreview] = useState<{ kind: "image" | "md" | "text" | "none"; text?: string }>({ kind: "none" })
  const [fullscreen, setFullscreen] = useState(false)

  const isImage = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(spec.name || "")
  const isMarkdown = /\.(md|markdown)$/i.test(spec.name || "")
  const isText =
    !isImage &&
    !isMarkdown &&
    /\.(txt|log|json|py|ts|tsx|js|css|html|yaml|yml|toml|ini|csv|xml|sh)$/i.test(spec.name || "")

  useEffect(() => {
    let cancelled = false
    if (!url) return
    if (isImage) {
      setPreview({ kind: "image" })
      return
    }
    if (!isMarkdown && !isText) return
    fetch(url)
      .then((r) => (r.ok ? r.text() : ""))
      .then((t) => {
        if (!cancelled && t) setPreview({ kind: isMarkdown ? "md" : "text", text: t.slice(0, 60000) })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [url, isImage, isMarkdown, isText])

  const canPreview = isImage || isMarkdown || isText

  const fullscreenDialog = fullscreen && (
    <Dialog open={fullscreen} onOpenChange={setFullscreen}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-[min(1500px,92vw)]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <FileText className="size-4 text-accent-text" />
            <span className="truncate">{spec.name}</span>
          </DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {preview.kind === "md" && preview.text ? (
            <div className="prose-sm max-w-none">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.text}</ReactMarkdown>
            </div>
          ) : preview.kind === "text" && preview.text ? (
            <pre className="whitespace-pre-wrap text-xs leading-relaxed">{preview.text}</pre>
          ) : preview.kind === "image" && url ? (
            <img src={url} alt={spec.name || ""} className="max-h-[70vh] rounded-lg object-contain" />
          ) : (
            <p className="mb-0 text-xs text-muted-foreground/60">No preview available.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )

  return (
    <div className={quoteCardClass()}>
      {fullscreenDialog}
      <div className="flex items-center gap-2">
        <FileText className="size-4 shrink-0 text-accent-text" />
        <span className="min-w-0 truncate text-sm font-medium text-foreground" title={spec.name}>
          {spec.name}
        </span>
        {url && (
          <a
            href={url}
            download={spec.name}
            className="no-underline ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[10px] text-strong transition-colors hover:bg-accent"
            title="Download"
          >
            <Download className="size-3" /> Download
          </a>
        )}
      </div>
      <p className="mb-0 mt-1 text-[10px] text-muted-foreground/70">
        {[spec.size, spec.type, spec.modified].filter(Boolean).join(" · ")}
      </p>
      {canPreview && (
        <button
          type="button"
          onClick={() => setFullscreen(true)}
          className="mt-1.5 inline-flex items-center gap-1 text-[10px] text-accent-text hover:underline"
          title="Open fullscreen"
        >
          <Maximize2 className="size-3" /> View file
        </button>
      )}
      {preview.kind === "md" && preview.text ? (
        <div className="prose-sm mt-2 max-h-64 overflow-y-auto rounded-lg border border-border/40 bg-muted/20 p-2.5 text-xs">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.text.slice(0, 8000)}</ReactMarkdown>
        </div>
      ) : preview.kind === "text" && preview.text ? (
        <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border/40 bg-muted/20 p-2.5 text-[10px] leading-relaxed">
          {preview.text.slice(0, 4000)}
        </pre>
      ) : preview.kind === "image" && url ? (
        <img src={url} alt={spec.name || ""} className="mb-0 mt-2 max-h-48 rounded-lg object-contain" />
      ) : !canPreview && url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="no-underline mt-1.5 inline-flex items-center gap-1 text-[10px] text-accent-text hover:underline"
        >
          <ExternalLink className="size-3" /> View file
        </a>
      ) : null}
    </div>
  )
}

export default function QuoteCard({ kind, spec }: { kind: QuoteKind; spec: QuoteSpec }) {
  if (kind === "email") return <EmailQuote spec={spec} />
  if (kind === "whatsapp") return <WhatsAppQuote spec={spec} />
  return <FileQuote spec={spec} />
}
