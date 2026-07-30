import { AnimatePresence, motion } from "framer-motion"
import { useState } from "react"
import { ChevronDown, ExternalLink, Globe, Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"

interface Source {
  title?: string
  url?: string
  favicon?: string
  snippet?: string
}

interface SourcesPanelProps {
  sources: Source[]
  className?: string
}

function extractDomain(url?: string): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.hostname
  } catch {
    return null
  }
}

/**
 * Favicon URL that returns PNG with transparency.
 * DuckDuckGo's favicon service handles this well.
 */
function getFaviconUrl(url?: string): string | undefined {
  const domain = extractDomain(url)
  if (!domain) return undefined
  // DuckDuckGo returns transparent PNG favicons — better than Google's s2
  return `https://icons.duckduckgo.com/ip3/${domain}.ico`
}

const cardVariants = {
  hidden: { opacity: 0, y: 12, scale: 0.97 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      type: "spring",
      stiffness: 200,
      damping: 22,
      delay: i * 0.06,
    },
  }),
  exit: { opacity: 0, y: -8, scale: 0.97, transition: { duration: 0.15 } },
}

const chevronVariants = {
  collapsed: { rotate: 0 },
  expanded: { rotate: 180 },
}

function FaviconThumb({ source, size = "sm" }: { source: Source; size?: "sm" | "xs" }) {
  const domain = extractDomain(source.url)
  const faviconSrc = source.favicon ?? getFaviconUrl(source.url)
  const dim = size === "xs" ? "h-4 w-4" : "h-5 w-5"

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-[3px]",
        dim,
      )}
      title={domain ?? source.title ?? ""}
    >
      {faviconSrc ? (
        <img
          src={faviconSrc}
          alt=""
          className="h-full w-full object-contain"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = "none"
          }}
        />
      ) : (
        <Globe className="h-3 w-3 text-muted-foreground" />
      )}
    </div>
  )
}

export default function SourcesPanel({
  sources,
  className,
}: SourcesPanelProps) {
  const [isExpanded, setIsExpanded] = useState(false)

  const validSources = sources.filter(
    (s) => s.title || s.url || s.snippet,
  )

  if (validSources.length === 0) return null

  return (
    <div
      className={cn(
        "glass rounded-xl overflow-hidden border border-border/40 backdrop-blur-xl",
        className,
      )}
    >
      {/* Collapsible Header */}
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        className={cn(
          "flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors",
          "hover:bg-white/5 active:bg-white/[0.07]",
        )}
      >
        <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="text-xs font-medium text-foreground/80">
          Sources
        </span>

        {/* Favicon strip (visible always — even collapsed) */}
        <div className="flex items-center gap-1">
          {validSources.slice(0, 5).map((source, i) => (
            <FaviconThumb key={source.url ?? i} source={source} size="xs" />
          ))}
        </div>

        <Badge
          variant="secondary"
          className="ml-0.5 h-5 min-w-5 rounded-full px-1.5 text-[10px] font-semibold tabular-nums"
        >
          {validSources.length}
        </Badge>

        <div className="ml-auto flex items-center">
          <motion.div
            variants={chevronVariants}
            animate={isExpanded ? "expanded" : "collapsed"}
            transition={{ type: "spring", stiffness: 260, damping: 20 }}
          >
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </motion.div>
        </div>
      </button>

      {/* Expandable Card List */}
      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            key="sources-content"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-1.5 px-3 pb-3 max-h-[33vh] overflow-y-auto overscroll-contain">
              {validSources.map((source, i) => (
                <SourceCard key={source.url ?? i} source={source} index={i} />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function SourceCard({
  source,
  index,
}: {
  source: Source
  index: number
}) {
  const domain = extractDomain(source.url)
  const isExternal = !!source.url

  const card = (
    <motion.div
      custom={index}
      variants={cardVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
      className={cn(
        "group flex items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
        "hover:bg-white/[0.04]",
        isExternal && "cursor-pointer",
      )}
    >
      {/* Favicon — no white background */}
      <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-[3px]">
        <FaviconThumb source={source} />
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        {/* Title */}
        {source.title && (
          <p className="truncate text-[13px] font-medium leading-snug text-foreground/90">
            {source.title}
          </p>
        )}

        {/* Domain */}
        {domain && (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground/60">
            {domain}
          </p>
        )}

        {/* Snippet */}
        {source.snippet && (
          <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-foreground/50">
            {source.snippet}
          </p>
        )}
      </div>

      {/* External link icon */}
      {isExternal && (
        <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground/30 opacity-0 transition-opacity group-hover:opacity-100" />
      )}
    </motion.div>
  )

  if (isExternal) {
    return (
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block no-underline"
      >
        {card}
      </a>
    )
  }

  return card
}
