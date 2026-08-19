export interface SourceCardSpec {
  title: string
  url: string
  publisher?: string
  date?: string
  quote?: string
  note?: string
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxLength) : undefined
}

/** Parse a self-contained, non-fetching source card specification. */
export function parseSourceCardSpec(code: string): SourceCardSpec | null {
  try {
    const raw = JSON.parse(code)
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null

    const title = optionalText(raw.title, 240)
    const url = optionalText(raw.url, 2000)
    if (!title || !url) return null

    const parsedUrl = new URL(url)
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") return null

    return {
      title,
      url: parsedUrl.toString(),
      publisher: optionalText(raw.publisher, 120),
      date: optionalText(raw.date ?? raw.published, 80),
      quote: optionalText(raw.quote, 900),
      note: optionalText(raw.note, 500),
    }
  } catch {
    return null
  }
}
