import { motion } from "framer-motion"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BadgeDollarSign,
  Banknote,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  DollarSign,
  Eye,
  Gauge,
  RefreshCw,
  Timer,
  TrendingDown,
  TrendingUp,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import {
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
} from "recharts"

// ── Types ──────────────────────────────────────────────────────────────

interface WatchdogAlert {
  symbol: string
  condition: string
  value: number
  description?: string
}

interface BuyOrder {
  symbol: string
  ticker?: string
  quantity: number
  triggers_at?: number
  filled?: boolean
  notes?: string
}

interface SellOrder {
  symbol: string
  ticker?: string
  quantity: number
  triggers_at?: number
  condition?: string
  filled?: boolean
  note?: string
}

interface WatchdogConfig {
  alerts?: WatchdogAlert[]
  buy_orders?: BuyOrder[]
  sell_orders?: SellOrder[]
  wake_at?: string
}

interface FiredState {
  fired?: Record<string, boolean>
  prev_prices?: Record<string, number>
}

interface WatchdogResponse {
  config: WatchdogConfig
  fired: FiredState
}

interface HistoryPoint {
  time: string
  close: number
}

interface HistoryResponse {
  symbols: string[]
  history: Record<string, HistoryPoint[]>
}

interface T212Position {
  instrument: {
    ticker: string
    name: string
    currency: string
  }
  quantity: number
  currentPrice: number
  averagePricePaid: number
  walletImpact: {
    totalCost: number
    currentValue: number
    unrealizedProfitLoss: number
    fxImpact: number
  }
  createdAt?: string
}

interface PortfolioResponse {
  positions: T212Position[] | { error?: string }
  summary?: string
}

interface WatchdogPageProps {
  onClose: () => void
}

// ── Constants ──────────────────────────────────────────────────────────

const COLORS = [
  "#3b82f6", "#22c55e", "#ef4444", "#f59e0b",
  "#8b5cf6", "#ec4899", "#06b6d4", "#84cc16",
]

// ── Helpers ────────────────────────────────────────────────────────────

function fmtPrice(v: number | undefined | null): string {
  if (v == null) return "—"
  if (v > 1000) return `$${v.toFixed(1)}`
  if (v > 100) return `$${v.toFixed(2)}`
  if (v > 10) return `$${v.toFixed(2)}`
  if (v > 1) return `$${v.toFixed(4)}`
  return `$${v.toFixed(6)}`
}

function fmtPct(v: number): string {
  const sign = v >= 0 ? "+" : ""
  return `${sign}${v.toFixed(2)}%`
}

function condLabel(c: string): string {
  switch (c) {
    case "above": return "> above"
    case "below": return "< below"
    case "change_pct": return "% change"
    default: return c
  }
}

function severityDot(description: string): string {
  const d = description?.toLowerCase() ?? ""
  if (d.includes("panic") || d.includes("stop-loss") || d.includes("thesis invalid")) return "bg-red-500"
  if (d.includes("elevated") || d.includes("warning") || d.includes("weakening")) return "bg-amber-500"
  if (d.includes("stabilization") || d.includes("profit-taking")) return "bg-green-500"
  return "bg-blue-500"
}

function wakeCountdown(wakeAt?: string): string {
  if (!wakeAt) return "—"
  const target = new Date(wakeAt).getTime()
  const now = Date.now()
  const diff = target - now
  if (diff <= 0) return "Due now"
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return `in ${mins}m`
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  return `in ${hours}h ${rem}m`
}

function parseStatusSummary(summary?: string): {
  totalValue: number
  freeCash: number
  invested: number
  unrealizedPnl: number
  realizedPnl: number
} {
  const r = { totalValue: 0, freeCash: 0, invested: 0, unrealizedPnl: 0, realizedPnl: 0 }
  if (!summary) return r
  for (const line of summary.split("\n")) {
    const t = line.match(/Total Value:\s+[£$]([\d,.]+)/)
    if (t) r.totalValue = parseFloat(t[1].replace(/,/g, ""))
    const f = line.match(/Free Cash:\s+[£$]([\d,.]+)/)
    if (f) r.freeCash = parseFloat(f[1].replace(/,/g, ""))
    const i = line.match(/Invested:\s+[£$]([\d,.]+)/)
    if (i) r.invested = parseFloat(i[1].replace(/,/g, ""))
    const u = line.match(/Unrealized P&L:\s+[£$]([\d,.+-]+)/)
    if (u) r.unrealizedPnl = parseFloat(u[1].replace(/,/g, ""))
    const rl = line.match(/Realized P&L:\s+[£$]([\d,.+-]+)/)
    if (rl) r.realizedPnl = parseFloat(rl[1].replace(/,/g, ""))
  }
  return r
}

// ── Custom Pie Chart ───────────────────────────────────────────────────

function TreemapChart({ positions }: { positions: T212Position[] }) {
  if (!positions.length) return null

  const total = positions.reduce((s, p) => s + p.walletImpact.currentValue, 0)

  // Sort by value descending
  const sorted = [...positions].sort((a, b) => b.walletImpact.currentValue - a.walletImpact.currentValue)

  // Build blocks: each gets a flex-grow proportional to its value
  // We'll use two rows: top row takes ~60% of space, bottom row takes ~40%
  // to approximate a squarified treemap layout
  const splitIdx = Math.min(3, sorted.length)
  const topRow = sorted.slice(0, splitIdx)
  const bottomRow = sorted.slice(splitIdx)

  return (
    <div className="w-full space-y-1.5">
      <div className="flex gap-1.5" style={{ height: 200 }}>
        {topRow.map((p) => {
          const pct = (p.walletImpact.currentValue / total) * 100
          const pnlPct = p.averagePricePaid > 0 ? ((p.currentPrice - p.averagePricePaid) / p.averagePricePaid) * 100 : 0
          const isUp = pnlPct >= 0
          const opacity = Math.min(Math.abs(pnlPct) / 10 + 0.08, 0.35)
          const bg = isUp ? `rgba(34,197,94,${opacity})` : `rgba(239,68,68,${opacity})`
          const ticker = p.instrument.ticker.replace("_US_EQ", "")

          return (
            <div
              key={p.instrument.ticker}
              className="rounded-xl flex flex-col items-center justify-center gap-1 overflow-hidden"
              style={{ flex: pct, background: bg, minWidth: 60 }}
            >
              <img
                src={`https://trading212equities.s3.eu-central-1.amazonaws.com/${p.instrument.ticker}.png`}
                alt=""
                className="rounded-full"
                style={{ width: 28, height: 28, objectFit: "cover", border: "0.5px solid rgba(255,255,255,0.15)" }}
                onError={(e) => { (e.target as HTMLImageElement).style.display = "none" }}
              />
              <span className="font-mono font-semibold text-white text-sm">{ticker}</span>
              <span className={`font-mono text-xs font-medium ${isUp ? "text-green-400" : "text-red-400"}`}>
                {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
              </span>
            </div>
          )
        })}
      </div>
      {bottomRow.length > 0 && (
        <div className="flex gap-1.5" style={{ height: 140 }}>
          {bottomRow.map((p) => {
            const pct = (p.walletImpact.currentValue / total) * 100
            const pnlPct = p.averagePricePaid > 0 ? ((p.currentPrice - p.averagePricePaid) / p.averagePricePaid) * 100 : 0
            const isUp = pnlPct >= 0
            const opacity = Math.min(Math.abs(pnlPct) / 10 + 0.08, 0.35)
            const bg = isUp ? `rgba(34,197,94,${opacity})` : `rgba(239,68,68,${opacity})`
            const ticker = p.instrument.ticker.replace("_US_EQ", "")

            return (
              <div
                key={p.instrument.ticker}
                className="rounded-xl flex flex-col items-center justify-center gap-0.5 overflow-hidden"
                style={{ flex: pct, background: bg, minWidth: 50 }}
              >
                <img
                  src={`https://trading212equities.s3.eu-central-1.amazonaws.com/${p.instrument.ticker}.png`}
                  alt=""
                  className="rounded-full"
                  style={{ width: 22, height: 22, objectFit: "cover", border: "0.5px solid rgba(255,255,255,0.15)" }}
                  onError={(e) => { (e.target as HTMLImageElement).style.display = "none" }}
                />
                <span className="font-mono font-semibold text-white text-xs">{ticker}</span>
                <span className={`font-mono text-[10px] font-medium ${isUp ? "text-green-400" : "text-red-400"}`}>
                  {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Position Card ──────────────────────────────────────────────────────

function PositionCard({ pos }: { pos: T212Position }) {
  const ticker = pos.instrument.ticker.replace("_US_EQ", "")
  const name = pos.instrument.name
  const qty = pos.quantity
  const price = pos.currentPrice
  const avgCost = pos.averagePricePaid
  const value = pos.walletImpact.currentValue
  const pnl = pos.walletImpact.unrealizedProfitLoss
  const pnlPct = avgCost > 0 ? ((price - avgCost) / avgCost) * 100 : 0
  const isUp = pnlPct >= 0

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-border/30 bg-card/40 backdrop-blur-sm p-4 hover:border-border/60 transition-colors"
    >
      <div className="flex items-start justify-between mb-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-bold text-base">{ticker}</span>
            {qty === 1 ? (
              <span className="text-[10px] uppercase tracking-widest text-muted-foreground">1 share</span>
            ) : (
              <span className="text-[10px] uppercase tracking-widest text-muted-foreground">{qty} shares</span>
            )}
          </div>
          <div className="text-xs text-muted-foreground mt-0.5">{name}</div>
        </div>
        <motion.div
          animate={{ scale: [1, 1.08, 1] }}
          transition={{ duration: 2, repeat: Infinity }}
          className={`flex items-center gap-1 text-xs font-bold font-mono tabular-nums px-2 py-1 rounded-md ${
            isUp ? "text-green-500 bg-green-500/10" : "text-red-500 bg-red-500/10"
          }`}
        >
          {isUp ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
          {fmtPct(pnlPct)}
        </motion.div>
      </div>

      <div className="grid grid-cols-3 gap-3 mt-3">
        <div>
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-0.5">Price</div>
          <div className="font-mono text-sm font-semibold">{fmtPrice(price)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-0.5">Cost</div>
          <div className="font-mono text-sm">{fmtPrice(avgCost)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-0.5">Value</div>
          <div className="font-mono text-sm font-semibold">£{value.toFixed(2)}</div>
        </div>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <div className="flex-1 h-1.5 rounded-full bg-muted/30 overflow-hidden">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${Math.min(Math.abs(pnlPct) * 3, 100)}%` }}
            className={`h-full rounded-full ${isUp ? "bg-green-500/50" : "bg-red-500/50"}`}
          />
        </div>
        <span className={`text-xs font-mono font-bold tabular-nums ${isUp ? "text-green-500" : "text-red-500"}`}>
          {isUp ? "+" : ""}£{pnl.toFixed(2)}
        </span>
      </div>
    </motion.div>
  )
}

// ── Order Card ─────────────────────────────────────────────────────────

function OrderCard({ order, type }: { order: BuyOrder | SellOrder; type: "buy" | "sell" }) {
  const isSell = type === "sell"
  const so = order as SellOrder
  const cond = so.condition === "above" ? "Take-profit" : so.condition === "below" ? "Stop-loss" : ""

  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-border/20 last:border-0">
      <div className="flex items-center gap-3">
        <div className={`h-2 w-2 rounded-full ${isSell ? "bg-red-500" : "bg-green-500"}`} />
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-medium">{order.ticker ?? order.symbol}</span>
            <span className="text-xs text-muted-foreground">×{order.quantity}</span>
          </div>
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            {order.triggers_at && (
              <span className="font-mono">
                {isSell ? "sells at" : "buys at"} {fmtPrice(order.triggers_at)}
              </span>
            )}
            {isSell && cond && <span className="text-[10px] uppercase tracking-widest">{cond}</span>}
          </div>
        </div>
      </div>
      <Badge
        className="text-[10px]"
        variant={order.filled ? "default" : "secondary"}
      >
        {order.filled ? "Filled" : "Pending"}
      </Badge>
    </div>
  )
}

// ── Sparkline Card ─────────────────────────────────────────────────────

function ThresholdCard({
  symbol,
  currentPrice,
  condition,
  threshold,
  description,
  isFired,
  history,
}: {
  symbol: string
  currentPrice: number | undefined
  condition: string
  threshold: number
  description?: string
  isFired: boolean
  history: HistoryPoint[]
}) {
  const [expanded, setExpanded] = useState(false)

  const chartData = history.length > 0
    ? history.map((p, i) => ({ idx: i, time: p.time.slice(11, 16), price: p.close }))
    : []

  const firstPrice = chartData.length > 0 ? chartData[0].price : currentPrice ?? 0
  const lastPrice = chartData.length > 0 ? chartData[chartData.length - 1].price : currentPrice ?? 0
  const changePct = firstPrice > 0 ? ((lastPrice - firstPrice) / firstPrice) * 100 : 0
  const isUp = changePct >= 0

  const dotColor = severityDot(description ?? "")
  const chartColor = isFired ? "#ef4444" : isUp ? "#22c55e" : "#ef4444"

  return (
    <div className={`rounded-lg border transition-colors ${isFired ? "border-red-500/30 bg-red-500/5" : "border-border/30 hover:border-border/60"}`}>
      <div className="px-4 pt-3 pb-2">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2.5">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} />
            <span className="font-mono font-semibold text-base">{symbol}</span>
            {currentPrice != null && (
              <span className="font-mono text-lg font-bold tabular-nums">{fmtPrice(currentPrice)}</span>
            )}
            {chartData.length > 1 && (
              <span className={`flex items-center gap-0.5 text-xs font-medium ${isUp ? "text-green-500" : "text-red-500"}`}>
                {isUp ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                {fmtPct(changePct)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-xs font-mono">
              {condLabel(condition)} {fmtPrice(threshold)}
            </Badge>
            {isFired ? (
              <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 animate-pulse" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
            )}
          </div>
        </div>

        {chartData.length > 1 && (
          <div className="min-h-[60px]">
            <ResponsiveContainer width="100%" height={60}>
              <AreaChart data={chartData} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
                <defs>
                  <linearGradient id={`tgrad-${symbol}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chartColor} stopOpacity={0.2} />
                    <stop offset="100%" stopColor={chartColor} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="idx" hide />
                <YAxis hide domain={["dataMin - auto", "dataMax + auto"]} padding={{ top: 4, bottom: 4 }} />
                <Tooltip
                  contentStyle={{
                    background: "hsl(var(--popover))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: "var(--radius)",
                    fontSize: "12px",
                  }}
                  labelFormatter={() => ""}
                  formatter={(value: number) => [`$${value.toFixed(2)}`, ""]}
                />
                <Area type="linear" dataKey="price" stroke={chartColor} strokeWidth={1.5} fill={`url(#tgrad-${symbol})`} dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}

        {description && (
          <>
            <div className="flex justify-end mt-1">
              <Button variant="ghost" size="icon-sm" className="h-5 w-5" onClick={() => setExpanded((p) => !p)}>
                {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </Button>
            </div>
            {expanded && (
              <div className="text-xs text-muted-foreground pb-2">{description}</div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ── Main Component ─────────────────────────────────────────────────────

export default function WatchdogPage({ onClose }: WatchdogPageProps) {
  const [watchdogData, setWatchdogData] = useState<WatchdogResponse | null>(null)
  const [history, setHistory] = useState<HistoryResponse | null>(null)
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchAll = useCallback(async () => {
    setLoading(true)
    try {
      const [wdRes, histRes, portRes] = await Promise.all([
        fetch("/api/watchdog").then((r) => r.json()),
        fetch("/api/watchdog/history").then((r) => r.json().catch(() => null)),
        fetch("/api/watchdog/portfolio").then((r) => r.json().catch(() => null)),
      ])
      setWatchdogData(wdRes)
      setHistory(histRes)
      setPortfolio(portRes)
      setError(null)
    } catch (e) {
      setError("Failed to load watchdog data")
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchAll()
    const interval = setInterval(fetchAll, 15000)
    return () => clearInterval(interval)
  }, [fetchAll])

  const config = watchdogData?.config
  const fired = watchdogData?.fired
  const alerts = Array.isArray(config?.alerts) ? config.alerts : []
  const buyOrders = Array.isArray(config?.buy_orders) ? config.buy_orders : []
  const sellOrders = Array.isArray(config?.sell_orders) ? config.sell_orders : []
  const wakeAt = config?.wake_at
  const firedAlerts = fired?.fired ?? {}
  const firedCount = Object.keys(firedAlerts).filter((k) => firedAlerts[k]).length
  const firedKeys = new Set(Object.keys(firedAlerts).filter((k) => firedAlerts[k]))
  const prevPrices = fired?.prev_prices ?? {}
  const historyMap = history?.history ?? {}

  const positions: T212Position[] = Array.isArray(portfolio?.positions) ? portfolio.positions : []
  const summary = parseStatusSummary(portfolio?.summary)

  // Pie chart for position allocation
  const pieData = positions.map((p) => ({
    name: p.instrument.ticker.replace("_US_EQ", ""),
    value: p.walletImpact.currentValue,
  }))

  return (
    <div className="flex flex-col h-full w-full bg-background">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div className="sticky top-0 z-10 border-b border-border/30 bg-card/60 backdrop-blur-xl shrink-0">
        <div className="flex items-center justify-between px-5 py-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <motion.div animate={{ scale: [1, 1.1, 1] }} transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}>
              <Gauge className="h-5 w-5 text-primary" />
            </motion.div>
            <h1 className="text-lg font-semibold">Watchdog</h1>
            <Badge className="text-xs" variant={firedCount > 0 ? "destructive" : "secondary"}>
              {firedCount > 0 ? `${firedCount} alert${firedCount > 1 ? "s" : ""} firing` : "All clear"}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={fetchAll} disabled={loading} className="text-xs">
              <RefreshCw className={`h-3 w-3 mr-1 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="px-5 py-5 space-y-6">
        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600">{error}</div>
        )}

        {/* ── Account Summary ───────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card className="bg-card/40 backdrop-blur-sm border-border/30">
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground font-normal">
                <Banknote className="h-3.5 w-3.5" /> Total Value
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className="text-2xl font-bold font-mono tabular-nums">£{summary.totalValue.toFixed(2)}</div>
              <div className="text-[10px] text-muted-foreground mt-1">From £5,000 start</div>
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-sm border-border/30">
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground font-normal">
                <DollarSign className="h-3.5 w-3.5" /> Free Cash
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className="text-2xl font-bold font-mono tabular-nums">£{summary.freeCash.toFixed(2)}</div>
              <Progress value={(summary.freeCash / summary.totalValue) * 100} className="mt-1.5 h-1" />
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-sm border-border/30">
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground font-normal">
                <Activity className="h-3.5 w-3.5" /> Unrealised P&L
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className={`text-2xl font-bold font-mono tabular-nums ${summary.unrealizedPnl >= 0 ? "text-green-500" : "text-red-500"}`}>
                {summary.unrealizedPnl >= 0 ? "+" : ""}£{summary.unrealizedPnl.toFixed(2)}
              </div>
              <div className="text-[10px] text-muted-foreground mt-1">
                Realised: {summary.realizedPnl >= 0 ? "+" : ""}£{summary.realizedPnl.toFixed(2)}
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-sm border-border/30">
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="flex items-center gap-2 text-xs text-muted-foreground font-normal">
                <Timer className="h-3.5 w-3.5" /> Next Wake-up
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              {wakeAt ? (
                <>
                  <div className="text-2xl font-bold font-mono tabular-nums">{wakeCountdown(wakeAt)}</div>
                  <div className="text-[10px] text-muted-foreground mt-1 font-mono">
                    {new Date(wakeAt).toLocaleString()}
                  </div>
                </>
              ) : (
                <div className="text-sm text-muted-foreground italic">Not scheduled</div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* ── Positions + Allocation ────────────────────────────────── */}
        {positions.length > 0 && (
          <>
            <div>
              <div className="flex items-center gap-2 mb-3 text-sm font-medium">
                <BadgeDollarSign className="h-4 w-4 text-muted-foreground" />
                <span>Portfolio Allocation</span>
              </div>
              <Card className="bg-card/40 backdrop-blur-sm border-border/30">
                <CardContent className="p-4">
                  <TreemapChart positions={positions} />
                </CardContent>
              </Card>
            </div>
          </>
        )}

        {/* ── Buy + Sell Orders side by side on wide screens ──────── */}
        {(buyOrders.length > 0 || sellOrders.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {buyOrders.length > 0 && (
              <Card className="bg-card/40 backdrop-blur-sm border-border/30">
                <CardHeader className="pb-3 pt-4 px-4">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <Eye className="h-4 w-4 text-green-500" />
                    Buy Orders ({buyOrders.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {buyOrders.map((order, i) => (
                    <OrderCard key={`buy-${i}`} order={order} type="buy" />
                  ))}
                </CardContent>
              </Card>
            )}
            {sellOrders.length > 0 && (
              <Card className="bg-card/40 backdrop-blur-sm border-border/30">
                <CardHeader className="pb-3 pt-4 px-4">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium">
                    <Eye className="h-4 w-4 text-red-500" />
                    Sell Orders ({sellOrders.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {sellOrders.map((order, i) => (
                    <OrderCard key={`sell-${i}`} order={order} type="sell" />
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* ── Thresholds ────────────────────────────────────────────── */}
        <div>
          <div className="flex items-center gap-2 mb-3 text-sm text-muted-foreground">
            <BarChart3 className="h-4 w-4" />
            <span>Thresholds & Price Charts ({alerts.length})</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {alerts.length === 0 && (
              <div className="col-span-full rounded-lg border border-border/30 px-4 py-6 text-center text-sm text-muted-foreground italic">
                No thresholds configured
              </div>
            )}
            {alerts.map((alert) => {
              const key = `${alert.symbol}:${alert.condition}:${alert.value}`
              return (
                <ThresholdCard
                  key={key}
                  symbol={alert.symbol}
                  currentPrice={prevPrices[alert.symbol]}
                  condition={alert.condition}
                  threshold={alert.value}
                  description={alert.description}
                  isFired={firedKeys.has(key)}
                  history={historyMap[alert.symbol] ?? []}
                />
              )
            })}
          </div>
        </div>

        {/* ── Footer ────────────────────────────────────────────────── */}
        <div className="text-center text-[10px] text-muted-foreground pb-4">
          Data refreshes every 15s
        </div>
      </div>
    </div>
    </div>
  )
}
