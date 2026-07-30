import { motion } from "framer-motion"
import { ArrowLeft, Brain } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import MarketEngine from "./MarketEngine"

interface MarketEnginePageProps {
  onClose: () => void
}

export default function MarketEnginePage({ onClose }: MarketEnginePageProps) {
  return (
    <div className="flex flex-col h-full w-full bg-background">
      {/* ── Header matching the monitoring page ── */}
      <div className="sticky top-0 z-10 border-b border-border/30 bg-card/60 backdrop-blur-xl shrink-0">
        <div className="flex items-center justify-between px-5 py-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <Brain className="h-5 w-5 text-primary" />
            <h1 className="text-lg font-semibold">Market Engine</h1>
            <Badge variant="secondary" className="text-xs">Live</Badge>
          </div>
        </div>
      </div>

      {/* ── Content ── */}
      <div className="flex-1 overflow-y-auto">
        <div className="px-5 py-5">
          <MarketEngine />
        </div>
      </div>
    </div>
  )
}
