import { useEffect, useState, type ReactNode } from "react"
import { Fingerprint, LayoutGrid, LockKeyhole, Mic, Volume2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { nativeBridge, nativeCapabilities, type NativeCapabilities } from "@/lib/native"

function CapabilityRow({
  icon: Icon,
  title,
  description,
  enabled,
  control,
}: {
  icon: typeof Mic
  title: string
  description: string
  enabled: boolean
  control?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-border/40 bg-card/30 px-4 py-3">
      <div className="flex min-w-0 items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-accent-text" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground/70">{description}</p>
        </div>
      </div>
      {control || <span className="shrink-0 text-[10px] text-muted-foreground/60">{enabled ? "Available" : "Unavailable"}</span>}
    </div>
  )
}

export default function MobileFeaturesTab() {
  const [capabilities, setCapabilities] = useState<NativeCapabilities>({})
  const [biometricEnabled, setBiometricEnabled] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const refresh = () => {
      const caps = nativeCapabilities()
      setCapabilities(caps)
      setBiometricEnabled(Boolean(nativeBridge()?.isBiometricLockEnabled?.()))
    }
    refresh()
    window.addEventListener("hermes:native-capabilities", refresh)
    window.addEventListener("hermes:native-biometric-state", refresh)
    return () => {
      window.removeEventListener("hermes:native-capabilities", refresh)
      window.removeEventListener("hermes:native-biometric-state", refresh)
    }
  }, [])

  const toggleBiometric = () => {
    const bridge = nativeBridge()
    if (!bridge?.setBiometricLockEnabled) return
    setError(null)
    const next = !biometricEnabled
    const accepted = bridge.setBiometricLockEnabled(next)
    if (!accepted) {
      setError("Biometric or device-credential authentication is not available on this device.")
      return
    }
    setBiometricEnabled(next)
  }

  const isNative = Boolean(nativeBridge())

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-foreground">Mobile features</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground/70">
          Native features are available in the Hermes Android app. Voice input and read-aloud stay hidden in ordinary browsers.
        </p>
      </div>

      <div className="space-y-2">
        <CapabilityRow
          icon={Mic}
          title="Voice input"
          description="Dictate a message from the composer using the device speech recogniser."
          enabled={Boolean(capabilities.voiceInput)}
        />
        <CapabilityRow
          icon={Volume2}
          title="Read aloud"
          description="Read an assistant response through Android text-to-speech. Use the speaker action on a message."
          enabled={Boolean(capabilities.readAloud)}
        />
        <CapabilityRow
          icon={LayoutGrid}
          title="Launcher widget"
          description="Add the Hermes widget to your home screen for one-tap access to a new chat."
          enabled={Boolean(capabilities.widget)}
        />
        <CapabilityRow
          icon={Fingerprint}
          title="Biometric lock"
          description="Hide the chat until fingerprint, face or device credentials unlock the app."
          enabled={Boolean(capabilities.biometricLock)}
          control={
            <Button
              variant={biometricEnabled ? "default" : "outline"}
              size="sm"
              onClick={toggleBiometric}
              disabled={!isNative || !capabilities.biometricLock}
              title={!isNative ? "Open this setting in the Android app" : undefined}
            >
              <LockKeyhole className="mr-1.5 size-3.5" />
              {biometricEnabled ? "Enabled" : "Enable"}
            </Button>
          }
        />
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}
      {!isNative && (
        <p className="rounded-lg border border-border/40 bg-muted/20 px-3 py-2 text-xs text-muted-foreground/70">
          Open Settings in the Android app to enable biometric lock. The web version will continue to work normally.
        </p>
      )}
    </div>
  )
}
