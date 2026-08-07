/**
 * Shared source helpers — used by SourcesPanel and CitationChip.
 *
 * A "source" is a web result the agent consumed during a turn (search hit,
 * browsed page, extracted URL). CitationChip matches `[n](url)` citations in
 * message markdown against the message's source list by URL.
 */

export interface Source {
  title?: string
  url?: string
  /** Optional explicit favicon URL override (e.g. from the search API). */
  favicon?: string
  snippet?: string
}

export function extractDomain(url?: string): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

/**
 * Favicon URL with transparency. DuckDuckGo's favicon service handles this
 * better than Google's s2 API (no baked-in white background).
 */
export function getFaviconUrl(url?: string): string | undefined {
  const domain = extractDomain(url)
  if (!domain) return undefined
  return `https://icons.duckduckgo.com/ip3/${domain}.ico`
}

function safeUrl(raw?: string): URL | null {
  if (!raw) return null
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

/**
 * Normalise a URL for matching: lowercased host (www. stripped), path kept,
 * query/hash/trailing-slash dropped. Scheme-less input is tolerated.
 */
export function normalizeSourceUrl(raw?: string): string | null {
  const url = safeUrl(raw)
  if (!url) return null
  const host = url.hostname.replace(/^www\./, "").toLowerCase()
  const path = url.pathname.replace(/\/+$/, "") || "/"
  return `${host}${path}`
}

/**
 * Find the source matching a citation link, best-effort in three tiers:
 * 1. exact normalised match (host + path)
 * 2. host + path, tolerating query strings in the source URL
 * 3. host only
 * Returns undefined when nothing matches (caller renders a bare chip).
 */
export function findSourceByUrl(link: string, sources?: Source[]): Source | undefined {
  if (!sources?.length || !link) return undefined
  const target = safeUrl(link)
  if (!target) return undefined
  const targetHost = target.hostname.replace(/^www\./, "").toLowerCase()
  const targetPath = target.pathname.replace(/\/+$/, "") || "/"

  // 1) exact
  const exact = sources.find((s) => normalizeSourceUrl(s.url) === normalizeSourceUrl(link))
  if (exact) return exact

  // 2) host + path (query strings allowed)
  const hostPath = sources.find((s) => {
    const u = safeUrl(s.url)
    if (!u) return false
    const h = u.hostname.replace(/^www\./, "").toLowerCase()
    const p = u.pathname.replace(/\/+$/, "") || "/"
    return h === targetHost && p === targetPath
  })
  if (hostPath) return hostPath

  // 3) host only
  return sources.find((s) => {
    const u = safeUrl(s.url)
    if (!u) return false
    return u.hostname.replace(/^www\./, "").toLowerCase() === targetHost
  })
}

/** Extract [n](url) citations from markdown text, in order of appearance. */
export function extractCitations(text?: string): Array<{ number: number; url: string }> {
  if (!text) return []
  const out: Array<{ number: number; url: string }> = []
  const re = /\[(\d{1,2})\]\((https?:\/\/[^)\s]+)\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const n = parseInt(m[1], 10)
    if (n >= 1 && n <= 99) out.push({ number: n, url: m[2] })
  }
  return out
}

/**
 * Reorder sources so the panel numbering matches the [n](url) citations in
 * the message text: cited sources first, sorted by citation number ascending
 * (so text [1] is #1 in the list), then uncited sources in their original
 * order. A URL's ranking uses its FIRST citation number.
 */
export function orderSourcesByCitations(sources: Source[] | undefined, messageText?: string): Source[] {
  if (!sources?.length) return sources ?? []
  const cites = extractCitations(messageText)
  if (cites.length === 0) return sources

  const firstNumberByUrl = new Map<string, number>()
  for (const c of cites) {
    const norm = normalizeSourceUrl(c.url)
    if (norm && !firstNumberByUrl.has(norm)) firstNumberByUrl.set(norm, c.number)
  }

  const cited: Array<{ source: Source; number: number }> = []
  const uncited: Source[] = []
  for (const s of sources) {
    const norm = s.url ? normalizeSourceUrl(s.url) : null
    const num = norm ? firstNumberByUrl.get(norm) : undefined
    if (num !== undefined) cited.push({ source: s, number: num })
    else uncited.push(s)
  }

  cited.sort((a, b) => a.number - b.number)
  return [...cited.map((c) => c.source), ...uncited]
}

const GENERIC_LABEL_PREFIXES = new Set([
  "www", "en", "de", "fr", "es", "it", "ru", "m", "mobile",
  "blog", "docs", "support", "help", "api", "app", "apps", "news",
])

/** Short human label for a URL, e.g. "wikipedia" for en.wikipedia.org. */
export function siteLabel(url?: string): string {
  const domain = extractDomain(url)
  if (!domain) return ""
  const parts = domain.replace(/^www\./, "").split(".")
  let i = 0
  while (i < parts.length - 1 && GENERIC_LABEL_PREFIXES.has(parts[i])) i++
  return parts[i] || parts[0]
}
