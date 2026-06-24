import { useCallback, useEffect, useMemo, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  CartesianGrid,
  Legend,
  ReferenceLine,
  Cell,
} from "recharts"
import {
  Activity,
  BarChart3,
  Brain,
  Clock,
  DollarSign,
  Info,
  Layers,
  RefreshCw,
  TrendingUp,
  X,
  Zap,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchUsageStats, getLastTtftTiming, fetchCrofUsage } from "../api/client"
import type { UsageStats, ModelUsage, PerfRecord, TtftTiming, CrofUsage } from "../api/client"

// ── Colours ──────────────────────────────────────────────────────────────────
const MODEL_COLORS = [
  "#818cf8", "#34d399", "#f472b6", "#fb923c", "#22d3ee",
  "#c084fc", "#facc15", "#60a5fa", "#f87171",
]

function modelColor(idx: number) {
  return MODEL_COLORS[idx % MODEL_COLORS.length]
}

// Gradient IDs for Recharts — unique per chart instance
let _gradientId = 0
function nextGradId(prefix: string) {
  _gradientId += 1
  return `${prefix}-${_gradientId}`
}

// ── Formatters ───────────────────────────────────────────────────────────────
function fmtTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString()
}

function fmtCost(c: number) {
  if (c >= 1) return `$${c.toFixed(2)}`
  if (c >= 0.001) return `$${c.toFixed(4)}`
  if (c > 0) return `¢${(c * 100).toFixed(2)}`
  return "—"
}

function fmtMs(ms: number) {
  if (ms < 0) return "—"
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.round(ms)}ms`
}

function fmtTps(tps: number) {
  if (tps < 0) return "—"
  return `${tps.toFixed(1)} t/s`
}

// ── Custom chart tooltip ─────────────────────────────────────────────────────
function ChartTooltip({
  active,
  payload,
  label,
  formatter,
}: {
  active?: boolean
  payload?: any[]
  label?: string
  formatter?: (val: number) => string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="glass rounded-lg border border-border/40 p-3 text-xs shadow-xl backdrop-blur-xl">
      <p className="mb-1.5 font-medium text-foreground/80">{label}</p>
      {payload.map((entry: any, i: number) => {
        const val = entry.value
        const formatted =
          entry.value !== undefined && entry.value !== null
            ? formatter
              ? formatter(val)
              : val.toLocaleString()
            : "—"
        return (
          <p key={i} className="flex items-center gap-2" style={{ color: entry.color }}>
            <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: entry.color }} />
            {entry.name}: <span className="font-medium text-foreground">{formatted}</span>
          </p>
        )
      })}
    </div>
  )
}

// ── Live TTFT indicator ──────────────────────────────────────────────────────
function LatestTtftBadge() {
  const [timing, setTiming] = useState<TtftTiming | null>(getLastTtftTiming)

  useEffect(() => {
    const interval = setInterval(() => {
      const t = getLastTtftTiming()
      if (t !== timing) setTiming(t)
    }, 1000)
    return () => clearInterval(interval)
  }, [timing])

  if (!timing) return null

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border/20 bg-card/30 px-3 py-2 text-xs">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <Activity className="size-3 text-primary" />
        Last request
      </span>
      <span className="flex items-center gap-1">
        <Clock className="size-3 text-primary/60" />
        TTFT{" "}
        <span className="font-mono font-semibold text-primary/60">
          {fmtMs(timing.ttft_first_response_ms)}
        </span>
      </span>
      <span className="flex items-center gap-1">
        <Zap className="size-3 text-emerald-400" />
        Total{" "}
        <span className="font-mono font-semibold text-emerald-400">
          {fmtMs(timing.total_duration_ms)}
        </span>
      </span>
      <Badge variant="outline" className="text-[10px] font-mono">
        headers {fmtMs(timing.ttft_headers_ms)}
      </Badge>
    </div>
  )
}

// ── Stat row — compact, used in grid ─────────────────────────────────────────
function StatRow({
  icon,
  label,
  value,
  sub,
  color,
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub?: string
  color: string
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-border/20 bg-card/40 px-3 py-2 transition-colors hover:bg-card/60">
      <div className="flex items-center gap-2.5">
        <span className="text-muted-foreground">{icon}</span>
        <div>
          <div className="text-sm font-medium leading-tight">{label}</div>
          {sub && <div className="text-[10px] text-muted-foreground/60 leading-tight">{sub}</div>}
        </div>
      </div>
      <span className="font-mono text-sm font-semibold shrink-0 ml-2" style={{ color }}>
        {value}
      </span>
    </div>
  )
}

// ── Model card ───────────────────────────────────────────────────────────────
function ModelCard({ m, idx, history }: { m: ModelUsage; idx: number; history: Array<{ model: string; timestamp: number; cost: number; total_tokens: number }> }) {
  const color = modelColor(idx)
  const [showGraphs, setShowGraphs] = useState(false)
  const modelHistory = useMemo(
    () => {
      const filtered = history
        .filter((h) => h.model === m.model && h.total_tokens > 0)
        .slice(-20)
        .map((h, i) => ({
          i,
          cost: h.cost,
          tokens: h.total_tokens,
          label: h.timestamp
            ? new Date(h.timestamp * 1000).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
            : "#" + i,
        }))
      return filtered
    },
    [history, m.model],
  )
  const cacheHitPct = m.input_tokens + m.cache_read_tokens > 0
    ? ((m.cache_read_tokens / (m.input_tokens + m.cache_read_tokens)) * 100).toFixed(1) + "%"
    : "—"
  return (
    <div className="rounded-lg border border-border/20 bg-card/40 p-4 space-y-3 transition-colors hover:bg-card/50">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2.5 w-2.5 rounded-full shrink-0"
            style={{ backgroundColor: color }}
          />
          <span className="font-mono text-sm font-medium truncate">{m.model}</span>
        </div>
        <Badge variant="outline" className="text-xs font-mono shrink-0 ml-2">
          {m.sessions} session{m.sessions !== 1 ? "s" : ""}
        </Badge>
      </div>
      {/* Main stats grid: 7 columns on desktop */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        <div className="rounded-md bg-black/20 px-2.5 py-2 text-center">
          <div className="text-[10px] text-muted-foreground/60">Input</div>
          <div className="text-xs font-semibold" style={{ color }}>
            {fmtTokens(m.input_tokens)}
          </div>
        </div>
        <div className="rounded-md bg-black/20 px-2.5 py-2 text-center">
          <div className="text-[10px] text-muted-foreground/60">Output</div>
          <div className="text-xs font-semibold text-foreground/80">
            {fmtTokens(m.output_tokens)}
          </div>
        </div>
        <div className="rounded-md bg-black/20 px-2.5 py-2 text-center">
          <div className="text-[10px] text-muted-foreground/60">Cache</div>
          <div className="text-xs font-semibold text-foreground/80">
            {fmtTokens(m.cache_read_tokens)}
          </div>
        </div>
        <div className="rounded-md bg-black/20 px-2.5 py-2 text-center">
          <div className="text-[10px] text-muted-foreground/60">Cost</div>
          <div className="text-xs font-semibold text-emerald-400">
            {fmtCost(m.cost)}
          </div>
        </div>
        {/* Row 2: Cache hit, TTFT, TPS */}
        <div className="rounded-md bg-black/20 px-2.5 py-2 text-center">
          <div className="text-[10px] text-muted-foreground/60 flex items-center justify-center gap-1">
            <Layers className="size-2.5 text-cyan-400" /> Cache hit
          </div>
          <div className="text-xs font-semibold text-cyan-400">{cacheHitPct}</div>
        </div>
        {m.avg_ttft_ms >= 0 && (
          <div className="rounded-md bg-black/20 px-2.5 py-2 text-center">
            <div className="text-[10px] text-muted-foreground/60 flex items-center justify-center gap-1">
              <Clock className="size-2.5 text-primary/60" /> TTFT
            </div>
            <div className="text-xs font-semibold text-primary/60">
              {fmtMs(m.avg_ttft_ms)}
              {m.p50_ttft_ms !== undefined && (
                <span className="text-[9px] opacity-50 ml-1">(p50 {fmtMs(m.p50_ttft_ms)})</span>
              )}
            </div>
          </div>
        )}
        {m.avg_tps >= 0 && (
          <div className="rounded-md bg-black/20 px-2.5 py-2 text-center">
            <div className="text-[10px] text-muted-foreground/60 flex items-center justify-center gap-1">
              <Zap className="size-2.5 text-emerald-400" /> TPS
            </div>
            <div className="text-xs font-semibold text-emerald-400">{fmtTps(m.avg_tps)}</div>
          </div>
        )}
      </div>
      {/* Collapsible sparkline charts */}
      {modelHistory.length > 1 && (
        <div>
          <button
            type="button"
            onClick={() => setShowGraphs((v) => !v)}
            className="flex items-center gap-1.5 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors"
          >
            <svg className={`size-2.5 transition-transform ${showGraphs ? "rotate-90" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6"/></svg>
            Graphs
          </button>
          <AnimatePresence>
            {showGraphs && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <div>
                    <div className="text-[10px] text-muted-foreground/50 mb-1 flex items-center gap-1">
                      <DollarSign className="size-2.5" /> Cost trend
                    </div>
                    <div className="h-16">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={modelHistory} margin={{ top: 2, right: 2, bottom: 0, left: 2 }}>
                          <XAxis dataKey="label" tick={{ fontSize: 7, fill: "#94a3b8" }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                          <YAxis hide domain={[0, "dataMax + 0.5"]} />
                          <Tooltip content={<ChartTooltip formatter={(v) => fmtCost(v)} />} />
                          <Bar dataKey="cost" fill={color} radius={[1, 1, 0, 0]} maxBarSize={16} activeBar={false}>
                            {modelHistory.map((_, i) => (
                              <Cell key={i} fill={color} fillOpacity={0.7 + (i / modelHistory.length) * 0.3} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground/50 mb-1 flex items-center gap-1">
                      <BarChart3 className="size-2.5" /> Token usage
                    </div>
                    <div className="h-16">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={modelHistory} margin={{ top: 2, right: 2, bottom: 0, left: 2 }}>
                          <XAxis dataKey="label" tick={{ fontSize: 7, fill: "#94a3b8" }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                          <YAxis hide domain={[0, "dataMax + " + Math.max(modelHistory[modelHistory.length - 1]?.tokens || 1000, 100)]} />
                          <Tooltip content={<ChartTooltip formatter={(v) => fmtTokens(v)} />} />
                          <Bar dataKey="tokens" fill="#60a5fa" radius={[1, 1, 0, 0]} maxBarSize={16} activeBar={false}>
                            {modelHistory.map((_, i) => (
                              <Cell key={i} fill="#60a5fa" fillOpacity={0.5 + (i / modelHistory.length) * 0.4} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
      {m.sessions === 0 && m.input_tokens > 0 && (
        <div className="flex items-center justify-center gap-2 mt-1 py-2 text-[10px] text-muted-foreground/50 italic border border-dashed border-border/20 rounded-md">
          <BarChart3 className="size-3 opacity-40" />
          Data from Crof — per-day history will appear once state.db tracks this model
        </div>
      )}
    </div>
  )
}

// ── Perf chart (TTFT / TPS over time) ────────────────────────────────────────
function PerfChart({ perf }: { perf: PerfRecord[] }) {
  const models = Array.from(new Set(perf.map((p) => p.model)))
  const ttftGradId = useMemo(() => nextGradId("ttft-grad"), [perf])

  // Debug: log perf data
  useEffect(() => {
    const validTps = perf.filter((p) => p.tps >= 0)
    console.log("[PerfChart] perf records:", perf.length, "models:", models, "valid TPS:", validTps.length)
  }, [perf, models])

  // Filter valid TTFT records
  const ttftPerf = perf.filter((p) => p.ttft_ms >= 0).slice(-60)

  // Build chart data — assign each model its own series, fill others with null
  function buildData(filtered: PerfRecord[]) {
    return filtered.map((p, i) => ({
      i,
      ...models.reduce((acc, m) => ({ ...acc, [m]: null as number | null }), {}),
      [p.model]: p.ttft_ms,
    }))
  }

  const ttftData = buildData(ttftPerf)

  // Compute average TTFT for reference line
  const avgTtft = ttftPerf.length
    ? Math.round(ttftPerf.reduce((s, p) => s + p.ttft_ms, 0) / ttftPerf.length)
    : 0

  const noTtftData = ttftPerf.length === 0

  return (
    <div className="space-y-6">
      {/* ── TTFT chart ── */}
      <div className="rounded-lg border border-border/30 bg-card/20 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-muted-foreground/70">
            <Clock className="size-3.5 text-primary/60" />
            Time to First Token (ms)
          </div>
          {!noTtftData && (
            <Badge variant="outline" className="text-[10px] font-mono">
              Last {ttftPerf.length} request{ttftPerf.length !== 1 ? "s" : ""}
            </Badge>
          )}
        </div>
        {noTtftData ? (
          <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-muted-foreground/50">
            <Clock className="mb-2 size-6 opacity-40" />
            No TTFT data yet. Send a message to start recording.
          </div>
        ) : (
          <div>
            <ResponsiveContainer width="100%" height={180}>
              <AreaChart data={ttftData} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id={ttftGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#818cf8" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#818cf8" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
                <XAxis
                  dataKey="i"
                  tick={false}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 9, fill: "#94a3b8" }}
                  axisLine={false}
                  tickLine={false}
                  width={50}
                  tickFormatter={(v) => `${v}ms`}
                />
                <Tooltip
                  content={
                    <ChartTooltip formatter={(v) => `${Math.round(v)}ms`} />
                  }
                />
                <ReferenceLine
                  y={avgTtft}
                  stroke="rgba(129, 140, 248, 0.5)"
                  strokeDasharray="4 4"
                  strokeWidth={1}
                  label={
                    <AreaChartLabel value={`avg ${fmtMs(avgTtft)}`} color="#818cf8" />
                  }
                />
                {models.map((m, idx) => (
                  <Area
                    key={m}
                    type="monotone"
                    dataKey={m}
                    stroke={modelColor(idx)}
                    strokeWidth={1.5}
                    fill={`url(#${ttftGradId})`}
                    dot={false}
                    connectNulls
                    name={m}
                  />
                ))}
                <Legend
                  wrapperStyle={{ fontSize: 10, color: "#94a3b8", paddingTop: 8 }}
                  iconType="circle"
                  iconSize={6}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* ── TPS chart (daily per-model averages) ── */}
      <DailyTpsChart perf={perf} />
    </div>
  )
}

// ── Daily TPS chart with per-model averages ──
function DailyTpsChart({ perf }: { perf: PerfRecord[] }) {
  const dailyTpsData = useMemo(() => {
    const valid = perf.filter((p) => p.tps >= 0)
    if (valid.length === 0) return { data: [], models: [] as string[] }

    // Group TPS values by day + model
    const groups: Record<string, Record<string, number[]>> = {}
    valid.forEach((p) => {
      const day = new Date(p.ts * 1000).toISOString().slice(0, 10)
      if (!groups[day]) groups[day] = {}
      if (!groups[day][p.model]) groups[day][p.model] = []
      groups[day][p.model].push(p.tps)
    })

    const models = Array.from(new Set(valid.map((p) => p.model)))
    const data = Object.entries(groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, modelData]) => {
        const entry: Record<string, any> = { day: day.slice(5) } // MM-DD
        models.forEach((m) => {
          const vals = modelData[m]
          entry[m] = vals && vals.length > 0
            ? vals.reduce((s, v) => s + v, 0) / vals.length
            : null
        })
        return entry
      })
    return { data, models }
  }, [perf])

  if (dailyTpsData.data.length === 0) {
    return (
      <div className="rounded-lg border border-border/30 bg-card/20 p-4">
        <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground/70">
          <Zap className="size-3.5 text-emerald-400" />
          Tokens per Second (daily avg per model)
        </div>
        <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-muted-foreground/50">
          <Zap className="mb-2 size-6 opacity-40" />
          No TPS data yet. Send a message to start recording.
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-border/30 bg-card/20 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-muted-foreground/70">
          <Zap className="size-3.5 text-emerald-400" />
          Tokens per Second (daily avg per model)
        </div>
        <Badge variant="outline" className="text-[10px] font-mono">
          {dailyTpsData.data.length} day{dailyTpsData.data.length !== 1 ? "s" : ""}
        </Badge>
      </div>
      <ResponsiveContainer width="100%" height={180}>
        <BarChart data={dailyTpsData.data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
          <XAxis
            dataKey="day"
            tick={{ fontSize: 9, fill: "#94a3b8" }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 9, fill: "#94a3b8" }}
            axisLine={false}
            tickLine={false}
            width={50}
            tickFormatter={(v) => `${v.toFixed(0)}`}
          />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null
              return (
                <div className="glass rounded-lg border border-border/40 p-3 text-xs shadow-xl backdrop-blur-xl">
                  <p className="mb-1.5 font-medium text-foreground/80">{label}</p>
                  {payload.map((entry: any, i: number) => {
                    if (entry.value == null) return null
                    return (
                      <p key={i} className="flex items-center gap-2" style={{ color: entry.color }}>
                        <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: entry.color }} />
                        {entry.name}: <span className="font-medium text-foreground">{entry.value.toFixed(1)} t/s</span>
                      </p>
                    )
                  })}
                </div>
              )
            }}
          />
          {dailyTpsData.models.map((m, idx) => (
            <Bar
              key={m}
              dataKey={m}
              fill={modelColor(idx)}
              radius={[2, 2, 0, 0]}
              maxBarSize={24}
              name={m}
              activeBar={false}
            />
          ))}
          <Legend
            wrapperStyle={{ fontSize: 10, color: "#94a3b8", paddingTop: 8 }}
            iconType="circle"
            iconSize={6}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

// ── Reference line label component ───────────────────────────────────────────
function AreaChartLabel({
  value,
  color,
}: {
  value: string
  color: string
}) {
  return (
    <text x={4} y={-4} fill={color} fontSize={9} opacity={0.7} textAnchor="start">
      {value}
    </text>
  )
}

// ── Model filter dropdown ──────────────────────────────────────────────
function ModelFilterDropdown({
  models,
  value,
  onChange,
}: {
  models: string[]
  value: string
  onChange: (v: string) => void
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-md border border-border/20 bg-card/60 px-2.5 py-1 text-xs font-mono text-foreground outline-none focus:border-primary/50 backdrop-blur-sm"
      style={{ colorScheme: "dark" }}
    >
      <option value="">All models</option>
      {models.map((m) => (
        <option key={m} value={m}>{m}</option>
      ))}
    </select>
  )
}

// ── Per-model daily breakdown (cache/in/out) ──────────────────────────
function ModelDailyBreakdown({
  history,
  modelFilter,
}: {
  history: Array<{ model: string; timestamp: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cost: number }>
  modelFilter: string
}) {
  const dailyData = useMemo(() => {
    const filtered = history.filter((h) => h.model === modelFilter && (h.input_tokens + h.cache_read_tokens + h.output_tokens) > 0)
    // Aggregate by day
    const groups: Record<string, { input: number; cache: number; output: number; cost: number }> = {}
    filtered.forEach((h) => {
      const day = h.timestamp
        ? new Date(h.timestamp * 1000).toISOString().slice(0, 10)
        : "unknown"
      if (!groups[day]) groups[day] = { input: 0, cache: 0, output: 0, cost: 0 }
      groups[day].input += h.input_tokens
      groups[day].cache += h.cache_read_tokens
      groups[day].output += h.output_tokens
      groups[day].cost += h.cost
    })
    return Object.entries(groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, d]) => ({
        day: day.slice(5), // MM-DD
        input_tokens: d.input,
        cache_read_tokens: d.cache,
        output_tokens: d.output,
        cost: d.cost,
      }))
  }, [history, modelFilter])

  if (dailyData.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border/30 bg-card/20 p-4 text-center text-xs text-muted-foreground/50">
        No daily history for {modelFilter}. Data will appear once state.db records sessions for this model.
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-border/30 bg-card/20 p-4">
      <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground/70">
        <Layers className="size-3.5 text-cyan-400" />
        {modelFilter} — daily breakdown
      </div>
      <ResponsiveContainer width="100%" height={160}>
        <BarChart data={dailyData}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
          <XAxis dataKey="day" tick={{ fontSize: 9, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 9, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={50} />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null
              return (
                <div className="glass rounded-lg border border-border/40 p-3 text-xs shadow-xl backdrop-blur-xl">
                  <p className="mb-1.5 font-medium text-foreground/80">{label}</p>
                  {payload.map((entry: any, i: number) => {
                    const val = entry.value || 0
                    if (val === 0) return null
                    const color = entry.dataKey === "input_tokens" ? "#818cf8"
                      : entry.dataKey === "cache_read_tokens" ? "#22d3ee"
                      : "#34d399"
                    return (
                      <p key={i} className="flex items-center gap-2" style={{ color }}>
                        <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                        {entry.name}: <span className="font-medium text-foreground">{fmtTokens(val)}</span>
                      </p>
                    )
                  })}
                </div>
              )
            }}
          />
          <Bar dataKey="input_tokens" name="Input" stackId="a" fill="#818cf8" radius={[0, 0, 0, 0]} activeBar={false} />
          <Bar dataKey="cache_read_tokens" name="Cache" stackId="a" fill="#22d3ee" radius={[0, 0, 0, 0]} activeBar={false} />
          <Bar dataKey="output_tokens" name="Output" stackId="a" fill="#34d399" radius={[3, 3, 0, 0]} activeBar={false} />
          <Legend wrapperStyle={{ fontSize: 10, color: "#94a3b8" }} iconType="circle" iconSize={6} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

// ── Daily chart ──────────────────────────────────────────────────────────────
function DailyBarChart({ daily }: { daily: any[] }) {
  if (daily.length === 0) return null
  return (
    <div className="rounded-lg border border-border/30 bg-card/20 p-4">
      <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground/70">
        <TrendingUp className="size-3.5 text-primary" />
        Daily token usage (last {daily.length} days)
      </div>
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={daily}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 9, fill: "#94a3b8" }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) => v?.slice(5) ?? v}
          />
          <YAxis tick={{ fontSize: 9, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={50} />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null
              return (
                <div className="glass rounded-lg border border-border/40 p-3 text-xs shadow-xl backdrop-blur-xl">
                  <p className="mb-1.5 font-medium text-foreground/80">{label}</p>
                  {payload.map((entry: any, i: number) => {
                    const val = entry.value || 0
                    if (val === 0) return null
                    const color = entry.dataKey === "input_tokens" ? "#818cf8"
                      : entry.dataKey === "cache_read_tokens" ? "#22d3ee"
                      : "#34d399"
                    return (
                      <p key={i} className="flex items-center gap-2" style={{ color }}>
                        <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                        {entry.name}: <span className="font-medium text-foreground">{fmtTokens(val)}</span>
                      </p>
                    )
                  })}
                </div>
              )
            }}
          />
          <Bar dataKey="input_tokens" name="Input" stackId="a" fill="#818cf8" radius={[0, 0, 0, 0]} activeBar={false} />
          <Bar dataKey="cache_read_tokens" name="Cache" stackId="a" fill="#22d3ee" radius={[0, 0, 0, 0]} activeBar={false} />
          <Bar dataKey="output_tokens" name="Output" stackId="a" fill="#34d399" radius={[3, 3, 0, 0]} activeBar={false} />
          <Legend wrapperStyle={{ fontSize: 10, color: "#94a3b8" }} iconType="circle" iconSize={6} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function DailyCostChart({ daily }: { daily: any[] }) {
  if (daily.length === 0) return null
  return (
    <div className="rounded-lg border border-border/30 bg-card/20 p-4">
      <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground/70">
        <DollarSign className="size-3.5 text-pink-400" />
        Daily cost
      </div>
      <ResponsiveContainer width="100%" height={130}>
        <AreaChart data={daily} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="cost-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f472b6" stopOpacity={0.25} />
              <stop offset="95%" stopColor="#f472b6" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 9, fill: "#94a3b8" }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) => v?.slice(5) ?? v}
          />
          <YAxis tick={{ fontSize: 9, fill: "#94a3b8" }} axisLine={false} tickLine={false} width={50} />
          <Tooltip content={<ChartTooltip formatter={(v) => fmtCost(v)} />} />
          <Area type="monotone" dataKey="cost" name="Cost ($)" stroke="#f472b6" strokeWidth={2} dot={false} fill="url(#cost-grad)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

// ── Animation variants ───────────────────────────────────────────────────────
const containerVariants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.04 } },
}
const itemVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.25, ease: "easeOut" } },
}

// ── Main component ────────────────────────────────────────────────────────────
interface UsagePanelProps {
  onClose: () => void
}

export default function UsagePanel({ onClose }: UsagePanelProps) {
  const [usage, setUsage] = useState<UsageStats | null>(null)
  const [loading, setLoading] = useState(true)

  const loadUsage = useCallback(async () => {
    setLoading(true)
    try {
      const data = await fetchUsageStats()
      setUsage(data)
    } catch (err) {
      console.error("[UsagePanel] fetch error:", err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadUsage()
  }, [loadUsage])

  const totals = usage?.totals
  const byModel = usage?.by_model ?? []
  const history = usage?.history ?? []
  const daily = usage?.daily ?? []
  const perf = usage?.perf ?? []

  const [crof, setCrof] = useState<CrofUsage | null>(null)
  const [crofLoading, setCrofLoading] = useState(true)

  // Merge Crof usage data into byModel so models only tracked via Crof (e.g. glm-5.2) also appear
  const mergedByModel = useMemo(() => {
    if (!crof?.usage) return byModel
    const existingModels = new Set(byModel.map((m) => m.model))
    const merged = [...byModel]
    for (const [model, mu] of Object.entries(crof.usage)) {
      if (!existingModels.has(model)) {
        merged.push({
          model,
          input_tokens: mu.input_tokens,
          output_tokens: mu.output_tokens,
          cache_read_tokens: mu.cached_tokens,
          cache_write_tokens: 0,
          reasoning_tokens: 0,
          total_tokens: mu.total_tokens,
          cost: 0,
          sessions: 0,
          avg_ttft_ms: -1,
          p50_ttft_ms: undefined,
          avg_tps: -1,
        })
      }
    }
    return merged
  }, [byModel, crof])

  useEffect(() => {
    fetchCrofUsage()
      .then((d) => setCrof(d))
      .catch(() => setCrof(null))
      .finally(() => setCrofLoading(false))
  }, [])

  const [historyModelFilter, setHistoryModelFilter] = useState("")

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 pt-12 sm:pt-16"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <motion.div
        className="glass-heavy glass-edge relative w-full max-w-5xl mx-3 my-4 sm:mx-6 text-card-foreground"
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.97 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        onClick={(e) => e.stopPropagation()}
        style={{ borderRadius: "var(--radius)" }}
      >
        {/* Header — cleaner */}
        <div className="flex items-center justify-between border-b border-border/30 px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <BarChart3 className="h-5 w-5 text-primary shrink-0" />
            <h2 className="text-sm sm:text-base font-semibold truncate">Usage & Performance</h2>
            {totals && (
              <Badge className="text-[10px] shrink-0" variant="secondary">
                {totals.sessions} sessions
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button variant="ghost" size="icon-sm" onClick={loadUsage} disabled={loading}>
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Body */}
        <motion.div
          className="px-4 py-3 sm:px-5 sm:py-4"
          variants={containerVariants}
          initial="hidden"
          animate="visible"
        >
          {loading && !usage && (
            <div className="flex justify-center py-10 text-muted-foreground text-sm">
              <RefreshCw className="mr-2 size-4 animate-spin" />
              Loading usage data...
            </div>
          )}

          {usage && (
            <div className="space-y-3">
              {/* Live TTFT indicator from client-side tracking */}
              <LatestTtftBadge />

              <Tabs defaultValue="overview" className="w-full">
                <TabsList className="w-full glass rounded-lg border-border/20 p-0.5 mb-3 overflow-x-auto">
                  <TabsTrigger value="overview" className="flex-1 text-xs gap-1.5 whitespace-nowrap">
                    <BarChart3 className="size-3" /> Overview
                  </TabsTrigger>
                  <TabsTrigger value="models" className="flex-1 text-xs gap-1.5 whitespace-nowrap">
                    <Layers className="size-3" /> By Model
                  </TabsTrigger>
                  <TabsTrigger value="perf" className="flex-1 text-xs gap-1.5 whitespace-nowrap">
                    <Clock className="size-3" /> TTFT / TPS
                  </TabsTrigger>
                  <TabsTrigger value="history" className="flex-1 text-xs gap-1.5 whitespace-nowrap">
                    <TrendingUp className="size-3" /> History
                  </TabsTrigger>
                  <TabsTrigger value="crof" className="flex-1 text-xs gap-1.5 whitespace-nowrap">
                    <BarChart3 className="size-3" /> Crof
                  </TabsTrigger>
                </TabsList>

                {/* ── Overview ── */}
                <TabsContent value="overview" className="space-y-2 mt-0">
                  {!totals || totals.sessions === 0 ? (
                    <motion.div variants={itemVariants} className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/30 py-12 text-center text-xs text-muted-foreground/50">
                      <Brain className="mb-2 size-8 opacity-30" />
                      No usage data yet.
                    </motion.div>
                  ) : (
                    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-2">
                      {/* Token stats in a 2-column grid */}
                      <motion.div variants={itemVariants}>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <StatRow
                            icon={<Zap className="size-4" />}
                            label="Input tokens"
                            value={fmtTokens(totals.input_tokens)}
                            sub="Prompt / context"
                            color="#818cf8"
                          />
                          <StatRow
                            icon={<Brain className="size-4" />}
                            label="Output tokens"
                            value={fmtTokens(totals.output_tokens)}
                            sub="Generated"
                            color="#34d399"
                          />
                          {totals.cache_read_tokens > 0 && (
                            <StatRow
                              icon={<Layers className="size-4" />}
                              label="Cache hit rate"
                              value={`${((totals.cache_read_tokens / (totals.input_tokens + totals.cache_read_tokens)) * 100).toFixed(1)}%`}
                              sub={`${fmtTokens(totals.cache_read_tokens)} cached of ${fmtTokens(totals.input_tokens + totals.cache_read_tokens)} total`}
                              color="#22d3ee"
                            />
                          )}
                          {totals.cache_read_tokens > 0 && (
                            <StatRow
                              icon={<Layers className="size-4" />}
                              label="Cached input tokens"
                              value={fmtTokens(totals.cache_read_tokens)}
                              sub="Saved via prompt caching"
                              color="#22d3ee"
                            />
                          )}
                          {totals.reasoning_tokens > 0 && (
                            <StatRow
                              icon={<Brain className="size-4" />}
                              label="Reasoning tokens"
                              value={fmtTokens(totals.reasoning_tokens)}
                              sub="Extended thinking"
                              color="#c084fc"
                            />
                          )}
                        </div>
                      </motion.div>

                      {/* Cost row — full width below the grid */}
                      <motion.div variants={itemVariants}>
                        <StatRow
                          icon={<DollarSign className="size-4" />}
                          label="Estimated cost"
                          value={fmtCost(totals.cost)}
                          sub="All sessions"
                          color="#f472b6"
                        />
                      </motion.div>

                      {/* Crof balance row */}
                      {crof?.status === "ok" && (
                        <motion.div variants={itemVariants} className="pt-1">
                          <div className="flex items-center justify-between rounded-lg border border-border/20 bg-primary/5 px-4 py-2.5">
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <BarChart3 className="size-3.5 text-amber-400" />
                              Crof balance
                            </div>
                            <div className="flex items-center gap-3 text-xs">
                              <span className="flex items-center gap-1">
                                <span className="text-muted-foreground/60">credits</span>
                                <span className="font-mono font-semibold text-amber-400">
                                  ${crof.credits.toFixed(2)}
                                </span>
                              </span>
                              {crof.usable_requests != null && (
                                <span className="flex items-center gap-1">
                                  <span className="text-muted-foreground/60">requests</span>
                                  <span className="font-mono font-semibold text-emerald-400">
                                    {crof.usable_requests.toLocaleString()}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </motion.div>
                  )}
                </TabsContent>

                {/* ── By Model ── */}
                <TabsContent value="models" className="mt-0">
                  {mergedByModel.length === 0 ? (
                    <motion.div variants={itemVariants} className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/30 py-12 text-center text-xs text-muted-foreground/50">
                      <Layers className="mb-2 size-6 opacity-40" />
                      No model data yet.
                    </motion.div>
                  ) : (
                    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-3">
                      {mergedByModel.map((m, idx) => (
                        <motion.div key={m.model} variants={itemVariants}>
                          <ModelCard m={m} idx={idx} history={history} />
                        </motion.div>
                      ))}
                    </motion.div>
                  )}
                </TabsContent>

                {/* ── TTFT / TPS ── */}
                <TabsContent value="perf" className="mt-0">
                  <motion.div variants={itemVariants}>
                    <PerfChart perf={perf} />
                  </motion.div>
                </TabsContent>

                {/* ── History ── */}
                <TabsContent value="history" className="mt-0">
                  {daily.length === 0 ? (
                    <motion.div variants={itemVariants} className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/30 py-12 text-center text-xs text-muted-foreground/50">
                      <TrendingUp className="mb-2 size-6 opacity-40" />
                      No historical data yet.
                    </motion.div>
                  ) : (
                    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-4">
                      {/* Model filter */}
                      <motion.div variants={itemVariants}>
                        <div className="flex items-center gap-3 mb-1">
                          <span className="text-xs text-muted-foreground/70">Filter by model:</span>
                          <ModelFilterDropdown
                            models={mergedByModel.map((m) => m.model).filter(Boolean)}
                            value={historyModelFilter}
                            onChange={setHistoryModelFilter}
                          />
                        </div>
                      </motion.div>
                      <motion.div variants={itemVariants}>
                        <DailyBarChart daily={daily} />
                      </motion.div>
                      {historyModelFilter && (
                        <motion.div variants={itemVariants}>
                          <ModelDailyBreakdown history={history} modelFilter={historyModelFilter} />
                        </motion.div>
                      )}
                      <motion.div variants={itemVariants}>
                        <DailyCostChart daily={daily} />
                      </motion.div>
                    </motion.div>
                  )}
                </TabsContent>

                {/* ── Crof usage (from Crof API) ── */}
                <TabsContent value="crof" className="mt-0">
                  {crofLoading ? (
                    <div className="flex justify-center py-10 text-muted-foreground text-sm">
                      <RefreshCw className="mr-2 size-4 animate-spin" />
                      Loading Crof data...
                    </div>
                  ) : !crof || crof.status !== "ok" ? (
                    <motion.div variants={itemVariants} className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/30 py-12 text-center text-xs text-muted-foreground/50">
                      <BarChart3 className="mb-2 size-6 opacity-40" />
                      Crof data unavailable
                      {crof?.error && <span className="mt-1 block text-[10px] opacity-60">{crof.error}</span>}
                    </motion.div>
                  ) : (
                    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-3">
                      {/* Account summary */}
                      <motion.div variants={itemVariants}>
                        <div className="flex items-center justify-between rounded-lg border border-border/20 bg-card/40 px-4 py-3">
                          <span className="text-xs text-muted-foreground flex items-center gap-2">
                            <BarChart3 className="size-3.5 text-amber-400" />
                            Account
                          </span>
                          <div className="flex items-center gap-4 text-xs">
                            <span>
                              <span className="text-muted-foreground/60">credits</span>{" "}
                              <span className="font-mono font-semibold text-amber-400">${crof.credits.toFixed(2)}</span>
                            </span>
                            {crof.usable_requests != null && (
                              <span>
                                <span className="text-muted-foreground/60">requests</span>{" "}
                                <span className="font-mono font-semibold text-emerald-400">
                                  {crof.usable_requests.toLocaleString()}
                                </span>
                                <span className="text-[10px] text-muted-foreground/40 ml-1">/ {crof.requests_plan?.toLocaleString()}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </motion.div>

                      {/* Per-model breakdown */}
                      {crof.usage && Object.keys(crof.usage).length > 0 && (
                        <motion.div variants={itemVariants} className="space-y-2">
                          <div className="text-xs text-muted-foreground/70 flex items-center gap-2 mb-1">
                            <Brain className="size-3" />
                            Usage per model
                          </div>
                          {Object.entries(crof.usage).map(([model, mu], idx) => {
                            const freshInput = Math.max(0, mu.input_tokens - mu.cached_tokens)
                            return (
                              <motion.div
                                key={model}
                                variants={itemVariants}
                                className="flex items-center justify-between rounded-lg border border-border/20 bg-card/30 px-4 py-2.5 hover:bg-card/50 transition-colors"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: modelColor(idx) }} />
                                  <span className="text-xs font-medium truncate">{model}</span>
                                </div>
                                <div className="flex items-center gap-3 text-[11px] font-mono shrink-0 ml-3">
                                  <span className="text-muted-foreground/50" title={`${mu.input_tokens.toLocaleString()} total input`}>
                                    in{" "}
                                    <span className="text-primary/60">{fmtTokens(freshInput)}</span>
                                  </span>
                                  <span className="text-muted-foreground/50">
                                    cache{" "}
                                    <span className="text-cyan-400/80">{fmtTokens(mu.cached_tokens)}</span>
                                  </span>
                                  <span className="text-muted-foreground/50">
                                    out{" "}
                                    <span className="text-emerald-400/80">{fmtTokens(mu.output_tokens)}</span>
                                  </span>
                                </div>
                              </motion.div>
                            )
                          })}
                        </motion.div>
                      )}
                    </motion.div>
                  )}
                </TabsContent>
              </Tabs>

              <motion.div
                variants={itemVariants}
                className="mt-3 text-center text-[10px] text-muted-foreground/60"
              >
                <Info className="mr-1 inline size-3 opacity-40" />
                Data from gateway state.db · Refresh to update
              </motion.div>
            </div>
          )}
        </motion.div>
      </motion.div>
    </motion.div>
  )
}
