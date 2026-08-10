import { useState, useEffect, useCallback } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Bot, Check, Cable, Unplug, Globe, Mail, Calendar, Cloud, CheckSquare, GitBranch, Music, Image, FileText, TvMinimalPlay, Sparkles, AlertCircle, Link, Settings2, Eye, EyeOff, ExternalLink, ChevronDown, Database, Users, Gamepad2, MessageCircle, RefreshCw, Clock, AlertTriangle } from "lucide-react"
import { Card } from "../ui/card"
import { Button } from "../ui/button"
import { Badge } from "../ui/badge"
import { Input } from "../ui/input"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog"
import {
  ProviderDef,
  UserConnection,
  ReauthFlow,
  fetchProviders,
  fetchConnections,
  connectService,
  disconnectConnection,
  refreshConnection,
  getProviderCredentials,
  setProviderCredentials,
  linkAllServices,
  reauthAll,
} from "../../api/client"

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  mail: Mail,
  message: MessageCircle,
  calendar: Calendar,
  cloud: Cloud,
  "check-square": CheckSquare,
  github: GitBranch,
  globe: Globe,
  music: Music,
  image: Image,
  youtube: TvMinimalPlay,
  "file-text": FileText,
  database: Database,
  users: Users,
  gamepad: Gamepad2,
}

/** Provider favicon URLs — s2 favicon service for providers whose direct icons 404/403 */
const PROVIDER_FAVICONS: Record<string, string> = {
  google: "https://www.google.com/favicon.ico",
  microsoft: "https://www.google.com/s2/favicons?domain=microsoft.com&sz=64",
  github: "https://github.com/favicon.ico",
  spotify: "https://open.spotifycdn.com/cdn/images/favicon32.b64ecc03.png",
  nextcloud: "https://nextcloud.com/favicon.ico",
  steam: "https://store.steampowered.com/favicon.ico",
  discord: "https://www.google.com/s2/favicons?domain=discord.com&sz=64",
  whatsapp: "https://www.google.com/s2/favicons?domain=whatsapp.com&sz=64",
}

/** Providers where the user supplies their own API keys */
const SELF_HOSTED_PROVIDERS = new Set(["github", "spotify", "nextcloud", "steam", "discord"])

/** Providers that need an extra Site URL field */
const NEEDS_SITE_URL = new Set(["nextcloud"])

/** Providers whose tokens are auto-refreshed by the 30-min background loop */
const AUTO_REFRESH_PROVIDERS = new Set(["google", "microsoft", "spotify"])

/** Number of seconds a "token regen" is considered urgent (7 days) */
const EXPIRY_WARN_SECONDS = 7 * 24 * 3600
const EXPIRY_URGENT_SECONDS = 24 * 3600

function ServiceIcon({ icon, color }: { icon: string; color: string }) {
  const Icon = ICONS[icon] || Globe
  return (
    <div
      className="flex size-8 items-center justify-center rounded-lg"
      style={{ background: `color-mix(in srgb, ${color} 15%, transparent)` }}
    >
      <Icon className="size-4" style={{ color }} />
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string }> = {
    available: { label: "Available" },
    connecting: { label: "Connecting…" },
    connected: { label: "Connected" },
    error: { label: "Needs attention" },
  }
  const { label } = map[status] || { label: status }
  const variant: "default" | "secondary" | "destructive" | "outline" =
    status === "connected"
      ? "default"
      : status === "connecting"
        ? "secondary"
        : status === "error"
          ? "destructive"
          : "outline"

  return (
    <Badge variant={variant} className="gap-1 text-[10px] uppercase tracking-widest px-2 py-0.5 whitespace-nowrap">
      {status === "connected" && <Check className="size-2.5" />}
      {status === "connecting" && (
        <span className="size-2.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
      )}
      {status === "error" && <AlertTriangle className="size-2.5" />}
      {label}
    </Badge>
  )
}

function ProviderIcon({ providerId, color }: { providerId: string; color: string }) {
  const favicon = PROVIDER_FAVICONS[providerId]
  if (favicon) {
    return (
      <div
        className="flex size-9 items-center justify-center rounded-xl overflow-hidden shrink-0"
        style={{ background: `color-mix(in srgb, ${color} 18%, transparent)` }}
      >
        <img src={favicon} alt="" className="size-5" />
      </div>
    )
  }
  return (
    <div
      className="flex size-9 items-center justify-center rounded-xl shrink-0"
      style={{ background: `color-mix(in srgb, ${color} 18%, transparent)` }}
    >
      <Globe className="size-5" style={{ color }} />
    </div>
  )
}

/** Format a token expiry timestamp as a human countdown with a tone.
 *  For providers auto-refreshed by the background loop (google/microsoft/spotify),
 *  the access-token lifetime (~1h) is not a real expiry — pass autoRefresh=true
 *  so the UI reports it as managed rather than counting down. */
function formatExpiry(ts: number, now: number, autoRefresh = false): { label: string; tone: "ok" | "warn" | "urgent" | "expired" | "none" } {
  if (!ts || ts <= 0) return { label: "No expiry", tone: "none" }
  const diff = ts - now
  if (diff <= 0) return { label: "Expired — re-auth needed", tone: "expired" }
  if (autoRefresh) return { label: "Auto-refresh", tone: "ok" }
  const d = Math.floor(diff / 86400)
  const h = Math.floor((diff % 86400) / 3600)
  const m = Math.floor((diff % 3600) / 60)
  if (diff > EXPIRY_WARN_SECONDS) return { label: `${d}d left`, tone: "ok" }
  if (diff > EXPIRY_URGENT_SECONDS) return { label: `${d}d ${h}h left`, tone: "warn" }
  if (diff > 3600) return { label: `${h}h ${m}m left`, tone: "urgent" }
  return { label: `${m}m left`, tone: "urgent" }
}

/** Colour styling for each expiry tone — matches app semantic colours. */
const EXPIRY_TONES: Record<string, { text: string; dot: string; ring: string; label: string }> = {
  ok: {
    text: "text-emerald-400",
    dot: "bg-emerald-400",
    ring: "border-emerald-400/30 bg-emerald-400/10",
    label: "Healthy",
  },
  warn: {
    text: "text-amber-400",
    dot: "bg-amber-400",
    ring: "border-amber-400/30 bg-amber-400/10",
    label: "Expiring soon",
  },
  urgent: {
    text: "text-orange-400",
    dot: "bg-orange-400",
    ring: "border-orange-400/30 bg-orange-400/10",
    label: "Expiring soon",
  },
  expired: {
    text: "text-red-400",
    dot: "bg-red-400",
    ring: "border-red-400/30 bg-red-400/10",
    label: "Expired",
  },
  none: {
    text: "text-muted-foreground",
    dot: "bg-muted-foreground/50",
    ring: "border-border/30 bg-card/20",
    label: "No token",
  },
}

/** Avatar circle with the account's profile photo, falling back to the initial letter. */
function AccountAvatar({ email, avatar, color }: { email: string; avatar?: string; color: string }) {
  const letter = (email || "?").trim().charAt(0).toUpperCase() || "?"
  return (
    <div className="relative size-6 shrink-0">
      {/* Letter underneath — visible when no photo or the photo fails */}
      <div
        className="absolute inset-0 flex items-center justify-center rounded-full"
        style={{ background: `color-mix(in srgb, ${color} 25%, transparent)`, color }}
      >
        <span className="text-[10px] font-semibold">{letter}</span>
      </div>
      {avatar && (
        <img
          src={avatar}
          alt=""
          className="absolute inset-0 size-6 rounded-full object-cover ring-1 ring-border/40"
          onError={(e) => {
            e.currentTarget.style.display = "none"
          }}
        />
      )}
    </div>
  )
}

const INSTRUCTIONS: Record<string, { title: string; steps: string[]; links: Record<string, string> }> = {
  github: {
    title: "GitHub OAuth App",
    steps: [
      'Go to Settings → Developer settings → OAuth Apps → "Register a new application"',
      'Application name: "Hermes Agent"',
      "Homepage URL: {origin}",
      "Authorization callback URL: {origin}/api/connections/callback",
      'After registering, copy the "Client ID" and "Client Secret" below.',
    ],
    links: { "Open GitHub Apps": "https://github.com/settings/developers" },
  },
  spotify: {
    title: "Spotify App",
    steps: [
      'Go to Spotify Developer Dashboard → "Create an App"',
      'App name: "Hermes Agent"',
      "Redirect URIs: {origin}/api/connections/callback",
      'Save and copy the "Client ID" and "Client Secret" below.',
    ],
    links: { "Open Spotify Dashboard": "https://developer.spotify.com/dashboard" },
  },
  nextcloud: {
    title: "Nextcloud OAuth Client",
    steps: [
      "Log in to your Nextcloud instance as admin",
      "Go to Settings → Security → OAuth 2.0 clients → \"Add client\"",
      'Name: "Hermes Agent"',
      "Redirect URI: {origin}/api/connections/callback",
      'Copy the "Client ID" and "Client Secret" and enter your Nextcloud Site URL below.',
    ],
    links: {},
  },
  steam: {
    title: "Steam Web API Key",
    steps: [
      "Go to the Steam Community dev portal",
      "Enter any domain name (e.g. localhost) and agree to the terms",
      'Copy the API key and paste it into the "Client Secret" field below',
      '"Client ID" can be left as "steam"',
    ],
    links: { "Open Steam Dev Portal": "https://steamcommunity.com/dev/apikey" },
  },
  discord: {
    title: "Discord User Token",
    steps: [
      "Open Discord in your browser (not the desktop app)",
      "Press Ctrl+Shift+I to open DevTools, go to the Network tab",
      "Send a message or refresh the page, then click any request to discord.com",
      'Find the "Authorization" header under Request Headers and copy the value',
      'Paste the token into the "Client Secret" field below',
      'IMPORTANT: Do NOT log out of Discord after copying — that invalidates the token. Just close the browser tab.',
    ],
    links: { "Open Discord Web": "https://discord.com/app" },
  },
}

export default function ConnectionsTab() {
  const [providers, setProviders] = useState<ProviderDef[]>([])
  const [connections, setConnections] = useState<UserConnection[]>([])
  const [credentials, setCredentials] = useState<Record<string, { client_id: string; configured: boolean; has_site_url?: boolean }>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null)
  const [disconnectConfirm, setDisconnectConfirm] = useState<{ connectionId: string; isBulk: boolean; providerName: string } | null>(null)
  // Ticking clock so expiry countdowns stay fresh
  const [now, setNow] = useState(() => Date.now() / 1000)

  // Credential modal state
  const [credModal, setCredModal] = useState<{
    providerId: string
    providerName: string
    pendingServiceId?: string
    client_id: string
    client_secret: string
    site_url: string
    show_secret: boolean
  } | null>(null)

  const origin = typeof window !== "undefined" ? window.location.origin : ""

  // Update the countdown clock every 30 seconds
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 30_000)
    return () => clearInterval(t)
  }, [])

  const loadData = useCallback(async () => {
    try {
      const [provs, conns] = await Promise.all([
        fetchProviders(),
        fetchConnections(),
      ])
      setProviders(provs)
      setConnections(conns)
      for (const p of provs) {
        if (SELF_HOSTED_PROVIDERS.has(p.id)) {
          try {
            const c = await getProviderCredentials(p.id)
            setCredentials((prev) => ({ ...prev, [p.id]: c }))
          } catch { /* ignore */ }
        }
      }
    } catch {
      // Server might not be available yet
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()

    const params = new URLSearchParams(window.location.search)
    const connResult = params.get("connection")
    if (connResult === "success") {
      // If we're mid-way through a "Reauth all" sequence, advance to the
      // next provider's OAuth flow instead of stopping at the first one.
      if (continueReauthQueue()) {
        setActionLoading(null)
        return
      }
      const provider = params.get("provider") || "unknown"
      setToast({ type: "success", message: `Connected to ${provider}!` })
      window.history.replaceState(null, "", window.location.pathname)
      setTimeout(() => loadData(), 500)
    } else if (connResult === "error") {
      // Abort any in-progress reauth sequence on failure
      sessionStorage.removeItem("webchat_reauth_queue")
      const service = params.get("service") || "unknown"
      setToast({ type: "error", message: `Connection failed: ${service}` })
      window.history.replaceState(null, "", window.location.pathname)
    }
  }, [loadData])

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 5000)
      return () => clearTimeout(timer)
    }
  }, [toast])

  // Poll for connecting state changes
  useEffect(() => {
    const hasConnecting = connections.some((c) => c.status === "connecting")
    if (!hasConnecting) return
    const interval = setInterval(() => {
      fetchConnections().then(setConnections).catch(() => {})
    }, 2000)
    return () => clearInterval(interval)
  }, [connections])

  // ── Group connections by provider+service (multi-account support) ──
  const serviceConns = new Map<string, UserConnection[]>()
  for (const c of connections) {
    const key = `${c.provider_id}:${c.service_id}`
    const existing = serviceConns.get(key) || []
    existing.push(c)
    serviceConns.set(key, existing)
  }

  const getServiceConnections = (providerId: string, serviceId: string): UserConnection[] => {
    return serviceConns.get(`${providerId}:${serviceId}`) || []
  }

  const getStatus = (providerId: string, serviceId: string): string => {
    const conns = getServiceConnections(providerId, serviceId)
    if (conns.length === 0) return "available"
    // Return the best status: connected > connecting > error
    if (conns.some((c) => c.status === "connected")) return "connected"
    if (conns.some((c) => c.status === "connecting")) return "connecting"
    if (conns.some((c) => c.status === "error")) return "error"
    return "available"
  }

  const handleConnect = async (serviceId: string, provider: ProviderDef, connectionId?: string) => {
    const needsCreds = SELF_HOSTED_PROVIDERS.has(provider.id)
    const hasCreds = credentials[provider.id]?.configured

    // If self-hosted and no creds configured, show credential modal first
    if (needsCreds && !hasCreds) {
      setCredModal({
        providerId: provider.id,
        providerName: provider.name,
        pendingServiceId: serviceId,
        client_id: "",
        client_secret: "",
        site_url: "",
        show_secret: false,
      })
      return
    }

    setActionLoading(connectionId || serviceId)
    try {
      const result = await connectService(serviceId, connectionId)
      if (result.auth_url && result.auth_url.startsWith("http")) {
        window.location.href = result.auth_url
      } else {
        loadData()
        setActionLoading(null)
      }
    } catch {
      setActionLoading(null)
    }
  }

  const handleLinkAll = async (providerId: string) => {
    setActionLoading(`link-all-${providerId}`)
    try {
      const result = await linkAllServices(providerId)
      if (result.auth_url && result.auth_url.startsWith("http")) {
        window.location.href = result.auth_url
      }
    } catch {
      setActionLoading(null)
    }
    setActionLoading(null)
  }

  // ── Re-auth all: walk the user through one bulk OAuth flow per broken provider ──
  const handleReauthAll = async () => {
    setActionLoading("reauth-all")
    try {
      const { flows } = await reauthAll()
      const realFlows = (flows || []).filter(
        (f) => f.auth_url && f.auth_url.startsWith("http"),
      )
      if (realFlows.length === 0) {
        setToast({ type: "success", message: "No connections need re-auth" })
        setActionLoading(null)
        return
      }
      // Stash the queue in sessionStorage; the callback handler advances it.
      sessionStorage.setItem("webchat_reauth_queue", JSON.stringify(realFlows))
      window.location.href = realFlows[0].auth_url
    } catch {
      setActionLoading(null)
      setToast({ type: "error", message: "Could not start re-auth" })
    }
  }

  const continueReauthQueue = () => {
    const raw = sessionStorage.getItem("webchat_reauth_queue")
    if (!raw) return false
    try {
      const queue: ReauthFlow[] = JSON.parse(raw)
      if (queue.length === 0) {
        sessionStorage.removeItem("webchat_reauth_queue")
        return false
      }
      const [done, ...rest] = queue
      if (rest.length === 0) {
        // This was the last provider — finish
        sessionStorage.removeItem("webchat_reauth_queue")
        setToast({ type: "success", message: `All connections re-authed (${done.provider_name} done)` })
        window.history.replaceState(null, "", window.location.pathname)
        setTimeout(() => loadData(), 500)
        return true
      }
      // Move to the next provider's OAuth flow
      sessionStorage.setItem("webchat_reauth_queue", JSON.stringify(rest))
      window.location.href = rest[0].auth_url
      return true
    } catch {
      sessionStorage.removeItem("webchat_reauth_queue")
      return false
    }
  }

  const handleDisconnect = async (connectionId: string) => {
    setActionLoading(connectionId)
    try {
      const result = await disconnectConnection(connectionId)
      await loadData()
      if (result.bulk_disconnected) {
        setToast({ type: "success", message: `Disconnected ${result.disconnected_count} grouped connections` })
      }
    } catch { /* ignore */ }
    setActionLoading(null)
    setDisconnectConfirm(null)
  }

  const handleRefreshToken = async (conn: UserConnection) => {
    setActionLoading(conn.id)
    try {
      const updated = await refreshConnection(conn.id)
      const auto = AUTO_REFRESH_PROVIDERS.has(conn.provider_id) && updated.token_expiry > 0
      setToast({ type: "success", message: `Token refreshed — valid for ${formatExpiry(updated.token_expiry, Date.now() / 1000, auto).label}` })
      await loadData()
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Token refresh failed"
      setToast({ type: "error", message: msg })
    }
    setActionLoading(null)
  }

  const handleSaveCredentials = async () => {
    if (!credModal) return
    if (!credModal.client_id) return
    setActionLoading(`creds-${credModal.providerId}`)
    try {
      await setProviderCredentials(credModal.providerId, credModal.client_id, credModal.client_secret, credModal.site_url)
      setCredentials((prev) => ({
        ...prev,
        [credModal.providerId]: { client_id: credModal.client_id, configured: true, has_site_url: !!credModal.site_url },
      }))
      setToast({ type: "success", message: `Credentials saved for ${credModal.providerName}` })

      // If there's a pending connect, proceed
      if (credModal.pendingServiceId) {
        const sid = credModal.pendingServiceId
        setCredModal(null)
        setActionLoading(sid)
        try {
          const result = await connectService(sid)
          if (result.auth_url && result.auth_url.startsWith("http")) {
            window.location.href = result.auth_url
          }
        } catch { /* ignore */ }
        setActionLoading(null)
      } else {
        setCredModal(null)
      }
    } catch {
      setToast({ type: "error", message: "Failed to save credentials" })
    }
    setActionLoading(null)
  }

  const toggleExpand = (providerId: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(providerId)) {
        next.delete(providerId)
      } else {
        next.add(providerId)
      }
      return next
    })
  }

  // ── Health summary ──
  // Only count connections for services that still exist in the provider
  // definitions. Orphaned rows (service removed from the adapter config)
  // have no UI row and no re-auth path, so they must not inflate counts.
  const knownServiceKeys = new Set(
    providers.flatMap((p) => p.services.map((s) => `${p.id}/${s.id}`)),
  )
  const visibleConns = connections.filter((c) => knownServiceKeys.has(`${c.provider_id}/${c.service_id}`))
  const connectedConns = visibleConns.filter((c) => c.status === "connected")
  const errorConns = visibleConns.filter((c) => c.status === "error")
  const expiringSoon = connectedConns.filter((c) => {
    const auto = AUTO_REFRESH_PROVIDERS.has(c.provider_id) && c.token_expiry > 0
    const f = formatExpiry(c.token_expiry, now, auto)
    return f.tone === "warn" || f.tone === "urgent"
  })
  const expiredNow = connectedConns.filter((c) => {
    const auto = AUTO_REFRESH_PROVIDERS.has(c.provider_id) && c.token_expiry > 0
    return formatExpiry(c.token_expiry, now, auto).tone === "expired"
  })

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className="size-3 rounded-full border-2 border-muted-foreground border-t-transparent animate-spin" />
          Loading connections...
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* ── Summary header: answers "what state am I in?" ── */}
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass rounded-xl px-4 py-3"
      >
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10">
            <Bot className="size-5 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold">Connections</p>
            <p className="text-[11px] text-muted-foreground">
              {errorConns.length > 0 || expiredNow.length > 0
                ? `${errorConns.length + expiredNow.length} connection${errorConns.length + expiredNow.length === 1 ? "" : "s"} need your attention`
                : expiringSoon.length > 0
                  ? `${expiringSoon.length} token${expiringSoon.length === 1 ? "" : "s"} expiring soon`
                  : `All ${connectedConns.length} connected connection${connectedConns.length === 1 ? "" : "s"} healthy`}
            </p>
          </div>
          {/* Stat pills */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1.5 rounded-lg border border-border/30 bg-card/40 px-2.5 py-1">
              <span className="size-1.5 rounded-full bg-emerald-400" />
              <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                {connectedConns.length} live
              </span>
            </div>
            {(errorConns.length + expiredNow.length) > 0 && (
              <div className="flex items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-400/10 px-2.5 py-1">
                <AlertCircle className="size-3 text-red-400" />
                <span className="text-[10px] uppercase tracking-widest text-red-400">
                  {errorConns.length + expiredNow.length} attention
                </span>
              </div>
            )}
            {expiringSoon.length > 0 && (
              <div className="flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1">
                <Clock className="size-3 text-amber-400" />
                <span className="text-[10px] uppercase tracking-widest text-amber-400">
                  {expiringSoon.length} expiring
                </span>
              </div>
            )}
            {(errorConns.length + expiredNow.length) > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1 border-red-400/30 text-red-400 hover:text-red-300"
                onClick={handleReauthAll}
                disabled={actionLoading === "reauth-all"}
                title="Re-authenticate every broken connection (one consent screen per provider)"
              >
                {actionLoading === "reauth-all" ? (
                  <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
                ) : (
                  <RefreshCw className="size-3" />
                )}
                Reauth all
              </Button>
            )}
          </div>
        </div>
      </motion.div>

      {/* Provider cards */}
      <div className="grid grid-cols-1 gap-3">
        <AnimatePresence mode="popLayout">
        {providers.map((provider) => {
          const connectedCount = provider.services.filter(
            (s) => getStatus(provider.id, s.id) === "connected",
          ).length
          const needsCreds = SELF_HOSTED_PROVIDERS.has(provider.id)
          const hasCreds = credentials[provider.id]?.configured
          const allConnected = connectedCount === provider.services.length
          const isExpanded = expanded.has(provider.id)
          const providerConns = visibleConns.filter((c) => c.provider_id === provider.id)
          const providerNeedsAttention = providerConns.some((c) => {
            if (c.status === "error") return true
            if (c.status === "connected") {
              const auto = AUTO_REFRESH_PROVIDERS.has(c.provider_id) && c.token_expiry > 0
              const t = formatExpiry(c.token_expiry, now, auto).tone
              return t === "warn" || t === "urgent" || t === "expired"
            }
            return false
          })

          return (
            <motion.div
              key={provider.id}
              layout
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
            >
              <Card className="overflow-hidden border border-border/30">
                {/* ── Clickable header ── */}
                <button
                  onClick={() => toggleExpand(provider.id)}
                  className="flex items-center gap-3 w-full px-4 py-3 border-b border-border/20 bg-card/30 hover:bg-card/40 transition-colors text-left"
                >
                  <ProviderIcon providerId={provider.id} color={provider.color} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold">{provider.name}</p>
                      {providerNeedsAttention && (
                        <span className="flex items-center gap-1 text-[10px] text-amber-400 uppercase tracking-widest">
                          <AlertTriangle className="size-2.5" />
                          attention
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      {connectedCount}/{provider.services.length} services connected
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {allConnected && (
                      <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }}>
                        <Badge variant="default" className="gap-1 text-[10px]">
                          <Check className="size-2.5" />
                          All connected
                        </Badge>
                      </motion.div>
                    )}
                    {allConnected && !["steam", "discord", "whatsapp"].includes(provider.id) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs gap-1 text-primary/70 hover:text-primary"
                        onClick={(e) => { e.stopPropagation(); handleLinkAll(provider.id) }}
                        disabled={actionLoading === `link-all-${provider.id}`}
                        title="Connect all services again with another account"
                      >
                        {actionLoading === `link-all-${provider.id}` ? (
                          <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
                        ) : (
                          <Users className="size-3" />
                        )}
                        Link another account
                      </Button>
                    )}
                    {!allConnected && provider.services.length > 1 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs gap-1"
                        onClick={(e) => { e.stopPropagation(); handleLinkAll(provider.id) }}
                        disabled={actionLoading === `link-all-${provider.id}` || (needsCreds && !hasCreds)}
                        title={needsCreds && !hasCreds ? "Configure API credentials first" : "Connect all services at once"}
                      >
                        {actionLoading === `link-all-${provider.id}` ? (
                          <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
                        ) : (
                          <Link className="size-3" />
                        )}
                        Link All
                      </Button>
                    )}
                    <motion.div
                      animate={{ rotate: isExpanded ? 0 : -90 }}
                      transition={{ duration: 0.2 }}
                    >
                      <ChevronDown className="size-4 text-muted-foreground" />
                    </motion.div>
                  </div>
                </button>

                {/* ── Expandable content ── */}
                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      key="content"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: "easeInOut" }}
                      className="overflow-hidden"
                    >
                      <div>
                        {/* Service rows */}
                        <div className="divide-y divide-border/10">
                          {provider.services.map((svc, idx) => {
                            const conns = getServiceConnections(provider.id, svc.id)
                            const status = getStatus(provider.id, svc.id)
                            const isAvailable = conns.length === 0
                            const anyConnected = conns.some(c => c.status === "connected")
                            const isLoadingAny = conns.some(c => actionLoading === c?.id)
                            const connectedConnsHere = conns.filter(c => c.status === "connected")
                            const erroredConnsHere = conns.filter(c => c.status === "error")
                            const hasRefreshable = connectedConnsHere.some(c => c.token_expiry > 0)

                            return (
                              <motion.div
                                key={svc.id}
                                initial={{ opacity: 0, x: -8 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: idx * 0.04, duration: 0.2 }}
                              >
                                {/* ── Service header row ── */}
                                <div className="flex items-center justify-between px-4 py-2.5 hover:bg-card/20 transition-colors">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <ServiceIcon icon={svc.icon} color={provider.color} />
                                    <div className="min-w-0">
                                      <p className="text-sm font-medium leading-tight truncate">
                                        {svc.name}
                                      </p>
                                      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                                        {svc.type}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0 ml-3">
                                    <StatusBadge status={status} />

                                    {isAvailable && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 text-xs gap-1"
                                        onClick={() => handleConnect(svc.id, provider)}
                                        disabled={actionLoading === svc.id}
                                      >
                                        {actionLoading === svc.id ? (
                                          <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
                                        ) : (
                                          <Cable className="size-3" />
                                        )}
                                        Connect
                                      </Button>
                                    )}

                                    {anyConnected && (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 text-xs gap-1 text-primary/70 hover:text-primary"
                                        onClick={() => handleConnect(svc.id, provider)}
                                        disabled={actionLoading === svc.id}
                                        title="Connect another account"
                                      >
                                        {actionLoading === svc.id ? (
                                          <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
                                        ) : (
                                          <Cable className="size-3" />
                                        )}
                                        Add another account
                                      </Button>
                                    )}

                                    {!isAvailable && !anyConnected && status === "connecting" && (
                                      <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" disabled>
                                        <span className="size-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
                                      </Button>
                                    )}

                                    {!isAvailable && !anyConnected && status === "error" && (
                                      <div className="flex items-center gap-1">
                                        <AlertCircle className="size-3.5 text-destructive" />
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="h-7 text-xs gap-1 border-destructive/30 text-destructive"
                                          onClick={() => handleConnect(svc.id, provider, erroredConnsHere[0]?.id)}
                                          disabled={actionLoading === svc.id || actionLoading === erroredConnsHere[0]?.id}
                                        >
                                          Retry
                                        </Button>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {/* ── Connected account sub-rows: email, token health, actions ── */}
                                {connectedConnsHere.map((conn) => {
                                  const autoRefreshes = AUTO_REFRESH_PROVIDERS.has(provider.id) && conn.token_expiry > 0
                                  const expiry = formatExpiry(conn.token_expiry, now, autoRefreshes)
                                  const tone = EXPIRY_TONES[expiry.tone]
                                  return (
                                    <div
                                      key={conn.id}
                                      className="flex items-center justify-between pl-12 pr-4 py-2 bg-card/10 border-t border-border/5 gap-3"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <AccountAvatar email={conn.account_email} avatar={conn.account_avatar} color={provider.color} />
                                        <div className="min-w-0">
                                          <p className="text-[11px] text-foreground/90 truncate max-w-[200px]">
                                            {conn.account_email || "Connected account"}
                                          </p>
                                          <div className="flex items-center gap-1.5">
                                            {/* Expiry / regen countdown */}
                                            <span
                                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-px text-[10px] font-medium ${tone.ring} ${tone.text}`}
                                              title={
                                                autoRefreshes
                                                  ? "Auto-refreshed by the background loop"
                                                  : `Token regenerates ${expiry.tone === "none" ? "automatically" : `in ${expiry.label}`}`
                                              }
                                            >
                                              <span className={`size-1.5 rounded-full ${tone.dot}`} />
                                              {expiry.label}
                                            </span>
                                            {autoRefreshes && (
                                              <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground" title="The background loop keeps this token fresh">
                                                <RefreshCw className="size-2.5" />
                                                auto
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        {hasRefreshable && (
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            className="h-6 text-[10px] text-muted-foreground hover:text-primary gap-1"
                                            onClick={() => handleRefreshToken(conn)}
                                            disabled={actionLoading === conn.id}
                                            title="Refresh the token now"
                                          >
                                            {actionLoading === conn.id ? (
                                              <span className="size-2.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
                                            ) : (
                                              <RefreshCw className="size-2.5" />
                                            )}
                                            Refresh
                                          </Button>
                                        )}
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          className="h-6 text-[10px] text-muted-foreground hover:text-destructive gap-1"
                                          onClick={() => setDisconnectConfirm({
                                            connectionId: conn.id,
                                            isBulk: false,
                                            providerName: provider.name,
                                          })}
                                          disabled={actionLoading === conn.id}
                                        >
                                          <Unplug className="size-2.5" />
                                          Disconnect
                                        </Button>
                                      </div>
                                    </div>
                                  )
                                })}

                                {/* ── Failed account sub-rows: reason + retry ── */}
                                {erroredConnsHere.map((conn) => (
                                  <div
                                    key={conn.id}
                                    className="flex items-center justify-between pl-12 pr-4 py-2 bg-card/10 border-t border-border/5 gap-3"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <AccountAvatar email={conn.account_email} avatar={conn.account_avatar} color={provider.color} />
                                      <div className="min-w-0">
                                        <p className="text-[11px] text-foreground/90 truncate max-w-[200px]">
                                          {conn.account_email || "Account"}
                                        </p>
                                        <p className="text-[10px] text-red-400/80 truncate max-w-[260px]" title={conn.error_message || ""}>
                                          {conn.error_message || "Connection failed"}
                                        </p>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-6 text-[10px] gap-1 border-destructive/30 text-destructive"
                                        onClick={() => handleConnect(svc.id, provider, conn.id)}
                                        disabled={actionLoading === conn.id}
                                      >
                                        <RefreshCw className="size-2.5" />
                                        Re-auth
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 text-[10px] text-muted-foreground hover:text-destructive gap-1"
                                        onClick={() => setDisconnectConfirm({
                                          connectionId: conn.id,
                                          isBulk: false,
                                          providerName: provider.name,
                                        })}
                                        disabled={actionLoading === conn.id}
                                      >
                                        <Unplug className="size-2.5" />
                                        Remove
                                      </Button>
                                    </div>
                                  </div>
                                ))}
                              </motion.div>
                            )
                          })}
                        </div>

                        {/* Credentials footer */}
                        {needsCreds && (
                          <div className="px-4 py-2 border-t border-border/10 bg-card/20 flex items-center justify-between">
                            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                              {hasCreds ? "API keys configured" : "API keys required"}
                            </span>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 text-[10px] gap-1"
                              onClick={() => {
                                const cred = credentials[provider.id]
                                setCredModal({
                                  providerId: provider.id,
                                  providerName: provider.name,
                                  client_id: cred?.client_id || "",
                                  client_secret: "",
                                  site_url: "",
                                  show_secret: false,
                                })
                              }}
                            >
                              <Settings2 className="size-3" />
                              {hasCreds ? "Update keys" : "Set up keys"}
                            </Button>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </Card>
            </motion.div>
          )
        })}
        </AnimatePresence>
      </div>

      {/* ── Credential Modal ── */}
      <Dialog open={!!credModal} onOpenChange={(open) => { if (!open) setCredModal(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{credModal?.providerName || ""} Credentials</DialogTitle>
            <DialogDescription>
              {credModal && INSTRUCTIONS[credModal.providerId]?.title ? (
                <span>Configure your {INSTRUCTIONS[credModal.providerId].title}</span>
              ) : (
                <span>Enter your API credentials</span>
              )}
            </DialogDescription>
          </DialogHeader>

          {credModal && (
            <div className="space-y-4">
              {/* Instructions */}
              <div className="bg-card/20 rounded-lg p-3 space-y-1.5">
                {INSTRUCTIONS[credModal.providerId]?.steps.map((step, i) => (
                  <p key={i} className="text-[11px] text-muted-foreground flex gap-1.5">
                    <span className="text-primary/60 shrink-0 mt-px">{i + 1}.</span>
                    <span>{step.replace(/\{origin\}/g, origin)}</span>
                  </p>
                ))}
                {INSTRUCTIONS[credModal.providerId]?.links && (
                  <div className="flex flex-wrap gap-2 pt-2 mt-2 border-t border-border/10">
                    {Object.entries(INSTRUCTIONS[credModal.providerId].links).map(([label, url]) => (
                      <a
                        key={label}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] text-primary/70 hover:text-primary inline-flex items-center gap-1"
                      >
                        <ExternalLink className="size-2.5" />
                        {label}
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* Input fields */}
              <div className="space-y-3">
                {NEEDS_SITE_URL.has(credModal.providerId) && (
                  <div>
                    <label className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1 block">
                      Site URL
                    </label>
                    <Input
                      placeholder="https://cloud.example.com"
                      className="h-9 text-xs"
                      value={credModal.site_url}
                      onChange={(e) =>
                        setCredModal({ ...credModal, site_url: e.target.value })
                      }
                    />
                  </div>
                )}
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1 block">
                    Client ID
                  </label>
                  <Input
                    placeholder="Client ID"
                    className="h-9 text-xs"
                    value={credModal.client_id}
                    onChange={(e) =>
                      setCredModal({ ...credModal, client_id: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1 block">
                    Client Secret
                  </label>
                  <div className="relative">
                    <Input
                      placeholder="Client Secret"
                      className="h-9 text-xs pr-8"
                      type={credModal.show_secret ? "text" : "password"}
                      value={credModal.client_secret}
                      onChange={(e) =>
                        setCredModal({ ...credModal, client_secret: e.target.value })
                      }
                    />
                    <button
                      type="button"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        setCredModal({ ...credModal, show_secret: !credModal.show_secret })
                      }
                    >
                      {credModal.show_secret ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCredModal(null)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={handleSaveCredentials}
                  disabled={actionLoading === `creds-${credModal.providerId}` || !credModal.client_id}
                >
                  {actionLoading === `creds-${credModal.providerId}` ? "Saving..." : "Save & Connect"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Disconnect confirmation ── */}
      <Dialog open={!!disconnectConfirm} onOpenChange={(open) => { if (!open) setDisconnectConfirm(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Disconnect</DialogTitle>
            <DialogDescription>
              {disconnectConfirm?.isBulk
                ? "This connection is part of a bulk group. Disconnecting it will disconnect ALL linked services under this provider."
                : `Disconnect this service from ${disconnectConfirm?.providerName || "the agent"}?`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setDisconnectConfirm(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => disconnectConfirm && handleDisconnect(disconnectConfirm.connectionId)}
            >
              Disconnect
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Toast ── */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.95 }}
            className={`fixed bottom-6 right-6 z-50 glass-heavy rounded-xl px-4 py-3 shadow-lg border max-w-sm ${
              toast.type === "success"
                ? "border-primary/30"
                : "border-destructive/30"
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === "success" ? (
                <Check className="size-4 text-primary" />
              ) : (
                <AlertCircle className="size-4 text-destructive" />
              )}
              <p className="text-sm">{toast.message}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
