import { useCallback, useEffect, useMemo, useState } from "react"
import { BookOpen, Brain, Loader2, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { fetchMemory, fetchSkills, type MemoryPayload, type SkillInfo } from "../api/client"
import MarkdownRenderer from "./LazyMarkdownRenderer"

/** Split memory text into sections on lines that are exactly "§". */
function splitSections(text: string): string[] {
  return text
    .split(/\n?^\s*§\s*$\n?/m)
    .map((s) => s.trim())
    .filter(Boolean)
}

function SectionColumn({
  icon,
  title,
  sections,
}: {
  icon: React.ReactNode
  title: string
  sections: string[]
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border/40">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border/40 bg-card/40 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
        {icon} {title}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {sections.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground/50">Empty.</p>
        ) : (
          sections.map((section, i) => (
            <div key={i} className="rounded-lg border border-border/40 bg-card/30 p-3">
              <MarkdownRenderer content={section} />
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export default function MemoryTab() {
  const [tab, setTab] = useState<"memory" | "skills">("memory")
  const [memory, setMemory] = useState<MemoryPayload | null>(null)
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [skillFilter, setSkillFilter] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [m, s] = await Promise.all([fetchMemory(), fetchSkills()])
      setMemory(m)
      setSkills(s.skills || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load memory. Check the connection and try again.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const userSections = useMemo(() => (memory?.user ? splitSections(memory.user) : []), [memory])
  const memorySections = useMemo(() => (memory?.memory ? splitSections(memory.memory) : []), [memory])

  const filteredSkills = useMemo(() => {
    const f = skillFilter.trim().toLowerCase()
    if (!f) return skills
    return skills.filter((s) => s.name.toLowerCase().includes(f) || (s.description || "").toLowerCase().includes(f))
  }, [skills, skillFilter])

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as "memory" | "skills")} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 pb-2">
        <TabsList className="h-8">
          <TabsTrigger value="memory" className="h-6 px-2.5 text-xs">
            Memory
          </TabsTrigger>
          <TabsTrigger value="skills" className="h-6 px-2.5 text-xs">
            Skills ({skills.length})
          </TabsTrigger>
        </TabsList>
        {!loading && !error && memory && (
          <span className="pr-1 text-[10px] text-muted-foreground/60">Read only</span>
        )}
      </div>

      <TabsContent value="memory" className="min-h-0 flex-1">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 py-12 text-xs text-muted-foreground/70">
            <Loader2 className="size-4 animate-spin" /> Loading memory…
          </div>
        ) : error ? (
          <p className="py-12 text-center text-xs text-muted-foreground/70">{error}</p>
        ) : (
          <div className="flex h-full min-h-0 flex-col gap-3 py-3 md:flex-row">
            <SectionColumn icon={<Brain className="size-3" />} title="About you" sections={userSections} />
            <SectionColumn icon={<BookOpen className="size-3" />} title="Agent notes" sections={memorySections} />
          </div>
        )}
      </TabsContent>

      <TabsContent value="skills" className="flex min-h-0 flex-1 flex-col py-3">
        <div className="mb-2 flex items-center gap-2 border-b border-border/40 pb-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value)}
            placeholder="Filter skills…"
            className="flex-1 rounded-sm bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/50 focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground/70">
              <Loader2 className="size-4 animate-spin" /> Loading skills…
            </div>
          ) : error ? (
            <p className="py-12 text-center text-xs text-muted-foreground/70">{error}</p>
          ) : filteredSkills.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground/50">No skills match.</p>
          ) : (
            <div className="space-y-1">
              {filteredSkills.map((s) => (
                <div key={s.name} className={cn("rounded-lg border border-border/40 bg-card/30 px-3 py-2")}>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-foreground">{s.name}</span>
                    {s.category && (
                      <Badge variant="outline" className="shrink-0 text-[9px]">{s.category}</Badge>
                    )}
                  </div>
                  {s.description && (
                    <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-muted-foreground/80">
                      {s.description}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </TabsContent>
    </Tabs>
  )
}
