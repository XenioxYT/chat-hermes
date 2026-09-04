/**
 * ReasoningMarkdown — lightweight markdown renderer for reasoning/thinking text.
 *
 * Uses react-markdown with only remarkGfm (bold, italic, strikethrough, lists,
 * tables, task lists, autolinks). No math (remarkMath/rehypeKatex), no syntax
 * highlighting (react-syntax-highlighter/Prism), no mermaid, no artifact cards.
 *
 * Code blocks render as plain <pre> with a copy button — no syntax highlighting.
 * This is ~10x faster to parse/render than the full MarkdownRenderer for the
 * same content, which matters during streaming where the active chunk re-renders
 * on every SSE delta.
 *
 * For the reasoning disclosure after streaming completes, the full
 * MarkdownRenderer is used (via ReasoningTextBlock) since the content is frozen
 * and rendered once.
 */

import React, { useState, useCallback } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Copy, Check } from "lucide-react"
import { cn } from "@/lib/utils"

// ---------------------------------------------------------------------------
// Minimal code block — plain <pre> with copy button, no syntax highlighting
// ---------------------------------------------------------------------------
function ReasoningCodeBlock({ children }: { children: React.ReactNode }) {
  const [copied, setCopied] = useState(false)
  const onCopy = useCallback(() => {
    const text = typeof children === "string" ? children : String(children ?? "")
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }, [children])

  return (
    <div className="group relative my-2">
      <button
        type="button"
        onClick={onCopy}
        className="absolute right-2 top-2 z-10 flex size-6 items-center justify-center rounded-md border border-border/50 bg-background/80 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
        aria-label="Copy code"
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </button>
      <pre className="overflow-x-auto rounded-lg border border-border/50 bg-muted/50 p-3 text-xs leading-4">
        <code>{children}</code>
      </pre>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ReasoningMarkdown
// ---------------------------------------------------------------------------
export default function ReasoningMarkdown({ content }: { content: string }) {
  return (
    <div className="prose prose-sm max-w-none dark:prose-invert prose-pre:m-0 prose-pre:bg-transparent prose-pre:p-0 prose-code:before:content-none prose-code:after:content-none">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Code blocks: plain <pre>, no syntax highlighting
          code({ className, children, ...props }) {
            // Fenced code blocks have a language className; inline code doesn't
            if (className) {
              return <ReasoningCodeBlock>{children}</ReasoningCodeBlock>
            }
            return (
              <code
                className="rounded-[0.375em] border border-border/50 bg-card px-[0.4em] py-[0.15em] text-xs font-normal"
                {...props}
              >
                {children}
              </code>
            )
          },
          // Links open in new tab
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-text underline underline-offset-2"
            >
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}