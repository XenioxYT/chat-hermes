import { AnimatePresence, motion } from "framer-motion"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Gauge,
  RefreshCw,
  Timer,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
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
}

interface WatchdogConfig {
  alerts?: WatchdogAlert[]
  buy_orders?: BuyOrder[]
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
  open: number
  high: number
  low: number
  volume: number
}

interface HistoryResponse {
  symbols: string[]
  history: Record<string, HistoryPoint[]>
}

interface WatchdogPanelProps {
  onClose: () => void
}

// ── Helpers ────────────────────────────────────────────────────────────

function fmtPrice(v: number | undefined | null): string {
  if (v == null) return "\u2014"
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
  if (d.includes("panic") || d.includes("stop-loss") || d.includes("thesis invalid"))
    return "bg-red-500"
  if (d.includes("elevated") || d.includes("warning") || d.includes("weakening"))
    return "bg-amber-500"
  if (d.includes("stabilization") || d.includes("profit-taking")) return "bg-green-500"
  return "bg-blue-500"
}

function wakeCountdown(wakeAt?: string): string {
  if (!wakeAt) return "\u2014"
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

// Custom tooltip for sparklines
function SparklineTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null
  const time = payload[0]?.payload?.time ?? ""
  return (
    <div className="rounded-md border border-border/50 bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="text-muted-foreground">{time}</div>
      <div className="font-medium font-mono">${Number(payload[0].value).toFixed(2)}</div>
    </div>
  )
}

// ── Animations ─────────────────────────────────────────────────────────

const containerVariants = {
  hidden: {},
  visible: {
    transition: { staggerChildren: 0.05 },
  },
}

const itemVariants = {
  hidden: { opacity: 0, y: 16, scale: 0.98 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.35, ease: [0.25, 0.1, 0.25, 1] },
  },
}

const fadeIn = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.3 } },
}

// ── Ticker Tape ────────────────────────────────────────────────────────

function TickerTape({ prices }: { prices: Record<string, number> }) {
  const entries = Object.entries(prices).filter(([, v]) => v != null)
  if (entries.length === 0) return null

  // Triple the entries for seamless infinite scroll
  const tripled = [...entries, ...entries, ...entries]

  return (
    <motion.div
      variants={itemVariants}
      className="relative overflow-hidden rounded-lg border border-border/30 bg-gradient-to-r from-blue-500/5 via-primary/5 to-blue-500/5"
    >
      <div className="absolute left-0 top-0 bottom-0 w-8 z-10 bg-gradient-to-r from-background/80 to-transparent pointer-events-none" />
      <div className="absolute right-0 top-0 bottom-0 w-8 z-10 bg-gradient-to-l from-background/80 to-transparent pointer-events-none" />

      <div className="flex overflow-hidden py-2.5">
        <motion.div
          className="flex gap-6 whitespace-nowrap"
          animate={{ x: ["0%", "-33.33%"] }}
          transition={{
            duration: 30,
            ease: "linear",
            repeat: Infinity,
          }}
        >
          {tripled.map(([sym, price], i) => (
            <div key={`${sym}-${i}`} className="flex items-center gap-2 text-sm shrink-0">
              <span className="font-semibold text-foreground">{sym}</span>
              <span className="font-mono tabular-nums text-foreground/90">
                {fmtPrice(price)}
              </span>
            </div>
          ))}
        </motion.div>
      </div>
    </motion.div>
  )
}

// ── Sparkline Chart Card ───────────────────────────────────────────────

interface SparklineCardProps {
  symbol: string
  currentPrice: number | undefined
  condition: string
  threshold: number
  description?: string
  isFired: boolean
  history: HistoryPoint[]
}

function SparklineCard({
  symbol,
  currentPrice,
  condition,
  threshold,
  description,
  isFired,
  history,
}: SparklineCardProps) {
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
  const chartFill = isFired ? "#ef4444" : isUp ? "#22c55e" : "#ef4444"

  return (
    <motion.div
      variants={itemVariants}
      className={`rounded-lg border transition-colors duration-300 ${
        isFired
          ? "border-red-500/30 bg-red-500/5"
          : "border-border/30 hover:border-border/60"
      }`}
    >
      <div className="px-4 pt-3 pb-2">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2.5">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} />
            <span className="font-mono font-semibold text-base">{symbol}</span>
            {currentPrice != null && (
              <span className="font-mono text-lg font-bold tabular-nums">
                {fmtPrice(currentPrice)}
              </span>
            )}
            {chartData.length > 1 && (
              <span
                className={`flex items-center gap-0.5 text-xs font-medium ${
                  isUp ? "text-green-500" : "text-red-500"
                }`}
              >
                {isUp ? (
                  <TrendingUp className="h-3 w-3" />
                ) : (
                  <TrendingDown className="h-3 w-3" />
                )}
                {fmtPct(changePct)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-xs font-mono">
              {condLabel(condition)} {fmtPrice(threshold)}
            </Badge>
            {isFired ? (
              <motion.span
                animate={{ opacity: [1, 0.4, 1] }}
                transition={{ duration: 1.5, repeat: Infinity }}
              >
                <AlertTriangle className="h-4 w-4 text-red-500 shrink-0" />
              </motion.span>
            ) : (
              <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
            )}
          </div>
        </div>

        {/* Sparkline */}
        {chartData.length > 1 && (
          <div className="h-20 mt-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
                <defs>
                  <linearGradient id={`grad-${symbol}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chartFill} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={chartFill} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="idx" hide />
                <YAxis hide domain={["dataMin - auto", "dataMax + auto"]} padding={{ top: 4, bottom: 4 }} />
                <Tooltip content={<SparklineTooltip />} />
                <Area
                  type="linear"
                  dataKey="price"
                  stroke={chartColor}
                  strokeWidth={1.5}
                  fill={`url(#grad-${symbol})`}
                  dot={false}
                  activeDot={{
                    r: 3,
                    strokeWidth: 1,
                    onClick: (e: any, payload: any) => {
                      console.log("[Watchdog] activeDot click:", { symbol, idx: payload?.index, price: payload?.value, time: payload?.payload?.time })
                    },
                  }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Description toggle */}
        {description && (
          <>
            <div className="flex justify-end mt-1">
              <Button
                variant="ghost"
                size="icon-sm"
                className="h-5 w-5"
                onClick={() => setExpanded((p) => !p)}
              >
                {expanded ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </Button>
            </div>
            <AnimatePresence>
              {expanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  <div className="text-xs text-muted-foreground pb-2">{description}</div>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}
      </div>
    </motion.div>
  )
}

// ── Main Component ─────────────────────────────────────────────────────

export default function WatchdogPanel({ onClose }: WatchdogPanelProps) {
  const [data, setData] = useState<WatchdogResponse | null>(null)
  const [history, setHistory] = useState<HistoryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch("/api/watchdog")
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const d: WatchdogResponse = await res.json()
      setData(d)
      setError(null)
    } catch (e) {
      setError("Failed to load watchdog data")
    }
    setLoading(false)
  }, [])

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/watchdog/history")
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const d: HistoryResponse = await res.json()
      setHistory(d)
    } catch {
      // History is optional — don't show error
    }
    setHistoryLoading(false)
  }, [])

  useEffect(() => {
    fetchData()
    fetchHistory()
    const interval = setInterval(fetchData, 15000)
    const histInterval = setInterval(fetchHistory, 60000)
    return () => {
      clearInterval(interval)
      clearInterval(histInterval)
    }
  }, [fetchData, fetchHistory])

  const alerts = Array.isArray(data?.config?.alerts) ? data.config.alerts : []
  const buyOrders = Array.isArray(data?.config?.buy_orders) ? data.config.buy_orders : []
  const wakeAt = data?.config?.wake_at
  const firedAlerts = data?.fired?.fired ?? {}
  const prevPrices = data?.fired?.prev_prices ?? {}
  const firedCount = Object.keys(firedAlerts).filter((k) => firedAlerts[k]).length
  const firedKeys = new Set(Object.keys(firedAlerts).filter((k) => firedAlerts[k]))
  const historyMap = history?.history ?? {}

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 pt-10 pb-10"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <motion.div
        className="glass-heavy glass-edge relative w-full max-w-3xl mx-4 text-card-foreground"
        initial={{ opacity: 0, y: 30, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 30, scale: 0.96 }}
        transition={{ duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
        onClick={(e) => e.stopPropagation()}
        style={{ borderRadius: "var(--radius)" }}
      >
        {/* ── Header ─────────────────────────────────────────────── */}
        <div className="flex items-center justify-between border-b border-border/30 px-5 py-4">
          <div className="flex items-center gap-3">
            <motion.div
              animate={{ scale: [1, 1.15, 1] }}
              transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
            >
              <Gauge className="h-5 w-5 text-primary" />
            </motion.div>
            <h2 className="text-lg font-semibold">Watchdog</h2>
            <Badge
              className="text-xs transition-colors duration-500"
              variant={firedCount > 0 ? "destructive" : "secondary"}
            >
              {firedCount > 0
                ? `${firedCount} alert${firedCount > 1 ? "s" : ""} firing`
                : "All clear"}
            </Badge>
            <Badge variant="outline" className="text-xs">
              {alerts.length} thresholds
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setLoading(true)
                fetchData()
                fetchHistory()
              }}
              disabled={loading}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* ── Body ────────────────────────────────────────────────── */}
        <motion.div
          className="space-y-4 p-5"
          variants={containerVariants}
          initial="hidden"
          animate="visible"
        >
          {loading && !data && (
            <div className="flex justify-center py-12 text-muted-foreground text-sm">
              Loading...
            </div>
          )}

          {error && (
            <motion.div
              variants={fadeIn}
              className="rounded-lg border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600"
            >
              {error}
            </motion.div>
          )}

          {data && (
            <>
              {/* ── Ticker Tape ──────────────────────────────────── */}
              <TickerTape prices={prevPrices} />

              {/* ── Wake-up + Status Row ──────────────────────────── */}
              <motion.div variants={itemVariants} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Wake-up countdown */}
                <div className="rounded-lg border border-border/30 p-4">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1.5">
                    <Timer className="h-3.5 w-3.5" />
                    Next wake-up
                  </div>
                  {wakeAt ? (
                    <div>
                      <motion.span
                        key={wakeCountdown(wakeAt)}
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="text-xl font-mono font-bold"
                      >
                        {wakeCountdown(wakeAt)}
                      </motion.span>
                      <div className="text-[10px] text-muted-foreground mt-0.5 font-mono">
                        {new Date(wakeAt).toLocaleString()}
                      </div>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground italic">
                      No wake-up scheduled
                    </span>
                  )}
                </div>

                {/* Tracked symbols count */}
                <div className="rounded-lg border border-border/30 p-4">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1.5">
                    <Activity className="h-3.5 w-3.5" />
                    Tracked
                  </div>
                  <div className="text-xl font-bold">
                    {alerts.length}
                    <span className="text-sm font-normal text-muted-foreground ml-1">symbols</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    {firedCount} firing, {alerts.length - firedCount} clean
                  </div>
                </div>

                {/* Buy orders count */}
                <div className="rounded-lg border border-border/30 p-4">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1.5">
                    <Eye className="h-3.5 w-3.5" />
                    Buy orders
                  </div>
                  <div className="text-xl font-bold">
                    {buyOrders.length}
                    <span className="text-sm font-normal text-muted-foreground ml-1">pending</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    {buyOrders.filter((o) => o.filled).length} filled
                  </div>
                </div>
              </motion.div>

              {/* ── Sparkline Cards ────────────────────────────────── */}
              <motion.div variants={itemVariants} className="space-y-2">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <BarChart3 className="h-4 w-4" />
                  Thresholds &amp; Price Charts
                </div>
              </motion.div>

              <motion.div className="space-y-2.5" variants={containerVariants}>
                {alerts.length === 0 && (
                  <motion.div
                    variants={itemVariants}
                    className="rounded-lg border border-border/30 px-4 py-6 text-center text-sm text-muted-foreground italic"
                  >
                    No thresholds configured
                  </motion.div>
                )}

                {alerts.map((alert) => {
                  const key = `${alert.symbol}:${alert.condition}:${alert.value}`
                  const fired = firedKeys.has(key)
                  const price = prevPrices[alert.symbol]

                  return (
                    <SparklineCard
                      key={key}
                      symbol={alert.symbol}
                      currentPrice={price}
                      condition={alert.condition}
                      threshold={alert.value}
                      description={alert.description}
                      isFired={fired}
                      history={historyMap[alert.symbol] ?? []}
                    />
                  )
                })}
              </motion.div>

              {/* ── Buy Orders ─────────────────────────────────────── */}
              {buyOrders.length > 0 && (
                <motion.div
                  variants={itemVariants}
                  className="rounded-lg border border-border/30"
                >
                  <div className="flex items-center gap-2 border-b border-border/30 px-4 py-3 text-sm text-muted-foreground">
                    <Eye className="h-4 w-4" />
                    Buy orders ({buyOrders.length})
                  </div>
                  <div className="divide-y divide-border/20">
                    {buyOrders.map((order, i) => (
                      <motion.div
                        key={i}
                        initial={{ opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: i * 0.05 }}
                        className="flex items-center justify-between px-4 py-3"
                      >
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-sm font-medium">
                            {order.ticker ?? order.symbol}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            &times;{order.quantity}
                          </span>
                          {order.triggers_at && (
                            <span className="text-xs font-mono text-muted-foreground">
                              triggers at {fmtPrice(order.triggers_at)}
                            </span>
                          )}
                        </div>
                        <Badge
                          className="text-xs"
                          variant={order.filled ? "default" : "secondary"}
                        >
                          {order.filled ? "Filled" : "Pending"}
                        </Badge>
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              )}

              {/* ── Footer ──────────────────────────────────────────── */}
              <motion.div
                variants={itemVariants}
                className="text-center text-[10px] text-muted-foreground"
              >
                Data refreshes every 15s &middot; Charts every 60s &middot;{" "}
                <span className="font-mono">
                  {new Date().toLocaleTimeString()}
                </span>
              </motion.div>
            </>
          )}
        </motion.div>
      </motion.div>
    </motion.div>
  )
}
