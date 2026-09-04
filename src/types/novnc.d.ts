declare module "@novnc/novnc" {
  interface RfbEventDetail {
    text?: string
    name?: string
    clean?: boolean
    reason?: string
    types?: string[]
  }

  export default class RFB {
    constructor(
      target: HTMLElement,
      url: string,
      options?: {
        shared?: boolean
        credentials?: Record<string, string>
        wsProtocols?: string[]
      },
    )

    scaleViewport: boolean
    clipViewport: boolean
    dragViewport: boolean
    resizeSession: boolean
    showDotCursor: boolean
    viewOnly: boolean

    addEventListener(
      type: string,
      listener: (event: Event & { detail?: RfbEventDetail }) => void,
    ): void
    removeEventListener(
      type: string,
      listener: (event: Event & { detail?: RfbEventDetail }) => void,
    ): void
    disconnect(): void
    focus(options?: FocusOptions): void
    blur(): void
    sendCredentials(credentials: Record<string, string>): void
    sendCtrlAltDel(): void
    sendKey(keysym: number, code?: string, down?: boolean): void
    clipboardPasteFrom(text: string): void
  }
}
