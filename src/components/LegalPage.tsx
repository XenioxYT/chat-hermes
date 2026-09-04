import { Bot } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { legalContent, type LegalKind } from "@/lib/legalContent"

interface LegalPageProps {
  kind: LegalKind
}

export default function LegalPage({ kind }: LegalPageProps) {
  const doc = legalContent[kind]

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 md:py-12">
        {/* Top bar */}
        <div className="mb-8 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors">
            <Bot className="size-4" />
            Xeniox Chat
          </a>
          <a href="/" className="text-sm font-medium text-accent-text hover:underline">
            Back to chat
          </a>
        </div>

        {/* Document card */}
        <Card className="border-border/80 shadow-xl">
          <CardContent className="px-6 py-8 md:px-10 md:py-12">
            <div className="mb-8 border-b border-border/60 pb-6">
              <h1 className="text-3xl font-bold tracking-tight">{doc.title}</h1>
              <p className="mt-2 text-sm text-muted-foreground">{doc.updated}</p>
            </div>

            {doc.sections.map((section, i) => (
              <section key={i} className="mb-8 last:mb-0">
                <h2 className="mb-3 text-xl font-semibold">{section.heading}</h2>
                {section.paragraphs.map((p, j) => (
                  <p key={j} className="mb-4 text-sm leading-relaxed text-muted-foreground last:mb-0">
                    {p}
                  </p>
                ))}
                {section.list && (
                  <ul className="mb-4 mt-2 list-disc space-y-2 pl-6 text-sm leading-relaxed text-muted-foreground">
                    {section.list.map((item, k) => (
                      <li key={k}>{item}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}

            <div className="mt-10 border-t border-border/60 pt-6 text-xs text-muted-foreground">
              <a href="/" className="text-accent-text hover:underline">Return to Xeniox Chat</a>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
