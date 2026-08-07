import { Globe } from "lucide-react"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { extractDomain, findSourceByUrl, getFaviconUrl, siteLabel, type Source } from "@/lib/sources"

interface CitationChipProps {
  href: string
  index: number
  sources?: Source[]
}

/**
 * Inline citation chip for [n](url) markdown.
 *
 * Layout: [favicon] sitename [n], sized to match the surrounding text
 * (inherits body font-size, leading-none, no vertical padding, align-middle).
 * The sitename is capped at 10ch and fades out (mask gradient) instead of
 * ellipsising; short names never reach the fade zone.
 *
 * `not-prose` is required: Tailwind Typography applies vertical margins to
 * every <img> inside prose, which would otherwise inflate the chip's height
 * ~4x (14px content rendered in a 64px box). `my-0` on the img is the same
 * fix at the element level, kept as insurance.
 *
 * Clicking opens the URL in a new tab (keeps the <a href target=_blank>
 * underneath).
 */
export default function CitationChip({ href, index, sources }: CitationChipProps) {
  const matched = findSourceByUrl(href, sources)
  const url = matched?.url ?? href
  const faviconSrc = matched?.favicon ?? getFaviconUrl(url)
  const domain = extractDomain(url) ?? href
  const label = siteLabel(url)
  const title = matched?.title?.trim() || domain
  const snippet = matched?.snippet?.trim()

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="not-prose mx-0.5 inline-flex items-center gap-[0.3em] rounded-[0.375em] border border-border/60 bg-card px-[0.45em] py-0 align-middle text-[inherit] font-semibold leading-none text-foreground no-underline transition-colors hover:bg-accent"
          >
            {faviconSrc ? (
              <img
                src={faviconSrc}
                alt=""
                className="my-0 h-[1em] w-[1em] rounded-[0.15em] object-contain"
                onError={(e) => {
                  ;(e.currentTarget as HTMLImageElement).style.display = "none"
                }}
              />
            ) : (
              <Globe className="my-0 h-[1em] w-[1em] text-muted-foreground" />
            )}
            {label && (
              <span className="max-w-[10ch] overflow-hidden whitespace-nowrap text-[0.85em] font-normal text-muted-foreground [mask-image:linear-gradient(to_right,black,black_5ch,transparent_10ch)]">
                {label}
              </span>
            )}
            <span className="text-[0.85em] font-normal text-muted-foreground">{index}</span>
          </a>
        </TooltipTrigger>
        <TooltipContent side="top" align="center" className="max-w-xs">
          <div className="space-y-0.5">
            <p className="text-xs font-medium leading-snug text-popover-foreground line-clamp-2">{title}</p>
            {snippet ? (
              <p className="text-[11px] leading-snug text-muted-foreground line-clamp-2">{snippet}</p>
            ) : (
              <p className="break-all text-[11px] leading-snug text-muted-foreground line-clamp-1">{domain}</p>
            )}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
