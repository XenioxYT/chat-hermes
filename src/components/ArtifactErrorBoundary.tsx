import { Component, type ErrorInfo, type ReactNode } from "react"

interface ArtifactErrorBoundaryProps {
  children: ReactNode
  resetKey?: string
}

interface ArtifactErrorBoundaryState {
  error: Error | null
}

/**
 * Keeps a broken lazy-loaded artifact from taking down the whole chat view.
 * The iframe runtime has its own boundary as well, but this catches failures
 * in the host-side player or lazy import before the iframe can be mounted.
 */
export default class ArtifactErrorBoundary extends Component<
  ArtifactErrorBoundaryProps,
  ArtifactErrorBoundaryState
> {
  state: ArtifactErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ArtifactErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // The visible fallback is intentionally enough here. Avoid logging a
    // second noisy stack for an error already contained by the iframe/player.
  }

  componentDidUpdate(previousProps: ArtifactErrorBoundaryProps) {
    if (previousProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null })
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div
          className="m-4 rounded-xl border border-destructive/35 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          <p className="font-medium">The artifact preview could not be loaded.</p>
          <p className="mt-1 text-xs text-destructive/80">
            Open the Source tab to inspect the code, or close this preview and continue chatting.
          </p>
        </div>
      )
    }

    return this.props.children
  }
}
