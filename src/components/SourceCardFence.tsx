import { useState } from "react"
import { ArrowUpRight, CalendarDays, Globe, Quote } from "lucide-react"
import { findSourceByUrl, getFaviconUrl, siteLabel, type Source } from "@/lib/sources"
import type { SourceCardSpec } from "@/lib/sourceCardSpec"

function Favicon({ url, override }: { url: string; override?: string }) {
  const [failed, setFailed] = useState(false)
  const favicon = override || getFaviconUrl(url)

  if (!favicon || failed) return <Globe className="size-4 text-muted-foreground" aria-hidden="true" />
  return (
    <img
      src={favicon}
      alt=""
      className="size-4 rounded-[3px] object-contain"
      onError={() => setFailed(true)}
    />
  )
}

export default function SourceCardFence({ spec, sources }: { spec: SourceCardSpec; sources?: Source[] }) {
  const matched = findSourceByUrl(spec.url, sources)
  const title = spec.title || matched?.title || "Source"
  const domain = new URL(spec.url).hostname.replace(/^www\./, "")
  const publisher = spec.publisher || siteLabel(spec.url) || domain
  const quote = spec.quote || matched?.snippet
  const favicon = matched?.favicon

  return (
    <a
      href={spec.url}
      target="_blank"
      rel="noopener noreferrer"
      className="glass glass-edge group my-3 block overflow-hidden rounded-2xl not-prose no-underline transition-colors duration-200 hover:border-primary/40 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      <div className="px-3.5 pb-3.5 pt-3">
        <div className="flex items-start gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-background/35 ring-1 ring-black/5 dark:ring-white/5">
            <Favicon url={spec.url} override={favicon} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-background/35 px-2 py-0.5 font-medium text-foreground/80">
                <span className="truncate">{publisher}</span>
              </span>
              {spec.date && (
                <span className="inline-flex items-center gap-1 text-muted-foreground/75">
                  <CalendarDays className="size-3" aria-hidden="true" />
                  {spec.date}
                </span>
              )}
              <ArrowUpRight className="ml-auto size-3.5 text-muted-foreground/50 transition-colors group-hover:text-primary" aria-hidden="true" />
            </div>
            <p className="mt-2 text-sm font-medium leading-snug text-foreground transition-colors group-hover:text-primary">
              {title}
            </p>
            <p className="mt-1 truncate text-[11px] text-muted-foreground/70">{domain}</p>
          </div>
        </div>
      </div>

      {quote && (
        <div className="mx-3.5 mb-3 rounded-xl border border-border/50 bg-background/25 px-3 py-2.5">
          <div className="flex gap-2.5">
            <Quote className="mt-0.5 size-3.5 shrink-0 text-primary/75" aria-hidden="true" />
            <blockquote className="min-w-0 text-xs leading-relaxed text-foreground/75">{quote}</blockquote>
          </div>
        </div>
      )}

      {spec.note && (
        <div className="border-t border-border/50 px-3.5 py-2.5">
          <p className="text-xs leading-relaxed text-muted-foreground">{spec.note}</p>
        </div>
      )}
    </a>
  )
}
