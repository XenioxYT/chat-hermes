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
  PoundSterling,
  ExternalLink,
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
import { fetchUsageStats, fetchAccountUsage, getLastTtftTiming } from "../api/client"
import type { UsageStats, ModelUsage, PerfRecord, TtftTiming, ProviderAccountUsage } from "../api/client"
import { useModelMeta, useModelMetaInit } from "../api/modelsDev"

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
type Currency = "USD" | "GBP"

const CURRENCY_SYMBOLS: Record<Currency, { symbol: string; smallSymbol: string }> = {
  USD: { symbol: "$", smallSymbol: "¢" },
  GBP: { symbol: "£", smallSymbol: "p" },
}

const GBP_RATE_KEY = "usageGbpRate"
const GBP_RATE_TTL_MS = 24 * 3600 * 1000
// Fallback USD→GBP rate when the FX API is unreachable and no cache exists.
// Aug 2026; refreshed live from frankfurter.dev whenever the panel opens.
const GBP_RATE_FALLBACK = 0.74255

function loadCachedGbpRate(): number | null {
  try {
    const raw = localStorage.getItem(GBP_RATE_KEY)
    if (!raw) return null
    const { rate, ts } = JSON.parse(raw)
    if (Number.isFinite(rate) && rate > 0 && Date.now() - ts < GBP_RATE_TTL_MS) return rate
  } catch {
    /* corrupt cache — ignore */
  }
  return null
}

function fmtTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString()
}

// Build a currency-aware cost formatter. `rate` converts USD→currency (1 for USD).
function makeFmtCost(currency: Currency, rate: number) {
  return (c: number, known = false) => {
    const v = c * rate
    const { symbol, smallSymbol } = CURRENCY_SYMBOLS[currency]
    if (v >= 1) return `${symbol}${v.toFixed(2)}`
    if (v >= 0.001) return `${symbol}${v.toFixed(4)}`
    if (v > 0) return `${smallSymbol}${(v * 100).toFixed(2)}`
    return known ? `${symbol}0.00` : "—"
  }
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

  // TTFT = time to the first token the model emitted. Reasoning models emit
  // thinking first, so prefer first_reasoning when present; fall back to
  // first_response for non-reasoning models.
  const ttftMs =
    timing.ttft_first_reasoning_ms >= 0
      ? timing.ttft_first_reasoning_ms
      : timing.ttft_first_response_ms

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
          {fmtMs(ttftMs)}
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

function formatReset(resetAt: string | null) {
  if (!resetAt) return null
  const timestamp = Date.parse(resetAt)
  if (!Number.isFinite(timestamp)) return null
  const minutes = Math.max(0, Math.round((timestamp - Date.now()) / 60000))
  if (minutes < 60) return `resets in ${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `resets in ${hours}h`
  return `resets ${new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
}

type CostMetadata = ReturnType<typeof useModelMeta>
type CostSource = "gateway" | "models.dev"

type TokenUsageForCost = {
  model: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cost: number
  models_dev_cost?: number
}

function parseModelPrice(value?: string): number | null {
  if (!value?.trim()) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function resolveModelMetadata(model: string, metadata: CostMetadata) {
  const bareModel = model.includes("/") ? model.split("/").pop()! : model
  return metadata[model] ?? metadata[bareModel] ?? null
}

/** Strip a free-tier suffix ('deepseek-v4-flash-free' -> 'deepseek-v4-flash',
 *  'step-3.7-flash:free' -> 'step-3.7-flash'). Returns null when no suffix. */
function freeTierBase(model: string): string | null {
  for (const suffix of ["-free", ":free"]) {
    if (model.endsWith(suffix) && model.length > suffix.length) {
      return model.slice(0, -suffix.length)
    }
  }
  return null
}

function resolveModelCost(usage: TokenUsageForCost, metadata: CostMetadata): { amount: number; source: CostSource } {
  const gatewayCost = Number.isFinite(usage.cost) ? Math.max(0, usage.cost) : 0

  // Server-tracked models.dev list-price estimate (persisted in state.db).
  // This is the PRIMARY figure: it prices every session (free, subscription
  // and paid) on the same basis, so models are comparable. The gateway cost
  // is what was actually paid, which is a different (usually lower) number.
  const trackedEst = Number.isFinite(usage.models_dev_cost) ? Math.max(0, usage.models_dev_cost) : 0
  if (trackedEst > 0) return { amount: trackedEst, source: "models.dev" }

  // Client-side fallback (old gateway without tracking, or catalog offline):
  // price the model, and for free-tier names fall back to their paid base.
  const lookups = [usage.model]
  const base = freeTierBase(usage.model)
  if (base) lookups.push(base)

  for (const lookup of lookups) {
    const model = resolveModelMetadata(lookup, metadata)
    if (!model) continue
    const inputRate = parseModelPrice(model.priceIn)
    const outputRate = parseModelPrice(model.priceOut)
    const cacheRate = parseModelPrice(model.priceCacheRead) ?? inputRate
    if (inputRate === null && outputRate === null && cacheRate === null) continue
    const amount = (
      usage.input_tokens * (inputRate ?? 0)
      + usage.output_tokens * (outputRate ?? 0)
      + usage.cache_read_tokens * (cacheRate ?? 0)
    ) / 1_000_000
    if (amount > 0) return { amount, source: "models.dev" }
    // Exact match exists but prices at $0 (free tier) — try the base model.
  }

  // No list price available for this model at all (e.g. not in models.dev):
  // fall back to the gateway-recorded amount so the figure isn't zero.
  return { amount: gatewayCost, source: "gateway" }
}

function AccountQuotaCard({ account }: { account: ProviderAccountUsage }) {
  const availableWindows = account.windows.filter((window) => window.used_percent !== null)

  return (
    <div className="rounded-lg border border-primary/25 bg-primary/[0.04] px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold">{account.title}</div>
          {account.plan && <div className="mt-0.5 text-[10px] text-muted-foreground/60">{account.plan}</div>}
        </div>
        <Badge variant="secondary" className="shrink-0 text-[10px]">Live</Badge>
      </div>

      <div className="mt-3 space-y-3">
        {availableWindows.map((window) => {
          const used = Math.max(0, Math.min(100, window.used_percent || 0))
          return (
            <div key={window.label}>
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-muted-foreground">{window.label}</span>
                <span className="font-mono font-semibold text-foreground">{used.toFixed(0)}% used</span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full bg-muted/50"
                role="progressbar"
                aria-label={`${account.title} ${window.label}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={used}
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    used >= 90 ? "bg-red-400" : used >= 70 ? "bg-amber-400" : "bg-primary",
                  )}
                  style={{ width: `${used}%` }}
                />
              </div>
              {(formatReset(window.reset_at) || window.detail) && (
                <div className="mt-1 text-[10px] text-muted-foreground/55">
                  {formatReset(window.reset_at) || window.detail}
                </div>
              )}
            </div>
          )
        })}
        {account.details.map((detail) => (
          <div key={detail} className="text-[10px] text-muted-foreground/60">{detail}</div>
        ))}
      </div>
    </div>
  )
}

function AccountProviderRow({ account }: { account: ProviderAccountUsage }) {
  const status = account.status === "web_only" ? "Web only" : "Unavailable"
  return (
    <div
      className="flex min-w-0 items-center gap-2 rounded-md border border-border/20 bg-card/25 px-2.5 py-2"
      title={account.unavailable_reason || undefined}
    >
      <span className="truncate text-[10px] font-medium">{account.title}</span>
      <Badge variant="outline" className="shrink-0 text-[9px]">{status}</Badge>
      {account.settings_url && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="ml-auto"
          onClick={() => window.open(account.settings_url, "_blank", "noopener,noreferrer")}
        >
          Open <ExternalLink className="size-2.5" />
        </Button>
      )}
    </div>
  )
}

function AccountLimits({ accounts, loading }: { accounts: ProviderAccountUsage[]; loading: boolean }) {
  if (loading && accounts.length === 0) {
    return <div className="h-24 animate-pulse rounded-lg border border-border/20 bg-card/25" />
  }
  if (accounts.length === 0) return null

  const liveAccounts = accounts.filter(
    (account) => account.status === "ok" && account.windows.some((window) => window.used_percent !== null),
  )
  const otherAccounts = accounts.filter((account) => !liveAccounts.includes(account))

  return (
    <motion.section variants={itemVariants} className="space-y-2">
      <div className="flex items-center justify-between px-0.5">
        <div>
          <h3 className="text-xs font-semibold">Account limits</h3>
          <p className="text-[10px] text-muted-foreground/55">Subscription quota, separate from local token history</p>
        </div>
        {loading && <RefreshCw className="size-3 animate-spin text-muted-foreground/50" />}
      </div>
      {liveAccounts.length === 1 ? (
        <div className="flex justify-center">
          <div className="w-full max-w-md">
            <AccountQuotaCard account={liveAccounts[0]} />
          </div>
        </div>
      ) : liveAccounts.length > 1 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {liveAccounts.map((account) => <AccountQuotaCard key={account.provider} account={account} />)}
        </div>
      ) : null}
      {otherAccounts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {otherAccounts.map((account) => <AccountProviderRow key={account.provider} account={account} />)}
        </div>
      )}
    </motion.section>
  )
}

// ── By-model table ───────────────────────────────────────────────────────────
type ModelSortKey = "cost" | "tokens" | "sessions" | "name"

type ModelHistoryEntry = {
  model: string
  timestamp: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cost: number
  models_dev_cost?: number
  total_tokens: number
}

function ModelRow({
  m,
  idx,
  history,
  modelMeta,
  expanded,
  graphsOpen,
  onToggle,
  onToggleGraphs,
  fmtCost,
  currency,
}: {
  m: ModelUsage
  idx: number
  history: ModelHistoryEntry[]
  modelMeta: CostMetadata
  expanded: boolean
  graphsOpen: boolean
  onToggle: () => void
  onToggleGraphs: () => void
  fmtCost: (c: number, known?: boolean) => string
  currency: Currency
}) {
  const color = modelColor(idx)
  const CostIcon = currency === "GBP" ? PoundSterling : DollarSign
  const resolvedCost = resolveModelCost(m, modelMeta)
  const modelHistory = useMemo(
    () =>
      history
        .filter((h) => h.model === m.model && h.total_tokens > 0)
        .slice(-20)
        .map((h, i) => ({
          i,
          cost: resolveModelCost(h, modelMeta).amount,
          tokens: h.total_tokens,
          label: h.timestamp
            ? new Date(h.timestamp * 1000).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
            : "#" + i,
        })),
    [history, m.model, modelMeta],
  )
  const cacheHitPct =
    m.input_tokens + m.cache_read_tokens > 0
      ? ((m.cache_read_tokens / (m.input_tokens + m.cache_read_tokens)) * 100).toFixed(1) + "%"
      : "—"
  const tokenBreakdown = `${fmtTokens(m.input_tokens)} in · ${fmtTokens(m.output_tokens)} out · ${fmtTokens(m.cache_read_tokens)} cached`

  return (
    <div className="border-b border-border/10 last:border-b-0">
      {/* Main row */}
      <button
        type="button"
        onClick={onToggle}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-4 gap-y-0.5 px-3 py-2.5 text-left transition-colors hover:bg-card/60 sm:px-4"
      >
        {/* Model name */}
        <span className="flex items-center gap-2 min-w-0">
          <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
          <span className="font-mono text-sm font-medium truncate">{m.model}</span>
          <span className="hidden md:inline text-[10px] text-muted-foreground/50 truncate">
            {tokenBreakdown}
          </span>
        </span>
        {/* Tokens */}
        <span className="hidden sm:block text-right text-xs text-foreground/80 tabular-nums w-16">
          {fmtTokens(m.total_tokens)}
        </span>
        {/* Sessions */}
        <span className="text-right text-xs text-muted-foreground/70 tabular-nums w-14">
          {m.sessions}
          <span className="hidden sm:inline text-[10px] text-muted-foreground/50"> sess</span>
        </span>
        {/* Cost */}
        <span className="flex items-center justify-end gap-1.5 w-24">
          <span className="flex flex-col items-end leading-tight">
            <span
              className={`text-sm font-semibold tabular-nums ${resolvedCost.amount > 0 ? "text-emerald-400" : "text-muted-foreground/40"}`}
              title={
                resolvedCost.source === "models.dev"
                  ? "Models.dev list-rate estimate (usage value)"
                  : "Gateway spend (no list price in Models.dev)"
              }
            >
              {fmtCost(resolvedCost.amount, resolvedCost.source === "models.dev")}
            </span>
            {m.cost > 0 && Math.abs(m.cost - resolvedCost.amount) > 0.005 && (
              <span className="text-[9px] text-muted-foreground/50 tabular-nums" title="What the gateway recorded as spend">
                paid {fmtCost(m.cost)}
              </span>
            )}
          </span>
          <svg
            className={`size-3.5 text-muted-foreground/40 transition-transform ${expanded ? "rotate-90" : ""}`}
            viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        </span>
      </button>

      {/* Expanded detail */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="px-3 pb-3 sm:px-4 space-y-3">
              {/* Stat pills */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                <span className="rounded-md bg-black/20 px-2.5 py-1 text-[10px] text-muted-foreground/70">
                  Input <span className="font-semibold" style={{ color }}>{fmtTokens(m.input_tokens)}</span>
                </span>
                <span className="rounded-md bg-black/20 px-2.5 py-1 text-[10px] text-muted-foreground/70">
                  Output <span className="font-semibold text-foreground/80">{fmtTokens(m.output_tokens)}</span>
                </span>
                <span className="rounded-md bg-black/20 px-2.5 py-1 text-[10px] text-muted-foreground/70">
                  Cache hit <span className="font-semibold text-cyan-400">{cacheHitPct}</span>
                </span>
                {m.avg_ttft_ms >= 0 && (
                  <span className="rounded-md bg-black/20 px-2.5 py-1 text-[10px] text-muted-foreground/70">
                    TTFT <span className="font-semibold text-primary/80">{fmtMs(m.avg_ttft_ms)}</span>
                  </span>
                )}
                {m.avg_tps >= 0 && (
                  <span className="rounded-md bg-black/20 px-2.5 py-1 text-[10px] text-muted-foreground/70">
                    TPS <span className="font-semibold text-emerald-400">{fmtTps(m.avg_tps)}</span>
                  </span>
                )}
              </div>

              {modelHistory.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={onToggleGraphs}
                    className="flex items-center gap-1.5 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors"
                  >
                    <svg className={`size-2.5 transition-transform ${graphsOpen ? "rotate-90" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6" /></svg>
                    Trends
                  </button>
                  <AnimatePresence>
                    {graphsOpen && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <div className="text-[10px] text-muted-foreground/50 mb-1 flex items-center gap-1">
                              <CostIcon className="size-2.5" /> Cost trend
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
                </>
              )}
              {m.sessions === 0 && m.input_tokens > 0 && (
                <div className="flex items-center justify-center gap-2 mt-1 py-2 text-[10px] text-muted-foreground/50 italic border border-dashed border-border/20 rounded-md">
                  <BarChart3 className="size-3 opacity-40" />
                  Data is not in local state.db yet — per-day history will appear once this model is tracked here
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function ModelTable({
  models,
  history,
  modelMeta,
  fmtCost,
  currency,
}: {
  models: ModelUsage[]
  history: ModelHistoryEntry[]
  modelMeta: CostMetadata
  fmtCost: (c: number, known?: boolean) => string
  currency: Currency
}) {
  const [sortKey, setSortKey] = useState<ModelSortKey>("cost")
  const [expandedModel, setExpandedModel] = useState<string | null>(null)
  const [graphsOpen, setGraphsOpen] = useState(false)

  const sorted = useMemo(() => {
    const arr = [...models]
    switch (sortKey) {
      case "cost":
        arr.sort((a, b) => resolveModelCost(b, modelMeta).amount - resolveModelCost(a, modelMeta).amount)
        break
      case "tokens":
        arr.sort((a, b) => b.total_tokens - a.total_tokens)
        break
      case "sessions":
        arr.sort((a, b) => b.sessions - a.sessions)
        break
      case "name":
        arr.sort((a, b) => a.model.localeCompare(b.model))
        break
    }
    return arr
  }, [models, sortKey, modelMeta])

  const sortButtons: Array<{ key: ModelSortKey; label: string }> = [
    { key: "cost", label: "Cost" },
    { key: "tokens", label: "Tokens" },
    { key: "sessions", label: "Sessions" },
    { key: "name", label: "Name" },
  ]

  return (
    <div className="rounded-lg border border-border/20 bg-card/40 overflow-hidden">
      {/* Table header */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-4 px-3 sm:px-4 py-2 border-b border-border/20">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground/50">Model</span>
        <span className="hidden sm:block text-right text-[10px] uppercase tracking-wider text-muted-foreground/50 w-16">Tokens</span>
        <span className="text-right text-[10px] uppercase tracking-wider text-muted-foreground/50 w-14">Sessions</span>
        <span className="flex items-center justify-end gap-1 w-24">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground/50">Est. cost</span>
        </span>
      </div>
      {/* Sort bar */}
      <div className="flex items-center gap-1 px-3 sm:px-4 py-1.5 border-b border-border/10">
        <span className="text-[10px] text-muted-foreground/50 mr-1">Sort:</span>
        {sortButtons.map((b) => (
          <button
            key={b.key}
            type="button"
            onClick={() => setSortKey(b.key)}
            className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
              sortKey === b.key
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground/50 hover:text-muted-foreground"
            }`}
          >
            {b.label}
          </button>
        ))}
      </div>
      {/* Rows */}
      <div>
        {sorted.map((m, idx) => (
          <ModelRow
            key={m.model}
            m={m}
            idx={idx}
            history={history}
            modelMeta={modelMeta}
            expanded={expandedModel === m.model}
            graphsOpen={graphsOpen && expandedModel === m.model}
            fmtCost={fmtCost}
            currency={currency}
            onToggle={() => {
              setExpandedModel((cur) => (cur === m.model ? null : m.model))
              setGraphsOpen(false)
            }}
            onToggleGraphs={() => setGraphsOpen((v) => !v)}
          />
        ))}
      </div>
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
  modelMeta,
}: {
  history: Array<{ model: string; timestamp: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cost: number }>
  modelFilter: string
  modelMeta: CostMetadata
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
      // Use models.dev pricing for cost, falling back to raw gateway cost
      const resolved = resolveModelCost(h, modelMeta)
      groups[day].cost += resolved.source === "models.dev" ? resolved.amount : h.cost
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

function DailyCostChart({ daily, history, modelMeta, fmtCost, currency }: { daily: any[]; history: Array<{ model: string; timestamp: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cost: number; models_dev_cost?: number }>; modelMeta: CostMetadata; fmtCost: (c: number, known?: boolean) => string; currency: Currency }) {
  const dailyCostData = useMemo(() => {
    // Prefer the server-tracked per-day estimate (covers all sources and the
    // full 30-day window). Fall back to the history-based computation for
    // older gateways that don't return models_dev_cost yet.
    const hasTrackedDaily = daily.some((d) => Number.isFinite(d.models_dev_cost))
    if (hasTrackedDaily) {
      // d.models_dev_cost is the list-price estimate for ALL sessions that day
      // (paid and free) — the consistent usage-value basis. d.cost is the
      // gateway spend (actual money), which for paid sessions is already
      // included in the list estimate's scope but is a different (lower)
      // number. Use the list estimate; only fall back to gateway spend for
      // days where no list price exists at all (models not in Models.dev).
      return daily.map((d) => ({
        ...d,
        cost: (d.models_dev_cost ?? 0) > 0 ? d.models_dev_cost : (d.cost || 0),
      }))
    }

    if (history.length === 0 || daily.length === 0) return daily

    // Group history records by day and sum resolved cost
    const dailyCostMap: Record<string, number> = {}
    for (const h of history) {
      const day = h.timestamp
        ? new Date(h.timestamp * 1000).toISOString().slice(0, 10)
        : "unknown"
      const resolved = resolveModelCost(h, modelMeta)
      dailyCostMap[day] = (dailyCostMap[day] || 0) + resolved.amount
    }

    // Merge computed costs into the daily data
    return daily.map((d) => ({
      ...d,
      cost: dailyCostMap[d.date] ?? d.cost,
    }))
  }, [daily, history, modelMeta])

  const CostIcon = currency === "GBP" ? PoundSterling : DollarSign

  if (dailyCostData.length === 0) return null
  return (
    <div className="rounded-lg border border-border/30 bg-card/20 p-4">
      <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground/70">
        <CostIcon className="size-3.5 text-pink-400" />
        Daily usage value (list prices)
      </div>
      <ResponsiveContainer width="100%" height={130}>
        <AreaChart data={dailyCostData} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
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
          <Area type="monotone" dataKey="cost" name={`Cost (${currency})`} stroke="#f472b6" strokeWidth={2} dot={false} fill="url(#cost-grad)" />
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
  defaultTab?: string
  /** Render inline inside a parent container instead of as a full-screen overlay. */
  embedded?: boolean
}

export default function UsagePanel({ onClose, defaultTab = "overview", embedded = false }: UsagePanelProps) {
  useModelMetaInit()
  const modelMeta = useModelMeta()
  const [usage, setUsage] = useState<UsageStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [accounts, setAccounts] = useState<ProviderAccountUsage[]>([])
  const [accountsLoading, setAccountsLoading] = useState(true)

  const loadUsage = useCallback(async () => {
    setLoading(true)
    setAccountsLoading(true)
    const [usageResult, accountResult] = await Promise.allSettled([
      fetchUsageStats(),
      fetchAccountUsage(),
    ])
    if (usageResult.status === "fulfilled") {
      setUsage(usageResult.value)
    } else {
      console.error("[UsagePanel] usage fetch error:", usageResult.reason)
    }
    if (accountResult.status === "fulfilled") {
      setAccounts(accountResult.value.accounts || [])
    } else {
      // Older gateways do not have the account endpoint yet. Keep the panel
      // useful without showing a noisy error until the gateway is upgraded.
      setAccounts([])
    }
    setLoading(false)
    setAccountsLoading(false)
  }, [])

  useEffect(() => {
    loadUsage()
  }, [loadUsage])

  const totals = usage?.totals
  const byModel = usage?.by_model ?? []
  const history = usage?.history ?? []
  const daily = usage?.daily ?? []
  const perf = usage?.perf ?? []
  const pricedTotalCost = useMemo(() => {
    if (!totals) return 0
    // List-price estimates are the primary figure now: sum per-model resolved
    // costs (each model resolves to its models.dev estimate, with gateway
    // spend as fallback for models with no list price).
    const resolvedByModelCost = byModel.reduce((sum, model) => sum + resolveModelCost(model, modelMeta).amount, 0)
    return Math.max(0, resolvedByModelCost)
  }, [totals, byModel, modelMeta])
  const paidTotalCost = useMemo(() => Math.max(0, totals?.cost || 0), [totals])
  const hasModelsDevPricing = byModel.some((model) => resolveModelCost(model, modelMeta).source === "models.dev")

  // ── Currency (USD/GBP) ──
  const [currency, setCurrency] = useState<Currency>(() => {
    const saved = localStorage.getItem("usageCurrency")
    return saved === "USD" || saved === "GBP" ? saved : "GBP"
  })
  const [gbpRate, setGbpRate] = useState<number>(() => loadCachedGbpRate() ?? GBP_RATE_FALLBACK)

  useEffect(() => {
    let cancelled = false
    fetch("https://api.frankfurter.dev/v1/latest?base=USD&symbols=GBP")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        const rate = Number(data?.rates?.GBP)
        if (!cancelled && Number.isFinite(rate) && rate > 0) {
          setGbpRate(rate)
          try {
            localStorage.setItem(GBP_RATE_KEY, JSON.stringify({ rate, ts: Date.now() }))
          } catch {
            /* storage unavailable — keep in-memory rate */
          }
        }
      })
      .catch(() => {
        /* keep cached or fallback rate */
      })
    return () => {
      cancelled = true
    }
  }, [])

  const fmtCost = useMemo(
    () => makeFmtCost(currency, currency === "GBP" ? gbpRate : 1),
    [currency, gbpRate],
  )
  const toggleCurrency = useCallback(() => {
    setCurrency((cur) => {
      const next: Currency = cur === "USD" ? "GBP" : "USD"
      try {
        localStorage.setItem("usageCurrency", next)
      } catch {
        /* ignore */
      }
      return next
    })
  }, [])
  const CostIcon = currency === "GBP" ? PoundSterling : DollarSign

  const [historyModelFilter, setHistoryModelFilter] = useState("")

  const panel = (
    <motion.div
      className={cn(
        "relative w-full text-card-foreground",
        !embedded && "glass-heavy glass-edge max-w-5xl mx-3 my-4 sm:mx-6",
      )}
      initial={embedded ? false : { opacity: 0, y: 24, scale: 0.97 }}
      animate={embedded ? undefined : { opacity: 1, y: 0, scale: 1 }}
      exit={embedded ? undefined : { opacity: 0, y: 24, scale: 0.97 }}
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
            <Button
              variant="ghost"
              size="xs"
              onClick={toggleCurrency}
              className="gap-1 px-2 text-[11px]"
              title={`Toggle between $ and £ (1 USD = £${gbpRate.toFixed(4)})`}
            >
              <CostIcon className="h-3.5 w-3.5" />
              {currency}
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={loadUsage} disabled={loading}>
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </Button>
            {!embedded && (
              <Button variant="ghost" size="icon-sm" onClick={onClose}>
                <X className="h-4 w-4" />
              </Button>
            )}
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
              <Tabs defaultValue={defaultTab} className="w-full">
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
                </TabsList>

                {/* ── Overview ── */}
                <TabsContent value="overview" className="space-y-3 mt-0">
                  <AccountLimits accounts={accounts} loading={accountsLoading} />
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
                          icon={<CostIcon className="size-4" />}
                          label="Usage value (list prices)"
                          value={fmtCost(pricedTotalCost, hasModelsDevPricing)}
                          sub={paidTotalCost > 0
                            ? `Models.dev list-rate estimates (all sessions) · gateway spend ${fmtCost(paidTotalCost)}`
                            : "Models.dev list-rate estimates (all sessions)"}
                          color="#f472b6"
                        />
                      </motion.div>

                    </motion.div>
                  )}
                </TabsContent>

                {/* ── By Model ── */}
                <TabsContent value="models" className="mt-0">
                  {byModel.length === 0 ? (
                    <motion.div variants={itemVariants} className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/30 py-12 text-center text-xs text-muted-foreground/50">
                      <Layers className="mb-2 size-6 opacity-40" />
                      No model data yet.
                    </motion.div>
                  ) : (
                    <motion.div variants={itemVariants}>
                      <ModelTable models={byModel} history={history} modelMeta={modelMeta} fmtCost={fmtCost} currency={currency} />
                    </motion.div>
                  )}
                </TabsContent>

                {/* ── TTFT / TPS ── */}
                <TabsContent value="perf" className="space-y-3 mt-0">
                  <LatestTtftBadge />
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
                            models={byModel.map((m) => m.model).filter(Boolean)}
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
                          <ModelDailyBreakdown history={history} modelFilter={historyModelFilter} modelMeta={modelMeta} />
                        </motion.div>
                      )}
                      <motion.div variants={itemVariants}>
                        <DailyCostChart daily={daily} history={history} modelMeta={modelMeta} fmtCost={fmtCost} currency={currency} />
                      </motion.div>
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
    )

    if (embedded) {
      return panel
    }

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
        {panel}
      </motion.div>
    )
}
