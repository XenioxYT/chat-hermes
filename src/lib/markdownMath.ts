import remarkMath from "remark-math"
import rehypeKatex from "rehype-katex"
import "katex/dist/katex.min.css"

export function getRemarkMathPlugin() {
  return [remarkMath, { singleDollarTextMath: false }] as any
}

export function getRehypeKatexPlugin() {
  return [rehypeKatex, { throwOnError: false, strict: false }] as any
}
