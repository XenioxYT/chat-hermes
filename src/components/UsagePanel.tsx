import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { motion, AnimatePresence } from "framer-motion"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  Activity,
  BarChart3,
  Brain,
  ChevronRight,
  Clock,
  Database,
  DollarSign,
  ExternalLink,
  Gauge,
  Info,
  Layers,
  PoundSterling,
  ReceiptText,
  RefreshCw,
  Server,
  Sparkles,
  Timer,
  TrendingUp,
  X,
  Zap,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchUsageStats, fetchAccountUsage, getLastTtftTiming } from "../api/client"
import type {
  DailyUsage,
  ModelUsage,
  PerfRecord,
  ProviderAccountUsage,
  TtftTiming,
  UsageStats,
} from "../api/client"
import {
  getModelMetaFor,
  shortModelId,
  useModelMeta,
  useModelMetaInit,
} from "../api/modelsDev"
import type { ModelMeta } from "../data/modelsData"
import { CHART_TOOLTIP_PROPS, ChartTooltip } from "./ChartTooltip"
import { themedSvgColor } from "./ChartWidget"

// ── Shared display constants ──────────────────────────────────────────────────

// Chart palette ramps (--chart-1..9) resolved to concrete SVG colours at render
// time, so light/dark both stay on the theme instead of hard-coded hexes.
const MODEL_COLOR_VARS = [
  "--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5",
  "--chart-6", "--chart-7", "--chart-8", "--chart-9",
]

const chartSvgColor = (variable: string, fallback: string) =>
  themedSvgColor(variable, fallback)

const chartColors = () => ({
  input: chartSvgColor("--chart-1", "#22c55e"),
  cache: chartSvgColor("--chart-4", "#38bdf8"),
  output: chartSvgColor("--chart-2", "#34d399"),
  value: chartSvgColor("--chart-3", "#f472b6"),
  ttft: chartSvgColor("--chart-8", "#a78bfa"),
  tps: chartSvgColor("--chart-2", "#34d399"),
  grid: "rgba(148, 163, 184, 0.08)",
  tick: chartSvgColor("--muted-foreground", "#94a3b8"),
})

const modelColor = (index: number) => {
  const variable = MODEL_COLOR_VARS[index % MODEL_COLOR_VARS.length]
  return chartSvgColor(variable, "#818cf8")
}

let gradientId = 0
function nextGradientId(prefix: string) {
  gradientId += 1
  return `${prefix}-${gradientId}`
}

// ── Formatters ────────────────────────────────────────────────────────────────

type Currency = "USD" | "GBP"

type CurrencySymbols = {
  symbol: string
  smallSymbol: string
}

const CURRENCY_SYMBOLS: Record<Currency, CurrencySymbols> = {
  USD: { symbol: "$", smallSymbol: "¢" },
  GBP: { symbol: "£", smallSymbol: "p" },
}

const GBP_RATE_KEY = "usageGbpRate"
const GBP_RATE_TTL_MS = 24 * 60 * 60 * 1000
const GBP_RATE_FALLBACK = 0.74255

function loadCachedGbpRate(): number | null {
  try {
    const raw = localStorage.getItem(GBP_RATE_KEY)
    if (!raw) return null
    const { rate, ts } = JSON.parse(raw)
    if (Number.isFinite(rate) && rate > 0 && Date.now() - ts < GBP_RATE_TTL_MS) {
      return rate
    }
  } catch {
    // Ignore an unavailable or corrupt browser cache.
  }
  return null
}

function fmtTokens(value: number) {
  const n = Number.isFinite(value) ? Math.max(0, value) : 0
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString()
}

function fmtExactTokens(value: number) {
  return Math.max(0, Number.isFinite(value) ? value : 0).toLocaleString()
}

function makeFmtCost(currency: Currency, usdToCurrency: number) {
  return (usd: number, known = false) => {
    const value = Math.max(0, Number.isFinite(usd) ? usd : 0) * usdToCurrency
    const { symbol, smallSymbol } = CURRENCY_SYMBOLS[currency]
    if (value >= 1) return `${symbol}${value.toFixed(2)}`
    if (value >= 0.001) return `${symbol}${value.toFixed(4)}`
    if (value > 0) return `${smallSymbol}${(value * 100).toFixed(2)}`
    return known ? `${symbol}0.00` : "Not priced"
  }
}

function fmtRate(value: number | null) {
  if (value === null) return "Not listed"
  if (value === 0) return "$0.00/M"
  if (value < 0.01) return `$${value.toFixed(4)}/M`
  if (value < 1) return `$${value.toFixed(3)}/M`
  return `$${value.toFixed(2)}/M`
}

function fmtMs(value: number) {
  if (!Number.isFinite(value) || value < 0) return "Not recorded"
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}s`
  return `${Math.round(value)}ms`
}

function fmtTps(value: number) {
  if (!Number.isFinite(value) || value < 0) return "Not recorded"
  return `${value.toFixed(1)} t/s`
}

function fmtPercent(value: number | null, digits = 1) {
  if (value === null || !Number.isFinite(value)) return "Not recorded"
  return `${value.toFixed(digits)}%`
}

function average(values: number[]) {
  if (values.length === 0) return -1
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function validPerfValue(value: number) {
  return Number.isFinite(value) && value >= 0
}

function validTpsRecord(record: Pick<PerfRecord, "ttft_ms" | "tps">) {
  return validPerfValue(record.ttft_ms) && validPerfValue(record.tps)
}

function percentile(values: number[], percentileValue: number) {
  if (values.length === 0) return -1
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(percentileValue * sorted.length) - 1))
  return sorted[index]
}

function modelTokenVolume(model: Pick<ModelUsage, "input_tokens" | "cache_read_tokens" | "output_tokens">) {
  return Math.max(0, model.input_tokens) + Math.max(0, model.cache_read_tokens) + Math.max(0, model.output_tokens)
}

function cacheHitRate(inputTokens: number, cacheTokens: number): number | null {
  const denominator = Math.max(0, inputTokens) + Math.max(0, cacheTokens)
  if (denominator <= 0) return null
  return (Math.max(0, cacheTokens) / denominator) * 100
}

function dayKey(timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "unknown"
  return new Date(timestamp * 1_000).toISOString().slice(0, 10)
}

function dayLabel(date: string) {
  if (!date || date === "unknown") return "Unknown"
  const parsed = new Date(`${date}T00:00:00`)
  if (!Number.isFinite(parsed.getTime())) return date
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function timestampLabel(timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "Unknown"
  return new Date(timestamp * 1_000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

// ── Models.dev pricing ───────────────────────────────────────────────────────

type CostMetadata = ReturnType<typeof useModelMeta>
type CostSource = "models.dev" | "gateway"

type TokenUsageForCost = {
  model: string
  provider?: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cost: number
  models_dev_cost?: number
}

type ModelRates = {
  input: number | null
  output: number | null
  cache: number | null
  cacheReported: boolean
  known: boolean
}

type ResolvedCost = {
  amount: number
  source: CostSource
  known: boolean
  metadata: ModelMeta | null
}

function parseModelPrice(value?: string | null): number | null {
  if (value === undefined || value === null || !String(value).trim()) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function modelProvider(model: string) {
  const separator = model.indexOf("/")
  return separator > 0 ? model.slice(0, separator) : ""
}

function resolveModelMetadata(model: string, metadata: CostMetadata, provider = ""): ModelMeta | null {
  return getModelMetaFor(metadata, provider || modelProvider(model), model)
    ?? metadata[model]
    ?? metadata[shortModelId(model)]
    ?? null
}

function modelRates(metadata: ModelMeta | null): ModelRates {
  const input = parseModelPrice(metadata?.priceIn)
  const output = parseModelPrice(metadata?.priceOut)
  const cacheReported = parseModelPrice(metadata?.priceCacheRead)
  const cache = cacheReported ?? input
  return {
    input,
    output,
    cache,
    cacheReported: cacheReported !== null,
    known: input !== null || output !== null || cacheReported !== null,
  }
}

function preferredModelMetadata(model: string, metadata: CostMetadata, provider = ""): ModelMeta | null {
  const exact = resolveModelMetadata(model, metadata, provider)
  const exactRates = modelRates(exact)
  const base = freeTierBase(model)
  const exactIsFreeTier = Boolean(
    base
    && exactRates.known
    && [exactRates.input, exactRates.output, exactRates.cache].every((rate) => rate === null || rate === 0),
  )
  return exactIsFreeTier
    ? resolveModelMetadata(base!, metadata, provider) ?? exact
    : exact
}

/** Remove a free-tier suffix so the paid catalogue rate can be used as a fallback. */
function freeTierBase(model: string): string | null {
  for (const suffix of ["-free", ":free"]) {
    if (model.endsWith(suffix) && model.length > suffix.length) {
      return model.slice(0, -suffix.length)
    }
  }
  return null
}

function resolveModelCost(
  usage: TokenUsageForCost,
  metadata: CostMetadata,
): ResolvedCost {
  const gatewayCost = Number.isFinite(usage.cost) ? Math.max(0, usage.cost) : 0
  const trackedEstimate = Number.isFinite(usage.models_dev_cost)
    ? Math.max(0, usage.models_dev_cost || 0)
    : 0

  // The server has already priced the exact provider route when this value is
  // present. It is the most reliable figure for mixed-provider model rows.
  if (trackedEstimate > 0) {
    return {
      amount: trackedEstimate,
      source: "models.dev",
      known: true,
      metadata: preferredModelMetadata(usage.model, metadata, usage.provider),
    }
  }

  const candidates = [usage.model]
  const base = freeTierBase(usage.model)
  if (base) candidates.push(base)

  for (const candidate of candidates) {
    const model = resolveModelMetadata(candidate, metadata, usage.provider)
    const rates = modelRates(model)
    if (!rates.known) continue

    // A free-tier catalogue entry can be explicitly zero-priced while its
    // paid base model still has the public API rate we want to display.
    if (candidate === usage.model && base && [rates.input, rates.output, rates.cache].every((rate) => rate === null || rate === 0)) {
      continue
    }

    const amount = (
      usage.input_tokens * (rates.input ?? 0)
      + usage.output_tokens * (rates.output ?? 0)
      + usage.cache_read_tokens * (rates.cache ?? 0)
    ) / 1_000_000

    // A known zero-rate model is still a valid models.dev result and must
    // display $0.00 rather than being mistaken for missing data.
    return { amount: Math.max(0, amount), source: "models.dev", known: true, metadata: model }
  }

  return { amount: gatewayCost, source: "gateway", known: false, metadata: null }
}

// ── Small shared UI primitives ────────────────────────────────────────────────

// Light mode needs darker steps for AA text contrast on near-white cards
// (measured: -400 shades land at 1.6-2.7:1); dark mode keeps the -400s.
const KPI_TONES = {
  primary: { icon: "bg-primary/12 text-primary", value: "text-primary" },
  cyan: { icon: "bg-cyan-400/10 text-cyan-700 dark:text-cyan-400", value: "text-cyan-700 dark:text-cyan-400" },
  emerald: { icon: "bg-emerald-400/10 text-emerald-700 dark:text-emerald-400", value: "text-emerald-700 dark:text-emerald-400" },
  pink: { icon: "bg-pink-400/10 text-pink-700 dark:text-pink-400", value: "text-pink-700 dark:text-pink-400" },
  amber: { icon: "bg-amber-400/10 text-amber-700 dark:text-amber-400", value: "text-amber-700 dark:text-amber-400" },
  violet: { icon: "bg-violet-400/10 text-violet-700 dark:text-violet-400", value: "text-violet-700 dark:text-violet-400" },
} as const

type KpiTone = keyof typeof KPI_TONES

function KpiCard({
  icon,
  label,
  value,
  detail,
  tone = "primary",
}: {
  icon: ReactNode
  label: string
  value: string
  detail: string
  tone?: KpiTone
}) {
  const colours = KPI_TONES[tone]
  return (
    <div className="rounded-xl border border-border/30 bg-card/35 p-3.5 transition-colors hover:bg-card/55">
      <div className="flex items-center gap-2.5">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", colours.icon)}>
          {icon}
        </span>
        <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      </div>
      <div className={cn("mt-3 font-mono text-xl font-semibold tracking-tight", colours.value)}>
        {value}
      </div>
      <div className="mt-1 text-[10px] leading-4 text-muted-foreground/60">{detail}</div>
    </div>
  )
}

function SectionHeading({
  icon,
  eyebrow,
  title,
  description,
  action,
}: {
  icon?: ReactNode
  eyebrow?: string
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {icon && <span className="text-primary/80">{icon}</span>}
          {eyebrow && <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary/70">{eyebrow}</span>}
        </div>
        <h3 className="mt-1 text-sm font-semibold tracking-tight">{title}</h3>
        {description && <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground/65">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

function EmptyState({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/30 bg-card/20 px-5 py-12 text-center">
      <span className="mb-3 text-muted-foreground/45">{icon}</span>
      <div className="text-sm font-medium text-foreground/75">{title}</div>
      <div className="mt-1 max-w-sm text-xs leading-5 text-muted-foreground/55">{detail}</div>
    </div>
  )
}

function DetailMetric({ label, value, detail, tone = "text-foreground" }: { label: string; value: string; detail?: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-border/20 bg-background/25 px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground/55">{label}</div>
      <div className={cn("mt-1 font-mono text-sm font-semibold", tone)}>{value}</div>
      {detail && <div className="mt-0.5 text-[10px] leading-4 text-muted-foreground/55">{detail}</div>}
    </div>
  )
}

// ── Pricing explanation ───────────────────────────────────────────────────────

function PricingHero({
  value,
  gatewaySpend,
  fmtCost,
  hasKnownValue,
  pricedModels,
  totalModels,
  sessions,
}: {
  value: number
  gatewaySpend: number
  fmtCost: (value: number, known?: boolean) => string
  hasKnownValue: boolean
  pricedModels: number
  totalModels: number
  sessions: number
}) {
  const displayKnown = hasKnownValue || sessions === 0
  const coverage = totalModels > 0 ? `${pricedModels}/${totalModels} models priced` : "No model rates yet"

  return (
    <div className="overflow-hidden rounded-2xl border border-primary/25 bg-primary/[0.045]">
      <div className="flex flex-col gap-5 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
        <div className="flex min-w-0 gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
            <ReceiptText className="size-5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary/80">Pricing basis</span>
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">models.dev list rates</Badge>
            </div>
            <h3 className="mt-1.5 text-base font-semibold tracking-tight">API-equivalent usage value</h3>
            <p className="mt-1.5 max-w-2xl text-xs leading-5 text-muted-foreground/70">
              What the recorded token volume would cost at the public API rates for each model.
              This deliberately ignores subscriptions, credits, discounts, and gateway billing.
            </p>
          </div>
        </div>
        <div className="sm:min-w-[150px] sm:text-right">
          <div className="font-mono text-2xl font-semibold tracking-tight text-pink-700 dark:text-pink-400">
            {fmtCost(value, displayKnown)}
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground/60">current recorded period</div>
        </div>
      </div>

      <div className="grid border-t border-primary/15 sm:grid-cols-3">
        <div className="border-b border-primary/15 px-4 py-3 sm:border-b-0 sm:border-r sm:px-5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground/55">API-equivalent value</div>
          <div className="mt-1 text-xs font-medium text-foreground/80">{coverage}</div>
          <div className="mt-0.5 text-[10px] leading-4 text-muted-foreground/55">Raw rates are listed in USD per million tokens.</div>
        </div>
        <div className="border-b border-primary/15 px-4 py-3 sm:border-b-0 sm:border-r sm:px-5">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground/55">
            Gateway spend
            <Info className="size-3" />
          </div>
          <div className="mt-1 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">{fmtCost(gatewaySpend, true)}</div>
          <div className="mt-0.5 text-[10px] leading-4 text-muted-foreground/55">What the gateway reported as payable after plan coverage.</div>
        </div>
        <div className="px-4 py-3 sm:px-5">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground/55">Why they differ</div>
          <div className="mt-1 text-xs font-medium text-foreground/80">Estimate versus billing record</div>
          <div className="mt-0.5 text-[10px] leading-4 text-muted-foreground/55">A subscription request can have API value but zero gateway spend.</div>
        </div>
      </div>
    </div>
  )
}

// ── Provider limits ───────────────────────────────────────────────────────────

function formatReset(resetAt: string | null) {
  if (!resetAt) return null
  const timestamp = Date.parse(resetAt)
  if (!Number.isFinite(timestamp)) return null
  const minutes = Math.max(0, Math.round((timestamp - Date.now()) / 60_000))
  if (minutes < 60) return `resets in ${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `resets in ${hours}h`
  return `resets ${new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
}

function ProviderLimit({ account }: { account: ProviderAccountUsage }) {
  const windows = account.windows.filter((window) => window.used_percent !== null)
  return (
    <div className="rounded-xl border border-border/25 bg-card/30 p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold">{account.title}</div>
          {account.plan && <div className="mt-0.5 text-[10px] text-muted-foreground/60">{account.plan}</div>}
        </div>
        <Badge variant="outline" className="shrink-0 text-[9px]">Live</Badge>
      </div>
      {windows.length > 0 ? (
        <div className="mt-3 space-y-3">
          {windows.map((window) => {
            const used = Math.max(0, Math.min(100, window.used_percent || 0))
            return (
              <div key={window.label}>
                <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
                  <span className="text-muted-foreground">{window.label}</span>
                  <span className="font-mono font-semibold text-foreground">{used.toFixed(0)}% used</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted/50">
                  <div
                    className={cn(
                      "h-full rounded-full transition-[width] duration-300",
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
        </div>
      ) : (
        <div className="mt-3 text-[10px] leading-4 text-muted-foreground/55">
          {account.unavailable_reason || "No live quota windows were returned."}
        </div>
      )}
    </div>
  )
}

function ProviderLimitRow({ account }: { account: ProviderAccountUsage }) {
  const status = account.status === "web_only" ? "Web only" : "Unavailable"
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border/20 bg-card/25 px-3 py-2">
      <span className="truncate text-[11px] font-medium">{account.title}</span>
      <Badge variant="outline" className="shrink-0 text-[9px]">{status}</Badge>
      {account.settings_url && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="ml-auto gap-1"
          onClick={() => window.open(account.settings_url, "_blank", "noopener,noreferrer")}
        >
          Open <ExternalLink className="size-2.5" />
        </Button>
      )}
    </div>
  )
}

function ProviderLimits({ accounts, loading }: { accounts: ProviderAccountUsage[]; loading: boolean }) {
  if (loading && accounts.length === 0) {
    return <div className="h-32 animate-pulse rounded-xl border border-border/20 bg-card/25" />
  }
  if (accounts.length === 0) return null

  const live = accounts.filter(
    (account) => account.status === "ok" && account.windows.some((window) => window.used_percent !== null),
  )
  const other = accounts.filter((account) => !live.includes(account))

  return (
    <section className="space-y-3">
      <SectionHeading
        icon={<Server className="size-4" />}
        eyebrow="Accounts"
        title="Provider limits"
        description="Live subscription windows are separate from the API-equivalent value above."
      />
      {live.length > 0 && (
        <div className={cn("grid gap-3", live.length > 1 && "sm:grid-cols-2")}>
          {live.map((account) => <ProviderLimit key={account.provider} account={account} />)}
        </div>
      )}
      {other.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {other.map((account) => <ProviderLimitRow key={account.provider} account={account} />)}
        </div>
      )}
    </section>
  )
}

// ── Daily activity chart and model ranking ────────────────────────────────────

type DailyView = DailyUsage & {
  value: number
  valueKnown: boolean
  volume: number
  cacheHit: number | null
  label: string
}

type HistoryEntry = UsageStats["history"][number]

type AttributedRoute = {
  model: string
  provider?: string
  billing_base_url?: string
  billing_mode?: string
  route_id?: string
}

function usageRouteKey(route: AttributedRoute): string {
  return route.route_id
    ?? [route.model, route.provider || "", route.billing_base_url || "", route.billing_mode || ""].join("\u0000")
}

function usageRouteLabel(route: AttributedRoute): string {
  const provider = route.provider?.trim()
  const mode = route.billing_mode?.trim()
  const suffix = [provider, mode].filter(Boolean).join(" · ")
  return suffix ? `${shortModelId(route.model)} · ${suffix}` : shortModelId(route.model)
}

function dailyValueFromHistory(
  date: string,
  history: HistoryEntry[],
  metadata: CostMetadata,
) {
  const entries = history.filter((entry) => dayKey(entry.timestamp) === date)
  if (entries.length === 0) return { value: 0, known: false }

  let value = 0
  let known = false
  for (const entry of entries) {
    const resolved = resolveModelCost(entry, metadata)
    value += resolved.amount
    known ||= resolved.source === "models.dev"
  }
  return { value, known }
}

function toDailyViews(daily: DailyUsage[], history: HistoryEntry[], metadata: CostMetadata): DailyView[] {
  return daily.map((entry) => {
    const fallback = dailyValueFromHistory(entry.date, history, metadata)
    const tracked = Number(entry.models_dev_cost)
    const hasTrackedValue = Number.isFinite(tracked) && tracked > 0
    const value = hasTrackedValue ? tracked : (fallback.known || fallback.value > 0 ? fallback.value : Math.max(0, entry.cost || 0))
    const valueKnown = hasTrackedValue || fallback.known
    return {
      ...entry,
      value,
      valueKnown,
      volume: modelTokenVolume(entry),
      cacheHit: cacheHitRate(entry.input_tokens, entry.cache_read_tokens),
      label: dayLabel(entry.date),
    }
  })
}

function dailyViewsFromHistory(history: HistoryEntry[], modelFilter: string, metadata: CostMetadata): DailyView[] {
  const groups: Record<string, DailyView> = {}
  for (const entry of history) {
    if (modelFilter && usageRouteKey(entry) !== modelFilter) continue
    const date = dayKey(entry.timestamp)
    if (!groups[date]) {
      groups[date] = {
        date,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cost: 0,
        models_dev_cost: 0,
        sessions: 0,
        value: 0,
        valueKnown: false,
        volume: 0,
        cacheHit: null,
        label: dayLabel(date),
      }
    }
    const group = groups[date]
    group.input_tokens += entry.input_tokens || 0
    group.output_tokens += entry.output_tokens || 0
    group.cache_read_tokens += entry.cache_read_tokens || 0
    group.cost += entry.cost || 0
    group.sessions += 1
    const resolved = resolveModelCost(entry, metadata)
    group.value += resolved.amount
    group.valueKnown ||= resolved.source === "models.dev"
  }

  return Object.values(groups)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((entry) => ({
      ...entry,
      models_dev_cost: entry.value,
      volume: modelTokenVolume(entry),
      cacheHit: cacheHitRate(entry.input_tokens, entry.cache_read_tokens),
    }))
}

function ActivityChart({ data, fmtCost }: { data: DailyView[]; fmtCost: (value: number, known?: boolean) => string }) {
  const [metric, setMetric] = useState<"tokens" | "value">("tokens")
  const areaGradient = useMemo(() => nextGradientId("activity-area"), [data, metric])

  if (data.length === 0) {
    return (
      <EmptyState
        icon={<TrendingUp className="size-7" />}
        title="No daily activity yet"
        detail="Daily token volume and API-equivalent value will appear after the first recorded run."
      />
    )
  }

  return (
    <div className="rounded-xl border border-border/30 bg-card/25 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionHeading
          icon={<TrendingUp className="size-4" />}
          eyebrow="Activity"
          title="Usage over time"
          description={metric === "tokens" ? "Fresh input, cached input, and output token volume by day." : "The same activity priced at models.dev list rates."}
        />
        <div className="flex rounded-lg border border-border/30 bg-background/25 p-0.5">
          {(["tokens", "value"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setMetric(option)}
              className={cn(
                "rounded-md px-2.5 py-1 text-[10px] font-medium transition-colors",
                metric === option ? "bg-primary/15 text-primary" : "text-muted-foreground/60 hover:text-foreground",
              )}
            >
              {option === "tokens" ? "Token volume" : "API value"}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 min-h-[230px]">
        <ResponsiveContainer width="100%" height={230}>
          <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={areaGradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={metric === "tokens" ? chartColors().output : chartColors().value} stopOpacity={0.28} />
                <stop offset="95%" stopColor={metric === "tokens" ? chartColors().output : chartColors().value} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 9, fill: chartColors().tick }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 9, fill: chartColors().tick }}
              axisLine={false}
              tickLine={false}
              width={52}
              tickFormatter={metric === "tokens" ? fmtTokens : (value) => fmtCost(Number(value), true)}
            />
            <Tooltip
              {...CHART_TOOLTIP_PROPS}
              cursor={false}
              content={(
                <ChartTooltip
                  multi
                  formatter={(value) => metric === "tokens" ? fmtExactTokens(value) : fmtCost(value, true)}
                />
              )}
            />
            {metric === "tokens" ? (
              <>
                <Area type="monotone" dataKey="input_tokens" name="Fresh input" stackId="tokens" stroke={chartColors().input} fill={chartColors().input} fillOpacity={0.7} strokeWidth={1.5} dot={false} />
                <Area type="monotone" dataKey="cache_read_tokens" name="Cached input" stackId="tokens" stroke={chartColors().cache} fill={chartColors().cache} fillOpacity={0.72} strokeWidth={1.5} dot={false} />
                <Area type="monotone" dataKey="output_tokens" name="Output" stackId="tokens" stroke={chartColors().output} fill={`url(#${areaGradient})`} fillOpacity={1} strokeWidth={1.7} dot={false} />
                <Legend wrapperStyle={{ fontSize: 10, color: chartColors().tick, paddingTop: 8 }} iconType="circle" iconSize={6} />
              </>
            ) : (
              <Area type="monotone" dataKey="value" name="API value" stroke={chartColors().value} fill={`url(#${areaGradient})`} strokeWidth={2} dot={false} />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

type EnrichedModel = ModelUsage & {
  volume: number
  cacheHit: number | null
  resolvedCost: ResolvedCost
}

function TopModels({ models, totalValue, fmtCost }: { models: EnrichedModel[]; totalValue: number; fmtCost: (value: number, known?: boolean) => string }) {
  const ranked = [...models]
    .sort((a, b) => {
      const costDifference = b.resolvedCost.amount - a.resolvedCost.amount
      return costDifference !== 0 ? costDifference : b.volume - a.volume
    })
    .slice(0, 5)
  const totalVolume = models.reduce((sum, model) => sum + model.volume, 0)
  const shareBasis = totalValue > 0 ? "API value" : "token volume"
  const denominator = totalValue > 0 ? totalValue : totalVolume

  return (
    <div className="rounded-xl border border-border/30 bg-card/25 p-4 sm:p-5">
      <SectionHeading
        icon={<Sparkles className="size-4" />}
        eyebrow="Breakdown"
        title="Most-used model routes"
        description="The largest contributors to the recorded usage value. Provider labels come from each per-call route."
      />
      <div className="mt-4 space-y-3">
        {ranked.length === 0 ? (
          <div className="text-xs text-muted-foreground/55">No model records yet.</div>
        ) : ranked.map((model, index) => {
          const basis = totalValue > 0 ? model.resolvedCost.amount : model.volume
          const share = denominator > 0 ? (basis / denominator) * 100 : 0
          return (
            <div key={usageRouteKey(model)}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: modelColor(index) }} />
                  <span className="truncate font-mono text-xs font-medium">{usageRouteLabel(model)}</span>
                </div>
                <span className="shrink-0 font-mono text-xs font-semibold text-pink-700 dark:text-pink-400">
                  {totalValue > 0 ? fmtCost(model.resolvedCost.amount, model.resolvedCost.known) : `${fmtTokens(model.volume)} tokens`}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground/55">
                <span>{fmtTokens(model.volume)} tokens · {model.sessions} session{model.sessions === 1 ? "" : "s"}</span>
                <span>{share.toFixed(1)}% of {shareBasis}</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted/45">
                <div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.min(100, Math.max(1, share))}%` }} />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Overview tab ──────────────────────────────────────────────────────────────

function OverviewTab({
  totals,
  models,
  daily,
  history,
  perf,
  metadata,
  totalValue,
  gatewaySpend,
  fmtCost,
  hasKnownValue,
  pricedModels,
  accounts,
  accountsLoading,
}: {
  totals: UsageStats["totals"]
  models: EnrichedModel[]
  daily: DailyUsage[]
  history: HistoryEntry[]
  perf: PerfRecord[]
  metadata: CostMetadata
  totalValue: number
  gatewaySpend: number
  fmtCost: (value: number, known?: boolean) => string
  hasKnownValue: boolean
  pricedModels: number
  accounts: ProviderAccountUsage[]
  accountsLoading: boolean
}) {
  const dailyViews = useMemo(() => toDailyViews(daily, history, metadata), [daily, history, metadata])
  const totalVolume = Math.max(0, totals.input_tokens) + Math.max(0, totals.cache_read_tokens) + Math.max(0, totals.output_tokens)
  const cacheRate = cacheHitRate(totals.input_tokens, totals.cache_read_tokens)
  const avgTtft = average(perf.filter((record) => validPerfValue(record.ttft_ms)).map((record) => record.ttft_ms))
  const avgTps = average(perf.filter(validTpsRecord).map((record) => record.tps))

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-5">
      <motion.div variants={itemVariants}>
        <PricingHero
          value={totalValue}
          gatewaySpend={gatewaySpend}
          fmtCost={fmtCost}
          hasKnownValue={hasKnownValue}
          pricedModels={pricedModels}
          totalModels={models.length}
          sessions={totals.sessions}
        />
      </motion.div>

      {totals.sessions === 0 ? (
        <motion.div variants={itemVariants}>
          <EmptyState
            icon={<Brain className="size-7" />}
            title="No usage data yet"
            detail="Send a message or run an automation and this dashboard will start filling with model, token, pricing, and performance data."
          />
        </motion.div>
      ) : (
        <>
          <motion.section variants={itemVariants} className="space-y-3">
            <SectionHeading
              icon={<Gauge className="size-4" />}
              eyebrow="At a glance"
              title="What the recorded usage contains"
              description="Token volume includes fresh input, cached input, and generated output. Cache hit rate is calculated only over input tokens."
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              <KpiCard
                icon={<Database className="size-4" />}
                label="Token volume"
                value={fmtTokens(totalVolume)}
                detail={`${fmtTokens(totals.input_tokens)} fresh · ${fmtTokens(totals.cache_read_tokens)} cached · ${fmtTokens(totals.output_tokens)} output`}
                tone="primary"
              />
              <KpiCard
                icon={<Zap className="size-4" />}
                label="Fresh input"
                value={fmtTokens(totals.input_tokens)}
                detail="Prompt and context tokens not served from cache"
                tone="violet"
              />
              <KpiCard
                icon={<Brain className="size-4" />}
                label="Output tokens"
                value={fmtTokens(totals.output_tokens)}
                detail={totals.reasoning_tokens > 0 ? `${fmtTokens(totals.reasoning_tokens)} reasoning tokens included` : "Generated response tokens"}
                tone="emerald"
              />
              <KpiCard
                icon={<Layers className="size-4" />}
                label="Cache hit rate"
                value={fmtPercent(cacheRate)}
                detail={`${fmtTokens(totals.cache_read_tokens)} cached of ${fmtTokens(totals.input_tokens + totals.cache_read_tokens)} input tokens`}
                tone="cyan"
              />
              <KpiCard
                icon={<Timer className="size-4" />}
                label="Average TTFT"
                value={avgTtft >= 0 ? fmtMs(avgTtft) : "Not recorded"}
                detail="Time to the first model token across tracked samples"
                tone="amber"
              />
              <KpiCard
                icon={<Activity className="size-4" />}
                label="Average TPS"
                value={avgTps >= 0 ? fmtTps(avgTps) : "Not recorded"}
                detail="Generation speed, excluding tool-execution gaps"
                tone="pink"
              />
            </div>
          </motion.section>

          <motion.div variants={itemVariants} className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.65fr)]">
            <ActivityChart data={dailyViews} fmtCost={fmtCost} />
            <TopModels models={models} totalValue={totalValue} fmtCost={fmtCost} />
          </motion.div>

          <motion.div variants={itemVariants}>
            <ProviderLimits accounts={accounts} loading={accountsLoading} />
          </motion.div>
        </>
      )}
    </motion.div>
  )
}

// ── By-model tab ──────────────────────────────────────────────────────────────

function RateCell({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-lg border border-border/20 bg-background/20 px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground/55">{label}</div>
      <div className="mt-1 font-mono text-xs font-semibold text-foreground/85">{value}</div>
      {detail && <div className="mt-0.5 text-[10px] leading-4 text-muted-foreground/55">{detail}</div>}
    </div>
  )
}

function ModelRecentHistory({ model, history, metadata, fmtCost }: { model: EnrichedModel; history: HistoryEntry[]; metadata: CostMetadata; fmtCost: (value: number, known?: boolean) => string }) {
  const entries = history.filter((entry) => usageRouteKey(entry) === usageRouteKey(model)).slice(-6).reverse()
  if (entries.length === 0) {
    return <div className="text-xs text-muted-foreground/55">No per-session history is available for this model.</div>
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border/20">
      <table className="w-full min-w-[530px] text-left text-xs">
        <thead className="border-b border-border/25 bg-muted/20 text-[10px] uppercase tracking-wider text-muted-foreground/55">
          <tr>
            <th className="px-3 py-2 font-medium">Run</th>
            <th className="px-3 py-2 text-right font-medium">Volume</th>
            <th className="px-3 py-2 text-right font-medium">Fresh / cached</th>
            <th className="px-3 py-2 text-right font-medium">API value</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const resolved = resolveModelCost(entry, metadata)
            return (
              <tr key={`${entry.session_id}-${entry.timestamp}`} className="border-b border-border/15 last:border-b-0">
                <td className="px-3 py-2 text-muted-foreground/75">{timestampLabel(entry.timestamp)}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtTokens(entry.input_tokens + entry.cache_read_tokens + entry.output_tokens)}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground/70">{fmtTokens(entry.input_tokens)} / {fmtTokens(entry.cache_read_tokens)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold text-pink-700 dark:text-pink-400">{fmtCost(resolved.amount, resolved.known)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function ModelDetail({ model, history, metadata, fmtCost, currency }: { model: EnrichedModel; history: HistoryEntry[]; metadata: CostMetadata; fmtCost: (value: number, known?: boolean) => string; currency: Currency }) {
  const rates = modelRates(model.resolvedCost.metadata)
  const cacheDetail = rates.cacheReported ? "catalogue cache-read rate" : rates.input !== null ? "uses input rate when cache rate is absent" : undefined
  const displayName = model.resolvedCost.metadata?.displayName
  const providerName = model.resolvedCost.metadata?.providerName

  return (
    <motion.div
      key={usageRouteKey(model)}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.18 }}
      className="rounded-xl border border-primary/25 bg-primary/[0.035] p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary/70">Selected model</span>
            <Badge variant={model.resolvedCost.source === "models.dev" ? "secondary" : "outline"} className="text-[10px]">
              {model.resolvedCost.source === "models.dev" ? "Models.dev" : "Gateway fallback"}
            </Badge>
          </div>
          <h3 className="mt-1.5 truncate font-mono text-base font-semibold">{model.model}</h3>
          {(model.provider || model.billing_mode) && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {model.provider && <Badge variant="outline" className="text-[9px]">{model.provider}</Badge>}
              {model.billing_mode && <Badge variant="secondary" className="text-[9px]">{model.billing_mode}</Badge>}
            </div>
          )}
          {(displayName || providerName) && (
            <p className="mt-1 text-xs text-muted-foreground/65">
              {displayName}{displayName && providerName ? " · " : ""}{providerName}
            </p>
          )}
        </div>
        <div className="sm:text-right">
          <div className="font-mono text-xl font-semibold text-pink-700 dark:text-pink-400">{fmtCost(model.resolvedCost.amount, model.resolvedCost.known)}</div>
          <div className="mt-1 text-[10px] text-muted-foreground/55">API-equivalent value · {currency}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <RateCell label="Input rate" value={fmtRate(rates.input)} detail="USD per million" />
        <RateCell label="Cached rate" value={fmtRate(rates.cache)} detail={cacheDetail || "not listed"} />
        <RateCell label="Output rate" value={fmtRate(rates.output)} detail="USD per million" />
        <RateCell label="Gateway spend" value={fmtCost(model.cost, true)} detail="recorded billing value" />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <DetailMetric label="Token volume" value={fmtTokens(model.volume)} detail={`${fmtExactTokens(model.volume)} exact`} />
        <DetailMetric label="Cache hit" value={fmtPercent(model.cacheHit)} tone="text-cyan-700 dark:text-cyan-400" />
        <DetailMetric label="Reasoning" value={fmtTokens(model.reasoning_tokens)} detail="included in output" tone="text-violet-700 dark:text-violet-400" />
        <DetailMetric label="Sessions" value={fmtExactTokens(model.sessions)} tone="text-primary" />
      </div>

      <div className="mt-4 space-y-2">
        <SectionHeading
          icon={<TrendingUp className="size-3.5" />}
          title="Recent runs"
          description="The latest per-session records used in this model/provider route's breakdown."
        />
        <ModelRecentHistory model={model} history={history} metadata={metadata} fmtCost={fmtCost} />
      </div>
    </motion.div>
  )
}

function ModelBreakdownTab({ models, history, metadata, fmtCost, currency }: { models: EnrichedModel[]; history: HistoryEntry[]; metadata: CostMetadata; fmtCost: (value: number, known?: boolean) => string; currency: Currency }) {
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null)
  const activeModel = models.find((model) => usageRouteKey(model) === selectedRoute) ?? models[0]

  if (models.length === 0) {
    return <EmptyState icon={<Layers className="size-7" />} title="No model data yet" detail="The model table will populate when the gateway records a tokenised run." />
  }

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-4">
      <motion.div variants={itemVariants}>
        <SectionHeading
          icon={<Layers className="size-4" />}
          eyebrow="Model breakdown"
          title="Every model route on one comparable basis"
          description="API value uses the public models.dev rate estimate. Gateway spend remains a separate billing record. Each row is grouped by the model and provider recorded for its calls. Click a row for rates and recent runs."
          action={<Badge variant="outline" className="text-[10px]">{models.length} route{models.length === 1 ? "" : "s"}</Badge>}
        />
      </motion.div>

      <motion.div variants={itemVariants} className="overflow-x-auto rounded-xl border border-border/30 bg-card/25">
        <table className="w-full min-w-[900px] text-left text-xs">
          <thead className="border-b border-border/25 bg-muted/20 text-[10px] uppercase tracking-wider text-muted-foreground/55">
            <tr>
              <th className="px-3 py-3 font-medium sm:px-4">Model</th>
              <th className="px-3 py-3 text-right font-medium">API value</th>
              <th className="px-3 py-3 text-right font-medium">Gateway</th>
              <th className="px-3 py-3 text-right font-medium">Token volume</th>
              <th className="px-3 py-3 text-right font-medium">Cache hit</th>
              <th className="px-3 py-3 text-right font-medium">TTFT</th>
              <th className="px-3 py-3 text-right font-medium">TPS</th>
              <th className="w-8 px-2 py-3" />
            </tr>
          </thead>
          <tbody>
            {models.map((model, index) => {
              const selected = activeModel != null && usageRouteKey(activeModel) === usageRouteKey(model)
              return (
                <tr
                  key={usageRouteKey(model)}
                  tabIndex={0}
                  role="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedRoute(usageRouteKey(model))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      setSelectedRoute(usageRouteKey(model))
                    }
                  }}
                  className={cn(
                    "cursor-pointer border-b border-border/15 outline-none transition-colors last:border-b-0 hover:bg-card/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    selected && "bg-primary/[0.07]",
                  )}
                >
                  <td className="px-3 py-3 sm:px-4">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: modelColor(index) }} />
                      <span className="truncate font-mono font-medium">{shortModelId(model.model)}</span>
                    </div>
                    {(model.provider || model.billing_mode) && (
                      <div className="mt-0.5 truncate pl-4 text-[10px] text-muted-foreground/55">
                        {[model.provider, model.billing_mode].filter(Boolean).join(" · ")}
                      </div>
                    )}
                    {model.resolvedCost.metadata?.displayName && model.resolvedCost.metadata.displayName !== shortModelId(model.model) && (
                      <div className="mt-0.5 truncate pl-4 text-[10px] text-muted-foreground/50">{model.resolvedCost.metadata.displayName}</div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-pink-700 dark:text-pink-400">{fmtCost(model.resolvedCost.amount, model.resolvedCost.known)}</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-700/80 dark:text-emerald-400/80">{fmtCost(model.cost, true)}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums">{fmtTokens(model.volume)}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-cyan-700 dark:text-cyan-400">{fmtPercent(model.cacheHit)}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">{fmtMs(model.avg_ttft_ms)}</td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{fmtTps(model.avg_tps)}</td>
                  <td className="px-2 py-3 text-right text-muted-foreground/45"><ChevronRight className={cn("size-3.5 transition-transform", selected && "rotate-90 text-primary")} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </motion.div>

      <AnimatePresence mode="wait" initial={false}>
        {activeModel && (
          <ModelDetail
            model={activeModel}
            history={history}
            metadata={metadata}
            fmtCost={fmtCost}
            currency={currency}
          />
        )}
      </AnimatePresence>
    </motion.div>
  )
}

// ── Performance tab ──────────────────────────────────────────────────────────

function LatestRequestCard() {
  const [timing, setTiming] = useState<TtftTiming | null>(getLastTtftTiming)

  useEffect(() => {
    const interval = window.setInterval(() => {
      setTiming(getLastTtftTiming())
    }, 1_000)
    return () => window.clearInterval(interval)
  }, [])

  if (!timing) return null
  const ttft = timing.ttft_first_reasoning_ms >= 0 ? timing.ttft_first_reasoning_ms : timing.ttft_first_response_ms

  return (
    <div className="rounded-xl border border-primary/20 bg-primary/[0.035] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Activity className="size-3.5 text-primary" />
            Latest browser request
          </div>
          <p className="mt-1 text-[10px] leading-4 text-muted-foreground/60">Live timing from the last send, before it becomes part of the persisted performance history.</p>
        </div>
        <Badge variant="outline" className="text-[10px]">live client timing</Badge>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <DetailMetric label="TTFT" value={fmtMs(ttft)} tone="text-primary" />
        <DetailMetric label="Total" value={fmtMs(timing.total_duration_ms)} tone="text-emerald-700 dark:text-emerald-400" />
        <DetailMetric label="Headers" value={fmtMs(timing.ttft_headers_ms)} tone="text-amber-700 dark:text-amber-400" />
        <DetailMetric label="First event" value={fmtMs(timing.ttft_first_event_ms)} tone="text-cyan-700 dark:text-cyan-400" />
      </div>
    </div>
  )
}

function PerformanceMetricChart({ perf, metric }: { perf: PerfRecord[]; metric: "ttft" | "tps" }) {
  const valid = perf.filter((record) => metric === "ttft" ? validPerfValue(record.ttft_ms) : validTpsRecord(record)).slice(-80)
  const models = Array.from(new Set(valid.map((record) => record.model)))
  const data = valid.map((record, index) => ({
    index: index + 1,
    label: timestampLabel(record.ts),
    ...Object.fromEntries(models.map((model) => [model, null])),
    [record.model]: metric === "ttft" ? record.ttft_ms : record.tps,
  }))
  const values = valid.map((record) => metric === "ttft" ? record.ttft_ms : record.tps)
  const averageValue = average(values)
  const stroke = metric === "ttft" ? chartColors().ttft : chartColors().tps

  if (valid.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/30 bg-card/20 p-4">
        <div className="flex items-center gap-2 text-xs font-medium">
          {metric === "ttft" ? <Clock className="size-3.5 text-primary" /> : <Zap className="size-3.5 text-emerald-700 dark:text-emerald-400" />}
          {metric === "ttft" ? "Time to first token" : "Generation speed"}
        </div>
        <div className="flex min-h-[190px] flex-col items-center justify-center text-center text-xs text-muted-foreground/50">
          {metric === "ttft" ? <Clock className="mb-2 size-6 opacity-35" /> : <Zap className="mb-2 size-6 opacity-35" />}
          No {metric === "ttft" ? "TTFT" : "TPS"} samples yet.
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-border/30 bg-card/25 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium">
            {metric === "ttft" ? <Clock className="size-3.5 text-primary" /> : <Zap className="size-3.5 text-emerald-700 dark:text-emerald-400" />}
            {metric === "ttft" ? "Time to first token" : "Generation speed"}
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground/55">{metric === "ttft" ? "Earliest reasoning or response token, latest samples" : "Per-model samples, measured over generation time"}</div>
        </div>
        <Badge variant="outline" className="font-mono text-[10px]">avg {metric === "ttft" ? fmtMs(averageValue) : fmtTps(averageValue)}</Badge>
      </div>
      <div className="mt-3 min-h-[205px]">
        <ResponsiveContainer width="100%" height={205}>
          <LineChart data={data} margin={{ top: 10, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
            <XAxis dataKey="index" tick={false} axisLine={false} tickLine={false} />
            <YAxis
              tick={{ fontSize: 9, fill: chartColors().tick }}
              axisLine={false}
              tickLine={false}
              width={52}
              tickFormatter={metric === "ttft" ? (value) => `${Math.round(value)}ms` : (value) => `${Number(value).toFixed(0)}`}
            />
            <Tooltip
              {...CHART_TOOLTIP_PROPS}
              cursor={false}
              content={<ChartTooltip multi formatter={(value) => metric === "ttft" ? `${Math.round(value)}ms` : `${value.toFixed(1)} t/s`} />}
            />
            <ReferenceLine
              y={averageValue}
              stroke={stroke}
              strokeOpacity={0.55}
              strokeDasharray="4 4"
              label={{ value: `avg ${metric === "ttft" ? fmtMs(averageValue) : fmtTps(averageValue)}`, fill: stroke, fontSize: 9, position: "insideTopRight" }}
            />
            {models.map((model, index) => (
              <Line key={model} type="monotone" dataKey={model} name={shortModelId(model)} stroke={modelColor(index)} strokeWidth={1.7} dot={false} connectNulls />
            ))}
            {models.length > 1 && <Legend wrapperStyle={{ fontSize: 10, color: chartColors().tick, paddingTop: 8 }} iconType="circle" iconSize={6} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function RecentPerformance({ perf }: { perf: PerfRecord[] }) {
  const entries = [...perf].reverse().slice(0, 8)
  if (entries.length === 0) return null
  return (
    <div className="rounded-xl border border-border/30 bg-card/25 p-4">
      <SectionHeading
        icon={<TrendingUp className="size-4" />}
        eyebrow="Samples"
        title="Recent performance records"
        description="TPS includes reasoning tokens where available and excludes tool-execution gaps."
        action={<Badge variant="outline" className="text-[10px]">{perf.length} tracked</Badge>}
      />
      <div className="mt-4 overflow-x-auto rounded-lg border border-border/20">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="border-b border-border/25 bg-muted/20 text-[10px] uppercase tracking-wider text-muted-foreground/55">
            <tr>
              <th className="px-3 py-2 font-medium">Run</th>
              <th className="px-3 py-2 font-medium">Model</th>
              <th className="px-3 py-2 text-right font-medium">TTFT</th>
              <th className="px-3 py-2 text-right font-medium">TPS</th>
              <th className="px-3 py-2 text-right font-medium">Output</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((record, index) => (
              <tr key={`${record.ts}-${record.session_id}-${index}`} className="border-b border-border/15 last:border-b-0">
                <td className="px-3 py-2 text-muted-foreground/70">{timestampLabel(record.ts)}</td>
                <td className="max-w-[220px] truncate px-3 py-2 font-mono text-foreground/80">{shortModelId(record.model)}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums text-primary">{fmtMs(record.ttft_ms)}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{fmtTps(record.tps)}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground/70">{fmtTokens(record.output_tokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PerformanceTab({ perf }: { perf: PerfRecord[] }) {
  const validTtft = perf.filter((record) => validPerfValue(record.ttft_ms)).map((record) => record.ttft_ms)
  const validTps = perf.filter(validTpsRecord).map((record) => record.tps)

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-5">
      <motion.div variants={itemVariants}>
        <SectionHeading
          icon={<Gauge className="size-4" />}
          eyebrow="Performance"
          title="Response speed, without hiding the context"
          description="TTFT is the delay until the first reasoning or response token. TPS is generation speed, not the wall-clock duration of a tool-heavy turn."
          action={<Badge variant="outline" className="text-[10px]">{perf.length} records</Badge>}
        />
      </motion.div>

      <motion.div variants={itemVariants} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard icon={<Timer className="size-4" />} label="Average TTFT" value={fmtMs(average(validTtft))} detail="Across valid persisted samples" tone="primary" />
        <KpiCard icon={<Clock className="size-4" />} label="P50 TTFT" value={fmtMs(percentile(validTtft, 0.5))} detail="Median first-token latency" tone="amber" />
        <KpiCard icon={<Zap className="size-4" />} label="Average TPS" value={fmtTps(average(validTps))} detail="Across valid generation samples" tone="emerald" />
        <KpiCard icon={<BarChart3 className="size-4" />} label="Valid samples" value={fmtExactTokens(Math.max(validTtft.length, validTps.length))} detail={`${validTtft.length} TTFT · ${validTps.length} TPS`} tone="violet" />
      </motion.div>

      <motion.div variants={itemVariants}><LatestRequestCard /></motion.div>

      <motion.div variants={itemVariants} className="grid gap-4 xl:grid-cols-2">
        <PerformanceMetricChart perf={perf} metric="ttft" />
        <PerformanceMetricChart perf={perf} metric="tps" />
      </motion.div>

      <motion.div variants={itemVariants}><RecentPerformance perf={perf} /></motion.div>
    </motion.div>
  )
}

// ── History tab ───────────────────────────────────────────────────────────────

function HistoryTable({ data, fmtCost }: { data: DailyView[]; fmtCost: (value: number, known?: boolean) => string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border/30 bg-card/25">
      <table className="w-full min-w-[720px] text-left text-xs">
        <thead className="border-b border-border/25 bg-muted/20 text-[10px] uppercase tracking-wider text-muted-foreground/55">
          <tr>
            <th className="px-3 py-3 font-medium sm:px-4">Day</th>
            <th className="px-3 py-3 text-right font-medium">Sessions</th>
            <th className="px-3 py-3 text-right font-medium">Token volume</th>
            <th className="px-3 py-3 text-right font-medium">Cache hit</th>
            <th className="px-3 py-3 text-right font-medium">API value</th>
            <th className="px-3 py-3 text-right font-medium">Gateway</th>
          </tr>
        </thead>
        <tbody>
          {[...data].reverse().map((entry) => (
            <tr key={entry.date} className="border-b border-border/15 last:border-b-0">
              <td className="px-3 py-3 font-medium sm:px-4">{entry.label}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground/75">{fmtExactTokens(entry.sessions)}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums">{fmtTokens(entry.volume)}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-cyan-700 dark:text-cyan-400">{fmtPercent(entry.cacheHit)}</td>
              <td className="px-3 py-3 text-right font-mono font-semibold text-pink-700 dark:text-pink-400">{fmtCost(entry.value, entry.valueKnown)}</td>
              <td className="px-3 py-3 text-right font-mono text-emerald-700/80 dark:text-emerald-400/80">{fmtCost(entry.cost, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function HistoryTab({ daily, history, metadata, models, fmtCost }: { daily: DailyUsage[]; history: HistoryEntry[]; metadata: CostMetadata; models: EnrichedModel[]; fmtCost: (value: number, known?: boolean) => string }) {
  const [modelFilter, setModelFilter] = useState("")
  const selectedRoute = models.find((model) => usageRouteKey(model) === modelFilter)
  const modelFilterLabel = selectedRoute ? usageRouteLabel(selectedRoute) : modelFilter
  const data = useMemo(
    () => modelFilter ? dailyViewsFromHistory(history, modelFilter, metadata) : toDailyViews(daily, history, metadata),
    [daily, history, metadata, modelFilter],
  )

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-5">
      <motion.div variants={itemVariants}>
        <SectionHeading
          icon={<TrendingUp className="size-4" />}
          eyebrow="History"
          title={modelFilter ? `${modelFilterLabel} history` : "Daily usage history"}
          description={modelFilter ? "This view uses the recent per-session history for the selected model/provider route." : "The gateway keeps the last 30 daily aggregates here, with exact values below the chart."}
          action={(
            <select
              value={modelFilter}
              onChange={(event) => setModelFilter(event.target.value)}
              className="max-w-[190px] rounded-lg border border-border/25 bg-card/60 px-2.5 py-1.5 text-[10px] font-mono text-foreground outline-none focus:border-primary/50"
              style={{ colorScheme: "dark" }}
              aria-label="Filter history by model/provider route"
            >
              <option value="">All models</option>
              {models.map((model) => <option key={usageRouteKey(model)} value={usageRouteKey(model)}>{usageRouteLabel(model)}</option>)}
            </select>
          )}
        />
      </motion.div>

      {data.length === 0 ? (
        <motion.div variants={itemVariants}>
          <EmptyState
            icon={<TrendingUp className="size-7" />}
            title={modelFilter ? "No history for this route" : "No historical data yet"}
            detail={modelFilter ? "This route has no recent per-session records available for a daily breakdown." : "Daily history will appear after the gateway records a run."}
          />
        </motion.div>
      ) : (
        <>
          <motion.div variants={itemVariants}><ActivityChart data={data} fmtCost={fmtCost} /></motion.div>
          <motion.div variants={itemVariants}><HistoryTable data={data} fmtCost={fmtCost} /></motion.div>
        </>
      )}
    </motion.div>
  )
}

// ── Animation variants ───────────────────────────────────────────────────────

const containerVariants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.035 } },
}

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: "easeOut" } },
}

// ── Main component ────────────────────────────────────────────────────────────

interface UsagePanelProps {
  onClose: () => void
  defaultTab?: string
  /** Render inline inside Settings instead of as a standalone overlay. */
  embedded?: boolean
}

export default function UsagePanel({ onClose, defaultTab = "overview", embedded = false }: UsagePanelProps) {
  useModelMetaInit()
  const metadata = useModelMeta()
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
      // The analytics page remains useful on gateways without account limits.
      setAccounts([])
    }

    setLoading(false)
    setAccountsLoading(false)
  }, [])

  useEffect(() => {
    void loadUsage()
  }, [loadUsage])

  const totals = usage?.totals
  const rawModels = usage?.by_model ?? []
  const daily = usage?.daily ?? []
  const history = usage?.history ?? []
  const perf = usage?.perf ?? []

  const enrichedModels = useMemo<EnrichedModel[]>(
    () => rawModels.map((model) => ({
      ...model,
      volume: modelTokenVolume(model),
      cacheHit: cacheHitRate(model.input_tokens, model.cache_read_tokens),
      resolvedCost: resolveModelCost(model, metadata),
    })),
    [rawModels, metadata],
  )

  const apiEquivalentValue = useMemo(
    () => enrichedModels.reduce((sum, model) => sum + model.resolvedCost.amount, 0),
    [enrichedModels],
  )
  const gatewaySpend = Math.max(0, totals?.cost || 0)
  const pricedModels = enrichedModels.filter((model) => model.resolvedCost.source === "models.dev").length
  const hasKnownValue = pricedModels > 0

  const [currency, setCurrency] = useState<Currency>(() => {
    try {
      const saved = localStorage.getItem("usageCurrency")
      return saved === "GBP" || saved === "USD" ? saved : "USD"
    } catch {
      return "USD"
    }
  })
  const [gbpRate, setGbpRate] = useState(() => loadCachedGbpRate() ?? GBP_RATE_FALLBACK)

  useEffect(() => {
    if (currency !== "GBP") return
    let cancelled = false
    fetch("https://api.frankfurter.dev/v1/latest?base=USD&symbols=GBP")
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
      .then((data) => {
        const rate = Number(data?.rates?.GBP)
        if (cancelled || !Number.isFinite(rate) || rate <= 0) return
        setGbpRate(rate)
        try {
          localStorage.setItem(GBP_RATE_KEY, JSON.stringify({ rate, ts: Date.now() }))
        } catch {
          // Keep the refreshed rate in memory if storage is unavailable.
        }
      })
      .catch(() => {
        // Keep the cached or fallback rate.
      })
    return () => {
      cancelled = true
    }
  }, [currency])

  const fmtCost = useMemo(
    () => makeFmtCost(currency, currency === "GBP" ? gbpRate : 1),
    [currency, gbpRate],
  )

  const toggleCurrency = useCallback(() => {
    setCurrency((current) => {
      const next = current === "USD" ? "GBP" : "USD"
      try {
        localStorage.setItem("usageCurrency", next)
      } catch {
        // Ignore unavailable storage.
      }
      return next
    })
  }, [])

  const CostIcon = currency === "GBP" ? PoundSterling : DollarSign
  const initialTab = ["overview", "models", "perf", "history"].includes(defaultTab) ? defaultTab : "overview"
  const [activeTab, setActiveTab] = useState(initialTab)

  const panel = (
    <motion.div
      className={cn(
        "relative w-full text-card-foreground",
        !embedded && "glass-heavy glass-edge mx-3 my-4 max-w-6xl sm:mx-6",
      )}
      initial={embedded ? false : { opacity: 0, y: 24, scale: 0.97 }}
      animate={embedded ? undefined : { opacity: 1, y: 0, scale: 1 }}
      exit={embedded ? undefined : { opacity: 0, y: 24, scale: 0.97 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      onClick={(event) => event.stopPropagation()}
      style={{ borderRadius: "var(--radius)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/30 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <BarChart3 className="size-5 shrink-0 text-primary" />
            <h2 className="text-base font-semibold tracking-tight">Usage</h2>
            {totals && <Badge variant="secondary" className="text-[10px]">{totals.sessions} sessions</Badge>}
            {loading && <RefreshCw className="size-3.5 animate-spin text-muted-foreground/55" />}
          </div>
          <p className="mt-1 pl-7 text-xs text-muted-foreground/65">API-equivalent value, token volume, and response performance</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            onClick={toggleCurrency}
            className="gap-1 px-2 text-[11px]"
            title={`Toggle display currency. Raw models.dev rates remain in USD per million tokens. 1 USD = £${gbpRate.toFixed(4)}`}
          >
            <CostIcon className="size-3.5" />
            {currency}
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => void loadUsage()} disabled={loading} title="Refresh usage">
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
          {!embedded && (
            <Button variant="ghost" size="icon-sm" onClick={onClose} title="Close usage">
              <X className="size-4" />
            </Button>
          )}
        </div>
      </div>

      <motion.div className="px-4 py-4 sm:px-5 sm:py-5" variants={containerVariants} initial="hidden" animate="visible">
        {loading && !usage && (
          <div className="flex items-center justify-center rounded-xl border border-border/20 bg-card/20 py-16 text-sm text-muted-foreground">
            <RefreshCw className="mr-2 size-4 animate-spin" />
            Loading usage data...
          </div>
        )}

        {usage && (
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="mb-5 grid h-auto w-full grid-cols-2 gap-1 rounded-xl border border-border/25 bg-card/35 p-1 sm:grid-cols-4">
              <TabsTrigger value="overview" className="gap-1.5 py-2 text-xs">
                <BarChart3 className="size-3.5" /> Overview
              </TabsTrigger>
              <TabsTrigger value="models" className="gap-1.5 py-2 text-xs">
                <Layers className="size-3.5" /> By model
              </TabsTrigger>
              <TabsTrigger value="perf" className="gap-1.5 py-2 text-xs">
                <Gauge className="size-3.5" /> Performance
              </TabsTrigger>
              <TabsTrigger value="history" className="gap-1.5 py-2 text-xs">
                <TrendingUp className="size-3.5" /> History
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="mt-0">
              <OverviewTab
                totals={usage.totals}
                models={enrichedModels}
                daily={daily}
                history={history}
                perf={perf}
                metadata={metadata}
                totalValue={apiEquivalentValue}
                gatewaySpend={gatewaySpend}
                fmtCost={fmtCost}
                hasKnownValue={hasKnownValue}
                pricedModels={pricedModels}
                accounts={accounts}
                accountsLoading={accountsLoading}
              />
            </TabsContent>
            <TabsContent value="models" className="mt-0">
              <ModelBreakdownTab models={enrichedModels} history={history} metadata={metadata} fmtCost={fmtCost} currency={currency} />
            </TabsContent>
            <TabsContent value="perf" className="mt-0">
              <PerformanceTab perf={perf} />
            </TabsContent>
            <TabsContent value="history" className="mt-0">
              <HistoryTab daily={daily} history={history} metadata={metadata} models={enrichedModels} fmtCost={fmtCost} />
            </TabsContent>
          </Tabs>
        )}

        {usage && (
          <div className="mt-5 flex items-start justify-center gap-1.5 text-center text-[10px] leading-4 text-muted-foreground/55">
            <Info className="mt-0.5 size-3 shrink-0 opacity-60" />
            <span>API value is a models.dev list-rate estimate, not an invoice. Gateway spend is shown separately.</span>
          </div>
        )}
      </motion.div>
    </motion.div>
  )

  if (embedded) return panel

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 pt-12 sm:pt-16"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {panel}
    </motion.div>
  )
}
