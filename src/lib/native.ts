export interface NativeCapabilities {
  version?: number
  fileChooser?: boolean
  shareTarget?: boolean
  appLinks?: boolean
  pushActions?: boolean
  voiceInput?: boolean
  readAloud?: boolean
  biometricLock?: boolean
  widget?: boolean
}

export interface HermesNativeBridge {
  getCapabilities?: () => string
  startVoiceInput?: () => boolean
  speak?: (text: string) => void
  stopSpeaking?: () => void
  isBiometricLockEnabled?: () => boolean
  setBiometricLockEnabled?: (enabled: boolean) => boolean
  canUseBiometric?: () => boolean
}

declare global {
  interface Window {
    HermesNative?: HermesNativeBridge
    HermesNativeCapabilities?: NativeCapabilities
  }
}

export function nativeBridge(): HermesNativeBridge | null {
  if (typeof window === "undefined") return null
  return window.HermesNative || null
}

export function nativeCapabilities(): NativeCapabilities {
  if (typeof window === "undefined") return {}
  if (window.HermesNativeCapabilities) return window.HermesNativeCapabilities
  try {
    const raw = window.HermesNative?.getCapabilities?.()
    if (!raw) return {}
    const parsed = JSON.parse(raw) as NativeCapabilities
    window.HermesNativeCapabilities = parsed
    return parsed
  } catch {
    return {}
  }
}

export function dispatchNativeEvent<T>(name: string, detail: T): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<T>(name, { detail }))
}
