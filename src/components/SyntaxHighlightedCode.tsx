import type { ComponentType, CSSProperties, JSX, ReactNode } from "react"
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter"
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism"

type SyntaxHighlightedCodeProps = {
  children?: ReactNode
  language?: string
  PreTag?: keyof JSX.IntrinsicElements | ComponentType<any>
  customStyle?: CSSProperties
  [key: string]: any
}

export default function SyntaxHighlightedCode({ children, ...props }: SyntaxHighlightedCodeProps) {
  return (
    <SyntaxHighlighter {...props} style={oneDark}>
      {typeof children === "string" ? children : String(children ?? "")}
    </SyntaxHighlighter>
  )
}
