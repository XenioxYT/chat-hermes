import { lazy, Suspense, type ComponentProps } from "react"

const MarkdownRendererImpl = lazy(() => import("./MarkdownRenderer"))
export type LazyMarkdownRendererProps = ComponentProps<typeof MarkdownRendererImpl>

export default function LazyMarkdownRenderer(props: LazyMarkdownRendererProps) {
  return (
    <Suspense fallback={<div className="min-h-4 animate-pulse rounded bg-muted/30" />}>
      <MarkdownRendererImpl {...props} />
    </Suspense>
  )
}
