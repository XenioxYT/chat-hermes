import { useState, useEffect } from "react"
import { Check, Palette, ExternalLink } from "lucide-react"
import { Card } from "../ui/card"
import { Button } from "../ui/button"
import { Badge } from "../ui/badge"
import { fetchUserSettings, saveUserSettings } from "../../api/client"

const ACCENT_PRESETS = [
  { name: "Green",   oklch: "0.8833 0.2282 147.0345" },
  { name: "Teal",    oklch: "0.85 0.18 180" },
  { name: "Blue",    oklch: "0.75 0.18 240" },
  { name: "Purple",  oklch: "0.75 0.18 280" },
  { name: "Pink",    oklch: "0.80 0.18 330" },
  { name: "Red",     oklch: "0.78 0.18 0" },
  { name: "Orange",  oklch: "0.82 0.20 30" },
  { name: "Amber",   oklch: "0.85 0.18 60" },
]

const ACCENT_VARS = [
  "--primary", "--ring", "--sidebar-primary", "--sidebar-ring", "--chart-1",
]

function applyAccent(oklch: string) {
  ACCENT_VARS.forEach((v) =>
    document.documentElement.style.setProperty(v, `oklch(${oklch})`),
  )
}

function resetAccent() {
  // Remove the inline styles so the CSS falls back to the stylesheet defaults
  ACCENT_VARS.forEach((v) =>
    document.documentElement.style.removeProperty(v),
  )
}

interface AppearanceTabProps {
  onClose: () => void
}

export default function AppearanceTab({ onClose }: AppearanceTabProps) {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    return (localStorage.getItem("webchat_theme") as "dark" | "light") || "dark"
  })
  const [currentAccent, setCurrentAccent] = useState("")
  const [saving, setSaving] = useState(false)

  // Load saved settings on mount
  useEffect(() => {
    fetchUserSettings()
      .then((s) => {
        if (s.accent_color) {
          setCurrentAccent(s.accent_color)
          applyAccent(s.accent_color)
        }
        if (s.theme) {
          setTheme(s.theme)
        }
      })
      .catch(() => {
        // No saved settings — use defaults
      })
  }, [])

  const handleAccentChange = (oklch: string) => {
    setCurrentAccent(oklch)
    applyAccent(oklch)
    setSaving(true)
    saveUserSettings({ accent_color: oklch }).finally(() => setSaving(false))
  }

  const handleThemeChange = (t: "dark" | "light") => {
    setTheme(t)
    document.documentElement.classList.toggle("dark", t === "dark")
    localStorage.setItem("webchat_theme", t)
    saveUserSettings({ theme: t }).catch(() => {})
  }

  return (
    <div className="space-y-8 max-w-xl">
      {/* Theme */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Palette className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Theme</p>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Choose between dark and light mode.
        </p>
        <div className="flex gap-2">
          <button
            onClick={() => handleThemeChange("dark")}
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm transition-all ${
              theme === "dark"
                ? "border-primary/40 bg-primary/8 text-foreground"
                : "border-border/30 text-muted-foreground hover:border-border/50"
            }`}
          >
            <div className="size-4 rounded-full bg-foreground" />
            Dark
            {theme === "dark" && <Check className="size-3.5 text-primary" />}
          </button>
          <button
            onClick={() => handleThemeChange("light")}
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm transition-all ${
              theme === "light"
                ? "border-primary/40 bg-primary/8 text-foreground"
                : "border-border/30 text-muted-foreground hover:border-border/50"
            }`}
          >
            <div className="size-4 rounded-full border border-border bg-white" />
            Light
            {theme === "light" && <Check className="size-3.5 text-primary" />}
          </button>
        </div>
      </div>

      {/* Accent colour */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Palette className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Accent Colour</p>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Changes the primary colour across buttons, badges, highlights, and borders.
        </p>
        <div className="grid grid-cols-4 gap-3">
          {ACCENT_PRESETS.map((preset) => {
            const isActive = currentAccent === preset.oklch
            return (
              <button
                key={preset.name}
                onClick={() => handleAccentChange(preset.oklch)}
                className={`group flex flex-col items-center gap-1.5 rounded-xl border p-3 transition-all ${
                  isActive
                    ? "border-primary/40 bg-primary/8"
                    : "border-border/20 hover:border-border/40 hover:bg-card/50"
                }`}
              >
                <div
                  className="size-8 rounded-full transition-transform group-hover:scale-110"
                  style={{ background: `oklch(${preset.oklch})` }}
                />
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {preset.name}
                </span>
              </button>
            )
          })}
        </div>
        {saving && (
          <p className="text-[10px] text-muted-foreground mt-2">Saving...</p>
        )}
      </div>

      {/* Preview */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <Palette className="size-4 text-muted-foreground" />
          <p className="text-sm font-semibold">Preview</p>
        </div>
        <Card className="glass p-4 space-y-3">
          <p className="text-xs text-muted-foreground">
            How the accent colour appears in the UI:
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1">
              <Check className="size-3.5" />
              Primary Button
            </Button>
            <Button size="sm" variant="outline" className="gap-1">
              <ExternalLink className="size-3.5" />
              Secondary
            </Button>
            <Badge variant="default">Connected</Badge>
            <Badge variant="outline">Available</Badge>
          </div>
          <div className="h-1 rounded-full bg-primary/20" />
          <div className="flex gap-2">
            <div className="h-8 w-16 rounded-lg bg-primary/10 border border-primary/30" />
            <div className="h-8 w-24 rounded-lg bg-primary/8 border border-primary/20" />
            <div className="h-8 w-20 rounded-lg bg-primary/5 border border-primary/10" />
          </div>
        </Card>
      </div>
    </div>
  )
}
