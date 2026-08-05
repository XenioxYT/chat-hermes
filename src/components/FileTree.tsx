/**
 * FileTree — renders ```tree fenced blocks as an indented file tree.
 *
 * Accepts both box-drawing output (from the `tree` CLI / find) and plain
 * indentation:
 *
 *   ```tree
 *   chat-hermes/
 *   ├── src/
 *   │   ├── components/
 *   │   │   ├── ChartWidget.tsx
 *   │   │   └── MarkdownRenderer.tsx
 *   │   └── index.css
 *   ├── package.json
 *   └── vite.config.ts
 *   ```
 *
 * Depth is derived from the box-drawing prefix (│ count + connector), or
 * from leading whitespace when the tree uses plain indentation. Directories
 * (trailing "/") get folder icons, files get file icons.
 */
import { memo, useMemo } from "react"
import { Folder, FileText } from "lucide-react"
import { cn } from "@/lib/utils"

export interface TreeRow {
  depth: number
  name: string
  isDir: boolean
}

export function parseTreeLines(code: string): TreeRow[] {
  const rows: TreeRow[] = []
  for (const rawLine of code.split("\n")) {
    const line = rawLine.replace(/\s+$/, "")
    if (!line.trim()) continue

    const hasBoxChars = /[│├└─]/.test(line)
    let depth: number
    let name: string

    if (hasBoxChars) {
      const bars = (line.match(/│/g) || []).length
      const hasConnector = /[├└]──/.test(line)
      depth = bars + (hasConnector ? 1 : 0)
      name = line.replace(/^[│\s]*/, "").replace(/^[├└]──\s*/, "").trim()
    } else {
      const leading = line.match(/^\s*/)?.[0].length ?? 0
      depth = Math.floor(leading / 2)
      name = line.trim()
    }
    if (!name) continue

    const isDir = name.endsWith("/")
    rows.push({ depth, name: isDir ? name.slice(0, -1) : name, isDir })
  }
  return rows
}

const FileTree = memo(function FileTree({ code }: { code: string }) {
  const rows = useMemo(() => parseTreeLines(code), [code])

  return (
    <div className="my-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm">
      <div className="font-mono text-xs leading-6">
        {rows.map((row, i) => (
          <div
            key={i}
            className="flex min-w-0 items-center gap-1.5"
            style={{ paddingLeft: row.depth * 18 }}
          >
            {row.isDir ? (
              <Folder className="size-3.5 shrink-0 text-primary" />
            ) : (
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span
              className={cn(
                "truncate",
                row.isDir ? "font-medium text-foreground" : "text-foreground/80",
              )}
            >
              {row.name}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
})

export default FileTree
