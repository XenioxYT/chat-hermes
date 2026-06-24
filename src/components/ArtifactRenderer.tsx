import { memo, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, Check, Code2, Copy, Maximize2, PanelRightOpen, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

type ArtifactKind = "react" | "html"

interface ArtifactRendererProps {
  code: string
  language: string
  onSidebar?: (code: string, language: string) => void
}

function safeScriptLiteral(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c")
}

function normalizeArtifactKind(language: string): ArtifactKind {
  const normalized = language.toLowerCase().replace(/:/g, "-")
  if (normalized.includes("html")) return "html"
  return "react"
}

/**
 * Design tokens mirrored from the host app (src/index.css). Keeping these in
 * sync means artifacts rendered inside the sandbox iframe look identical to the
 * shadcn UI used everywhere else — same colours, radius, fonts — in both light
 * and dark mode.
 */
function themeTokens(theme: "light" | "dark"): string {
  if (theme === "dark") {
    return `
      color-scheme: dark;
      --background: oklch(0.08 0 0);
      --foreground: oklch(0.9551 0 0);
      --card: oklch(0.13 0.005 200);
      --card-foreground: oklch(0.9551 0 0);
      --popover: oklch(0.18 0.006 200);
      --popover-foreground: oklch(0.9551 0 0);
      --primary: oklch(0.8833 0.2282 147.0345);
      --primary-foreground: oklch(0 0 0);
      --secondary: oklch(0.22 0.004 200);
      --secondary-foreground: oklch(0.9551 0 0);
      --muted: oklch(0.22 0.004 200);
      --muted-foreground: oklch(0.60 0 0);
      --accent: oklch(0.3216 0.0929 146.2133);
      --accent-foreground: oklch(0.9970 0 0);
      --border: oklch(0.26 0.006 200);
      --input: oklch(0.22 0.004 200);
      --ring: oklch(0.8833 0.2282 147.0345);
      --destructive: oklch(0.7859 0.1660 341.3487);
      --destructive-foreground: oklch(1 0 0);
    `
  }
  return `
    color-scheme: light;
    --background: oklch(0.9940 0 0);
    --foreground: oklch(0 0 0);
    --card: oklch(1 0 0);
    --card-foreground: oklch(0 0 0);
    --popover: oklch(0.9911 0 0);
    --popover-foreground: oklch(0 0 0);
    --primary: oklch(0.8833 0.2282 147.0345);
    --primary-foreground: oklch(0 0 0);
    --secondary: oklch(0.9702 0 0);
    --secondary-foreground: oklch(0.1344 0 0);
    --muted: oklch(0.9702 0 0);
    --muted-foreground: oklch(0.4386 0 0);
    --accent: oklch(0.9962 0.0058 153.7789);
    --accent-foreground: oklch(0.6712 0.2168 144.1256);
    --border: oklch(0.9180 0 0);
    --input: oklch(0.9401 0 0);
    --ring: oklch(0.8833 0.2282 147.0345);
    --destructive: oklch(0.7106 0.2415 342.3498);
    --destructive-foreground: oklch(1 0 0);
  `
}

function artifactStyles(theme: "light" | "dark"): string {
  return `
    :root {
      ${themeTokens(theme)}
      --radius: 0.9rem;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: transparent;
      color: var(--foreground);
      font-size: 14px;
      line-height: 1.55;
    }
    #root { min-height: 120px; padding: 16px; }
    h1, h2, h3, h4 { color: var(--foreground); line-height: 1.25; }
    p { color: var(--foreground); }
    small, .muted { color: var(--muted-foreground); }
    a { color: var(--accent-foreground); }
    button, input, textarea, select { font: inherit; }
    ::selection { background: color-mix(in oklch, var(--primary) 28%, transparent); }
    .artifact-error {
      border: 1px solid color-mix(in oklch, var(--destructive) 35%, transparent);
      border-radius: var(--radius);
      color: var(--destructive);
      background: color-mix(in oklch, var(--destructive) 8%, transparent);
      padding: 12px;
      white-space: pre-wrap;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      line-height: 1.55;
    }
    .artifact-card {
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--card);
      color: var(--card-foreground);
      box-shadow: 0 1px 2px color-mix(in oklch, black 6%, transparent);
    }
    .artifact-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 36px;
      border: 1px solid transparent;
      border-radius: calc(var(--radius) - 0.45rem);
      padding: 0 14px;
      background: var(--primary);
      color: var(--primary-foreground);
      cursor: pointer;
      font-size: 13px;
      font-weight: 600;
      transition: filter 120ms ease, transform 80ms ease, background 120ms ease;
    }
    .artifact-button:hover { filter: brightness(0.96); }
    .artifact-button:active { transform: translateY(1px); }
    .artifact-button:focus-visible {
      outline: none;
      box-shadow: 0 0 0 3px color-mix(in oklch, var(--ring) 35%, transparent);
    }
    .artifact-button.secondary {
      border-color: transparent;
      background: var(--secondary);
      color: var(--secondary-foreground);
    }
    .artifact-button.outline {
      border-color: var(--border);
      background: transparent;
      color: var(--foreground);
    }
    .artifact-button.outline:hover { background: var(--accent); color: var(--accent-foreground); filter: none; }
    .artifact-button.ghost {
      border-color: transparent;
      background: transparent;
      color: var(--foreground);
    }
    .artifact-button.ghost:hover { background: var(--accent); color: var(--accent-foreground); filter: none; }
    .artifact-button.destructive {
      background: var(--destructive);
      color: var(--destructive-foreground);
    }
    .artifact-input {
      height: 36px;
      width: 100%;
      border: 1px solid var(--input);
      border-radius: calc(var(--radius) - 0.45rem);
      background: var(--card);
      color: var(--foreground);
      padding: 0 10px;
      outline: none;
      transition: border-color 120ms ease, box-shadow 120ms ease;
    }
    .artifact-input::placeholder { color: var(--muted-foreground); }
    .artifact-input:focus {
      border-color: var(--ring);
      box-shadow: 0 0 0 3px color-mix(in oklch, var(--ring) 22%, transparent);
    }
  `
}

function buildSharedRuntimeScript(targetOrigin: string): string {
  return `
    const TARGET_ORIGIN = ${safeScriptLiteral(targetOrigin)};
    function postHeight() {
      const height = Math.max(
        document.documentElement.scrollHeight,
        document.body ? document.body.scrollHeight : 0,
        160
      );
      window.parent.postMessage({ type: "hermes-artifact-height", height }, TARGET_ORIGIN);
    }
    function showError(error) {
      const root = document.getElementById("root");
      if (!root) return;
      root.innerHTML = "";
      const box = document.createElement("pre");
      box.className = "artifact-error";
      box.textContent = error && error.stack ? error.stack : String(error);
      root.appendChild(box);
      postHeight();
    }
    window.addEventListener("error", (event) => showError(event.error || event.message));
    window.addEventListener("unhandledrejection", (event) => showError(event.reason));
    window.addEventListener("load", () => {
      postHeight();
      setTimeout(postHeight, 100);
      setTimeout(postHeight, 350);
    });
    new ResizeObserver(postHeight).observe(document.documentElement);
    new MutationObserver(postHeight).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true
    });
  `
}

function buildShadcnRuntime(): string {
  return `
    function cx() {
      return Array.from(arguments).filter(Boolean).join(" ");
    }
    function makeIcon(name) {
      return function Icon(props) {
        props = props || {};
        return React.createElement("span", {
          ...props,
          title: props.title || name,
          "aria-hidden": props["aria-hidden"] ?? true,
          style: {
            display: "inline-flex",
            width: props.size || "1em",
            height: props.size || "1em",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "999px",
            background: "currentColor",
            opacity: 0.72,
            ...props.style
          }
        });
      };
    }
    const Icons = new Proxy({}, { get: (_target, name) => makeIcon(String(name)) });
    function Button(props) {
      const { className, variant, size, children, ...rest } = props || {};
      var variantClass = "";
      if (variant === "secondary") variantClass = "secondary";
      else if (variant === "outline") variantClass = "outline";
      else if (variant === "ghost" || variant === "link") variantClass = "ghost";
      else if (variant === "destructive") variantClass = "destructive";
      return React.createElement("button", {
        className: cx("artifact-button", variantClass, className),
        ...rest
      }, children);
    }
    function Card(props) {
      const { className, children, ...rest } = props || {};
      return React.createElement("div", { className: cx("artifact-card", className), ...rest }, children);
    }
    function CardHeader(props) {
      const { className, children, ...rest } = props || {};
      return React.createElement("div", { className: cx("p-4", className), style: { padding: 16, borderBottom: "1px solid var(--border)", ...(props && props.style) }, ...rest }, children);
    }
    function CardTitle(props) {
      const { className, children, ...rest } = props || {};
      return React.createElement("div", { className, style: { fontSize: 16, fontWeight: 700, lineHeight: 1.2, ...(props && props.style) }, ...rest }, children);
    }
    function CardDescription(props) {
      const { className, children, ...rest } = props || {};
      return React.createElement("p", { className, style: { margin: "6px 0 0", color: "var(--muted-foreground)", fontSize: 13, ...(props && props.style) }, ...rest }, children);
    }
    function CardContent(props) {
      const { className, children, ...rest } = props || {};
      return React.createElement("div", { className, style: { padding: 16, ...(props && props.style) }, ...rest }, children);
    }
    function Badge(props) {
      const { className, variant, children, ...rest } = props || {};
      var bg = "var(--primary)", fg = "var(--primary-foreground)", bd = "transparent";
      if (variant === "secondary") { bg = "var(--secondary)"; fg = "var(--secondary-foreground)"; }
      else if (variant === "outline") { bg = "transparent"; fg = "var(--foreground)"; bd = "var(--border)"; }
      else if (variant === "destructive") { bg = "var(--destructive)"; fg = "var(--destructive-foreground)"; }
      return React.createElement("span", {
        className,
        style: {
          display: "inline-flex",
          alignItems: "center",
          border: "1px solid " + bd,
          borderRadius: 999,
          padding: "2px 9px",
          fontSize: 12,
          fontWeight: 600,
          background: bg,
          color: fg,
          ...(props && props.style)
        },
        ...rest
      }, children);
    }
    function Input(props) {
      const { className, ...rest } = props || {};
      return React.createElement("input", { className: cx("artifact-input", className), ...rest });
    }
    function Textarea(props) {
      const { className, ...rest } = props || {};
      return React.createElement("textarea", { className: cx("artifact-input", className), style: { minHeight: 88, paddingTop: 8, ...(props && props.style) }, ...rest });
    }
    function Tabs(props) {
      const { children, defaultValue } = props || {};
      const [value, setValue] = React.useState(defaultValue || "");
      return React.createElement(TabsContext.Provider, { value: { value, setValue } }, children);
    }
    const TabsContext = React.createContext({ value: "", setValue: function() {} });
    function TabsList(props) {
      const { className, children, ...rest } = props || {};
      return React.createElement("div", {
        className,
        style: { display: "inline-flex", gap: 4, padding: 4, borderRadius: 12, background: "var(--muted)", ...(props && props.style) },
        ...rest
      }, children);
    }
    function TabsTrigger(props) {
      const ctx = React.useContext(TabsContext);
      const { value, className, children, ...rest } = props || {};
      const active = ctx.value === value;
      return React.createElement("button", {
        className,
        onClick: () => ctx.setValue(value),
        style: {
          border: 0,
          borderRadius: 8,
          padding: "6px 10px",
          background: active ? "var(--card)" : "transparent",
          color: active ? "var(--foreground)" : "var(--muted-foreground)",
          cursor: "pointer",
          ...(props && props.style)
        },
        ...rest
      }, children);
    }
    function TabsContent(props) {
      const ctx = React.useContext(TabsContext);
      const { value, children, ...rest } = props || {};
      if (ctx.value !== value) return null;
      return React.createElement("div", rest, children);
    }
    const Shadcn = {
      Button,
      Card,
      CardHeader,
      CardTitle,
      CardDescription,
      CardContent,
      Badge,
      Input,
      Textarea,
      Tabs,
      TabsList,
      TabsTrigger,
      TabsContent
    };
  `
}

function buildReactSrcdoc(code: string, targetOrigin: string, theme: "light" | "dark"): string {
  const source = safeScriptLiteral(code)

  return `<!doctype html>
<html${theme === "dark" ? ' class="dark"' : ""}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>${artifactStyles(theme)}</style>
</head>
<body>
  <div id="root">Loading artifact...</div>
  <script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <script src="https://unpkg.com/recharts/umd/Recharts.min.js"></script>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js"></script>
  <script>
    ${buildSharedRuntimeScript(targetOrigin)}
    const SOURCE = ${source};
    ${buildShadcnRuntime()}

    function normalizeReactSource(input) {
      let componentName = "Artifact";
      let src = String(input || "");

      src = src.replace(/import\\s+React\\s*,?\\s*(?:\\{[^}]*\\})?\\s*from\\s*["']react["'];?/g, "");
      src = src.replace(/import\\s+\\{([^}]+)\\}\\s+from\\s*["']react["'];?/g, "");
      src = src.replace(/import\\s+\\{([^}]+)\\}\\s+from\\s*["']recharts["'];?/g, "var {$1} = window.Recharts || {};");
      src = src.replace(/import\\s+\\*\\s+as\\s+d3\\s+from\\s*["']d3["'];?/g, "var d3 = window.d3;");
      src = src.replace(/import\\s+\\{([^}]+)\\}\\s+from\\s*["'](?:@\\/components\\/ui\\/[\\w-]+|shadcn|@hermes\\/ui)["'];?/g, "var {$1} = Shadcn;");
      src = src.replace(/import\\s+\\{([^}]+)\\}\\s+from\\s*["']lucide-react["'];?/g, "var {$1} = Icons;");
      src = src.replace(/import\\s+[^;]+;?/g, "");

      const namedDefault = src.match(/export\\s+default\\s+function\\s+([A-Za-z_$][\\w$]*)/);
      if (namedDefault) {
        componentName = namedDefault[1];
        src = src.replace(/export\\s+default\\s+function\\s+([A-Za-z_$][\\w$]*)/, "function $1");
      } else if (/export\\s+default\\s+function\\s*\\(/.test(src)) {
        src = src.replace(/export\\s+default\\s+function\\s*\\(/, "function Artifact(");
      } else {
        const identifierDefault = src.match(/export\\s+default\\s+([A-Za-z_$][\\w$]*)\\s*;?/);
        if (identifierDefault) {
          componentName = identifierDefault[1];
          src = src.replace(/export\\s+default\\s+[A-Za-z_$][\\w$]*\\s*;?/, "");
        } else if (/export\\s+default\\s*\\(/.test(src)) {
          src = src.replace(/export\\s+default\\s*\\(/, "const Artifact = (");
        } else if (/export\\s+default\\s*/.test(src)) {
          src = src.replace(/export\\s+default\\s*/, "const Artifact = ");
        }
      }

      if (componentName === "Artifact" && !/(function|const|let|var)\\s+Artifact\\b/.test(src)) {
        const functionCandidates = Array.from(src.matchAll(/function\\s+([A-Z][A-Za-z0-9_$]*)\\s*\\(/g)).map(match => match[1]);
        const constCandidates = Array.from(src.matchAll(/(?:const|let|var)\\s+([A-Z][A-Za-z0-9_$]*)\\s*=/g)).map(match => match[1]);
        const candidates = functionCandidates.concat(constCandidates);
        if (candidates.length) componentName = candidates[candidates.length - 1];
      }

      const prelude = [
        "var { useState, useEffect, useMemo, useRef, useCallback, Fragment } = React;",
        "var Recharts = window.Recharts || {};",
        "var d3 = window.d3;"
      ].join("\\n");

      return { code: prelude + "\\n" + src, componentName };
    }

    function render() {
      try {
        if (!window.React || !window.ReactDOM || !window.Babel) {
          throw new Error("Artifact runtime failed to load.");
        }
        const normalized = normalizeReactSource(SOURCE);
        const transformed = Babel.transform(normalized.code, {
          presets: ["react", "typescript"],
          filename: "artifact.tsx"
        }).code;
        const Component = new Function(
          "React",
          "ReactDOM",
          "Recharts",
          "d3",
          "Shadcn",
          "Icons",
          transformed + "\\nreturn " + normalized.componentName + ";"
        )(window.React, window.ReactDOM, window.Recharts || {}, window.d3, Shadcn, Icons);
        const mount = document.getElementById("root");
        if (ReactDOM.createRoot) {
          ReactDOM.createRoot(mount).render(React.createElement(Component));
        } else {
          ReactDOM.render(React.createElement(Component), mount);
        }
        setTimeout(postHeight, 50);
        setTimeout(postHeight, 250);
      } catch (error) {
        showError(error);
      }
    }
    window.addEventListener("load", render);
  </script>
</body>
</html>`
}

function buildHtmlSrcdoc(code: string, targetOrigin: string, theme: "light" | "dark"): string {
  const helperScript = `<script>${buildSharedRuntimeScript(targetOrigin)}<\/script>`

  if (/<html[\s>]/i.test(code)) {
    if (/<\/head>/i.test(code)) {
      code = code.replace(/<\/head>/i, `<style>${artifactStyles(theme)}</style></head>`)
    }
    return code.replace(/<\/body>/i, `${helperScript}</body>`)
  }

  return `<!doctype html>
<html${theme === "dark" ? ' class="dark"' : ""}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>${artifactStyles(theme)}</style>
</head>
<body>
${code}
${helperScript}
</body>
</html>`
}

function ArtifactRenderer({ code, language, onSidebar }: ArtifactRendererProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(360)
  const [copied, setCopied] = useState(false)
  const [readyCode, setReadyCode] = useState("")
  const [isPreparing, setIsPreparing] = useState(true)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const targetOrigin = typeof window === "undefined" ? "*" : window.location.origin
  const kind = normalizeArtifactKind(language)
  const label = kind === "html" ? "HTML artifact" : "React artifact"

  // Mirror the host app's light/dark theme inside the sandbox so artifacts use
  // the same shadcn tokens. Track <html class="dark"> changes live.
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark")
      ? "dark"
      : "light",
  )
  useEffect(() => {
    if (typeof document === "undefined") return
    const root = document.documentElement
    const update = () =>
      setTheme(root.classList.contains("dark") ? "dark" : "light")
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setIsPreparing(true)
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
    settleTimerRef.current = setTimeout(() => {
      setReadyCode(code)
      setIsPreparing(false)
    }, 180)
    return () => {
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
    }
  }, [code])

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return
      if (event.data?.type === "hermes-artifact-height") {
        setHeight(Math.min(Math.max(Number(event.data.height) || 360, 180), 960))
      }
    }

    window.addEventListener("message", handleMessage)
    return () => window.removeEventListener("message", handleMessage)
  }, [])

  const srcDoc = useMemo(
    () => kind === "html"
      ? buildHtmlSrcdoc(readyCode, targetOrigin, theme)
      : buildReactSrcdoc(readyCode, targetOrigin, theme),
    [readyCode, kind, targetOrigin, theme],
  )

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Card className="my-4 overflow-hidden border-border/70 bg-card shadow-sm">
      <CardHeader className="flex-row items-center justify-between space-y-0 border-b border-border/70 bg-muted/20 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-md bg-primary/15 text-primary">
            <Play className="size-4" />
          </div>
          <div>
            <CardTitle className="text-sm">Interactive artifact</CardTitle>
            <p className="text-xs text-muted-foreground">
              {isPreparing ? "Preparing sandbox..." : `${label} with shadcn-style components`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={handleCopy} title="Copy artifact source">
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => iframeRef.current?.requestFullscreen?.()} title="Fullscreen preview">
            <Maximize2 className="size-4" />
          </Button>
          {onSidebar && (
            <Button variant="ghost" size="icon-sm" onClick={() => onSidebar(code, language)} title="Open in sidebar">
              <PanelRightOpen className="size-4" />
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {isPreparing ? (
          <div className="flex flex-col gap-3 p-4">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-28 w-full rounded-lg" />
          </div>
        ) : (
          <Tabs defaultValue="preview" className="w-full">
            <div className="flex items-center justify-between border-b border-border/70 px-3 py-2">
              <TabsList className="h-8">
                <TabsTrigger value="preview" className="h-6 text-xs">Preview</TabsTrigger>
                <TabsTrigger value="source" className="h-6 text-xs">Source</TabsTrigger>
              </TabsList>
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <Code2 className="size-3" />
                {label}
              </div>
            </div>
            <TabsContent value="preview" className="m-0">
              <iframe
                ref={iframeRef}
                title="Hermes interactive artifact"
                className="artifact-frame w-full bg-background"
                sandbox="allow-scripts"
                allow="clipboard-write *; fullscreen *"
                srcDoc={srcDoc}
                style={{ height }}
              />
            </TabsContent>
            <TabsContent value="source" className="m-0">
              <pre className="max-h-[520px] overflow-auto bg-muted/20 p-4 text-xs leading-5">
                <code>{code}</code>
              </pre>
            </TabsContent>
          </Tabs>
        )}
      </CardContent>
    </Card>
  )
}

export default memo(ArtifactRenderer)
