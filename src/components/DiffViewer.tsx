import { useState } from "react"
import { Check, ChevronDown, ChevronUp, Copy, FileDiff } from "lucide-react"
import { cn } from "@/lib/utils"
import type { DiffFile, DiffLine } from "@/lib/diffSpec"

const PREVIEW_LINES = 80

function lineClass(kind: DiffLine["kind"]): string {
  if (kind === "add") return "bg-primary/10 text-primary"
  if (kind === "remove") return "bg-destructive/10 text-destructive"
  if (kind === "hunk") return "bg-muted/45 text-muted-foreground"
  if (kind === "meta") return "text-muted-foreground/70"
  return "text-foreground/80"
}

function LinePrefix({ kind }: { kind: DiffLine["kind"] }) {
  if (kind === "add") return <span className="text-primary">+</span>
  if (kind === "remove") return <span className="text-destructive">−</span>
  if (kind === "context") return <span className="text-muted-foreground/50"> </span>
  return <span className="text-muted-foreground/40"> </span>
}

function DiffFileView({ file }: { file: DiffFile }) {
  const [collapsed, setCollapsed] = useState(file.lines.length > PREVIEW_LINES)
  const displayLines = collapsed ? file.lines.slice(0, PREVIEW_LINES) : file.lines
  const path = file.newPath && file.newPath !== "/dev/null" ? file.newPath : file.oldPath ?? "changed file"

  return (
    <div className="overflow-hidden border-t border-border/60 first:border-t-0">
      <div className="flex items-center gap-2 bg-muted/25 px-3 py-2 text-xs">
        <FileDiff className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-mono font-medium text-foreground/90" title={path}>
          {path}
        </span>
        {file.oldPath && file.newPath && file.oldPath !== file.newPath && (
          <span className="shrink-0 text-muted-foreground/60">renamed</span>
        )}
      </div>
      <div className="overflow-x-auto bg-card">
        <div className="min-w-[38rem] py-1 font-mono text-[11px] leading-5 sm:text-xs">
          {displayLines.map((line, index) => (
            <DiffLineView key={`${index}-${line.kind}-${line.text}`} line={line} />
          ))}
        </div>
      </div>
      {file.lines.length > PREVIEW_LINES && (
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="flex w-full items-center justify-center gap-1 border-t border-border/50 bg-muted/15 px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted/35 hover:text-foreground"
        >
          {collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
          {collapsed ? `Show all ${file.lines.length} lines` : "Show less"}
        </button>
      )}
    </div>
  )
}

function DiffLineView({ line }: { line: DiffLine }) {
  if (line.kind === "meta" || line.kind === "hunk") {
    return (
      <div className={cn("whitespace-pre px-3", lineClass(line.kind))}>
        {line.text || " "}
      </div>
    )
  }

  return (
    <div className={cn("grid grid-cols-[3.25rem_3.25rem_minmax(0,1fr)] px-3", lineClass(line.kind))}>
      <span className="select-none border-r border-border/30 pr-2 text-right tabular-nums text-muted-foreground/45">
        {line.oldLine ?? ""}
      </span>
      <span className="select-none border-r border-border/30 px-2 text-right tabular-nums text-muted-foreground/45">
        {line.newLine ?? ""}
      </span>
      <code className="whitespace-pre pl-2">
        <LinePrefix kind={line.kind} />
        {line.text || " "}
      </code>
    </div>
  )
}

export default function DiffViewer({ files, raw }: { files: DiffFile[]; raw: string }) {
  const [copied, setCopied] = useState(false)

  const copyDiff = async () => {
    try {
      await navigator.clipboard.writeText(raw)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard access is optional. The raw diff remains selectable.
    }
  }

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm not-prose">
      <div className="flex items-center justify-between gap-3 border-b border-border/70 bg-muted/35 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-foreground/85">
          <FileDiff className="size-3.5 shrink-0 text-primary" />
          <span>Diff</span>
          <span className="text-muted-foreground">{files.length} {files.length === 1 ? "file" : "files"}</span>
        </div>
        <button
          type="button"
          onClick={copyDiff}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
          title="Copy diff"
        >
          {copied ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      {files.map((file, index) => (
        <DiffFileView key={`${file.oldPath ?? ""}-${file.newPath ?? ""}-${index}`} file={file} />
      ))}
    </div>
  )
}
