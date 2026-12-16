import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react"
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter"
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism"
import { Skeleton } from "@/components/ui/skeleton"

type ArtifactKind = "react" | "html"

interface ArtifactRendererProps {
  code: string
  language: string
  /** Controlled by the host (sidebar header tabs) — the player renders only the active view. */
  view: "preview" | "source"
}

export interface ArtifactRendererHandle {
  requestFullscreen: () => void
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
 * Design tokens mirrored from the host app (src/index.css). Rather than a
 * static copy, tokens are resolved live from the host's computed styles each
 * time the sandbox document is built, so artifacts always match the actual
 * app theme — colours, radius, fonts — in both light and dark mode, and
 * follow any future accent/hue changes automatically.
 */
const HOST_TOKEN_VARS = [
  "--background", "--foreground", "--card", "--card-foreground",
  "--popover", "--popover-foreground", "--primary", "--primary-foreground",
  "--secondary", "--secondary-foreground", "--muted", "--muted-foreground",
  "--accent", "--accent-foreground", "--destructive", "--destructive-foreground",
  "--border", "--input", "--ring", "--radius", "--font-sans", "--font-mono",
] as const

interface ThemeInfo {
  mode: "light" | "dark"
  tokens: Record<string, string>
}

function resolveHostTokens(): Record<string, string> {
  const root = typeof document !== "undefined" ? document.documentElement : null
  if (!root) return {}
  const styles = getComputedStyle(root)
  const out: Record<string, string> = {}
  for (const name of HOST_TOKEN_VARS) {
    const value = styles.getPropertyValue(name).trim()
    if (value) out[name] = value
  }
  return out
}

/** Fallbacks used only when computed-style resolution is unavailable (SSR). */
function fallbackThemeTokens(theme: "light" | "dark"): Record<string, string> {
  const dark = theme === "dark"
  return {
    "--background": dark ? "rgb(2 2 2)" : "rgb(253 253 253)",
    "--foreground": dark ? "rgb(240 240 240)" : "rgb(0 0 0)",
    "--card": dark ? "rgb(6 8 8)" : "rgb(255 255 255)",
    "--card-foreground": dark ? "rgb(240 240 240)" : "rgb(0 0 0)",
    "--popover": dark ? "rgb(15 18 19)" : "rgb(252 252 252)",
    "--popover-foreground": dark ? "rgb(240 240 240)" : "rgb(0 0 0)",
    "--primary": "rgb(35 161 54)",
    "--primary-foreground": "rgb(0 0 0)",
    "--secondary": dark ? "rgb(25 27 27)" : "rgb(245 245 245)",
    "--secondary-foreground": dark ? "rgb(240 240 240)" : "rgb(8 8 8)",
    "--muted": dark ? "rgb(25 27 27)" : "rgb(245 245 245)",
    "--muted-foreground": dark ? "rgb(128 128 128)" : "rgb(82 82 82)",
    "--accent": dark ? "rgb(5 63 18)" : "rgb(251 255 252)",
    "--accent-foreground": dark ? "rgb(254 254 254)" : "rgb(0 141 27)",
    "--destructive": dark ? "rgb(255 139 216)" : "rgb(255 80 202)",
    "--destructive-foreground": "rgb(255 255 255)",
    "--border": dark ? "rgb(33 37 37)" : "rgb(234 234 234)",
    "--input": dark ? "rgb(25 27 27)" : "rgb(235 235 235)",
    "--ring": "rgb(35 161 54)",
    "--radius": "0.9rem",
    "--font-sans": "Inter, ui-sans-serif, system-ui, sans-serif",
    "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  }
}

function currentThemeInfo(): ThemeInfo {
  const mode: "light" | "dark" =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark")
      ? "dark"
      : "light"
  return { mode, tokens: { ...fallbackThemeTokens(mode), ...resolveHostTokens() } }
}

/** CSS block injecting the resolved tokens into the sandbox's :root. */
function themeTokens(themeInfo: ThemeInfo): string {
  const lines = Object.entries(themeInfo.tokens)
    .map(([name, value]) => `${name}: ${value};`)
    .join("\n")
  return `color-scheme: ${themeInfo.mode};\n${lines}`
}

/**
 * Expose the resolved theme to artifact code as window.ARTIFACT_THEME:
 * `{ mode, colors: { primary, background, ... }, vars, radius, fontSans, fontMono }`.
 * The srcdoc is rebuilt on every theme change, so these values stay live.
 */
function buildThemeScript(themeInfo: ThemeInfo): string {
  const colors: Record<string, string> = {}
  const vars: Record<string, string> = {}
  for (const [name, value] of Object.entries(themeInfo.tokens)) {
    vars[name] = value
    if (name.startsWith("--")) {
      colors[name.slice(2).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value
    }
  }
  const payload = {
    mode: themeInfo.mode,
    colors,
    vars,
    radius: themeInfo.tokens["--radius"] || "0.9rem",
    fontSans: themeInfo.tokens["--font-sans"] || "Inter, ui-sans-serif, system-ui, sans-serif",
    fontMono: themeInfo.tokens["--font-mono"] || "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  }
  return `window.ARTIFACT_THEME = ${JSON.stringify(payload)};`
}

function artifactStyles(themeInfo: ThemeInfo): string {
  return `
    :root {
      ${themeTokens(themeInfo)}
      font-family: var(--font-sans, Inter, ui-sans-serif, system-ui, sans-serif);
    }
    * { box-sizing: border-box; }
    html, body, #root {
      width: 100%;
      min-width: 0;
    }
    html, body { min-height: 100%; }
    body {
      margin: 0;
      background: transparent;
      color: var(--foreground);
      font-size: 14px;
      line-height: 1.55;
      overflow-x: auto;
    }
    #root { min-height: 120px; padding: 16px; }
    h1, h2, h3, h4 { color: var(--foreground); line-height: 1.25; }
    p { color: var(--foreground); }
    small, .muted { color: var(--muted-foreground); }
    a { color: var(--accent-foreground); }
    button, input, textarea, select { font: inherit; }
    ::selection { background: color-mix(in srgb, var(--primary) 28%, transparent); }
    .artifact-error {
      border: 1px solid color-mix(in srgb, var(--destructive) 35%, transparent);
      border-radius: var(--radius);
      color: var(--destructive);
      background: color-mix(in srgb, var(--destructive) 8%, transparent);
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
      box-shadow: 0 1px 2px color-mix(in srgb, black 6%, transparent);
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
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 35%, transparent);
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
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 22%, transparent);
    }
    /* Readability guarantee for chart tooltips: Recharts' default tooltip
       renders item text in the series colour (t.color || "#000") and a
       hardcoded #fff background, which goes unreadable when series colours
       are dark or the artifact themes the card. Force semantic tokens so
       tooltip text can never match its background. Artifacts wanting a
       bespoke tooltip should pass content={<CustomTooltip/>}. */
    .recharts-default-tooltip {
      color: var(--foreground) !important;
      background-color: var(--card) !important;
      border: 1px solid var(--border) !important;
      border-radius: calc(var(--radius) - 0.45rem) !important;
    }
    .recharts-tooltip-label,
    .recharts-tooltip-item,
    .recharts-tooltip-item-name,
    .recharts-tooltip-item-separator,
    .recharts-tooltip-item-value,
    .recharts-tooltip-item-unit {
      color: var(--foreground) !important;
    }
    /* Keep Recharts from measuring a zero-width flex child while an artifact
       sidebar is opening. Authors should still give the immediate parent a
       height; this is the sandbox safety net for responsive containers. */
    .recharts-responsive-container {
      min-width: 0 !important;
      min-height: 220px !important;
    }
  `
}

function buildSharedRuntimeScript(targetOrigin: string): string {
  return `
    const TARGET_ORIGIN = ${safeScriptLiteral(targetOrigin)};
    let artifactReactRoot = null;
    let artifactMountNode = null;
    let artifactErrorShown = false;

    function errorText(error) {
      if (!error) return "Unknown artifact error.";
      if (error.stack) return String(error.stack);
      if (error.message) return String(error.message);
      return String(error);
    }

    function postHeight() {
      try {
        const root = document.documentElement;
        const body = document.body;
        const height = Math.max(
          root ? root.scrollHeight : 0,
          body ? body.scrollHeight : 0,
          160
        );
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: "hermes-artifact-height", height }, TARGET_ORIGIN);
        }
      } catch (_) {
        // Height reporting must never become a second artifact failure.
      }
    }

    function showError(error) {
      if (artifactErrorShown) return;
      artifactErrorShown = true;
      try {
        if (artifactReactRoot && typeof artifactReactRoot.unmount === "function") {
          artifactReactRoot.unmount();
        } else if (
          artifactMountNode &&
          window.ReactDOM &&
          typeof window.ReactDOM.unmountComponentAtNode === "function"
        ) {
          window.ReactDOM.unmountComponentAtNode(artifactMountNode);
        }
      } catch (_) {
        // The root may already have failed; clearing the DOM below is enough.
      }
      artifactReactRoot = null;
      artifactMountNode = null;

      const root = document.getElementById("root") || document.body;
      if (!root) return;
      root.replaceChildren();
      const box = document.createElement("pre");
      box.className = "artifact-error";
      box.setAttribute("role", "alert");
      box.textContent = errorText(error).slice(0, 12000);
      root.appendChild(box);
      postHeight();
    }

    window.__hermesArtifactShowError = showError;
    window.__hermesArtifactDependencyError = function(name) {
      const failures = window.__hermesArtifactDependencyFailures || (window.__hermesArtifactDependencyFailures = []);
      failures.push(String(name));
    };
    window.onerror = function(message, source, line, column, error) {
      const detail = String(message || "Script error") + (source ? "\\n" + String(source) : "");
      showError(error || new Error(detail));
      return true;
    };
    window.onunhandledrejection = function(event) {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      showError(event && event.reason);
    };
    window.addEventListener("load", function() {
      postHeight();
      setTimeout(postHeight, 100);
      setTimeout(postHeight, 350);
    });
    if (typeof ResizeObserver === "function") {
      try {
        new ResizeObserver(postHeight).observe(document.documentElement);
      } catch (error) {
        showError(error);
      }
    }
    if (typeof MutationObserver === "function") {
      try {
        new MutationObserver(postHeight).observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true
        });
      } catch (error) {
        showError(error);
      }
    }

    const earlyErrors = window.__hermesArtifactEarlyErrors || [];
    if (earlyErrors.length) {
      setTimeout(function() {
        showError(new Error("Artifact script error:\\n" + earlyErrors.join("\\n")));
      }, 0);
    }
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

function buildArtifactEarlyGuard(): string {
  return `<script>
    window.__hermesArtifactEarlyErrors = window.__hermesArtifactEarlyErrors || [];
    window.__hermesArtifactDependencyFailures = window.__hermesArtifactDependencyFailures || [];
    window.__hermesArtifactDependencyError = function(name) {
      window.__hermesArtifactDependencyFailures.push(String(name));
    };
    window.onerror = function(message, source, line, column, error) {
      const sourceText = String(source || "");
      const details = [String(message || "Script error")];
      if (sourceText) details.push(sourceText + (line ? ":" + line + ":" + (column || 0) : ""));
      if (error && error.stack) details.push(String(error.stack));
      window.__hermesArtifactEarlyErrors.push(details.join("\\n").slice(0, 4000));
      return true;
    };
    window.onunhandledrejection = function(event) {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      const reason = event && event.reason ? String(event.reason.message || event.reason) : "Unknown rejection";
      window.__hermesArtifactEarlyErrors.push(("Unhandled promise rejection: " + reason).slice(0, 4000));
    };
  <\/script>`
}

function buildReactSrcdoc(code: string, targetOrigin: string, themeInfo: ThemeInfo): string {
  const source = safeScriptLiteral(code)

  return `<!doctype html>
<html${themeInfo.mode === "dark" ? ' class="dark"' : ""}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>${artifactStyles(themeInfo)}</style>
</head>
<body>
  ${buildArtifactEarlyGuard()}
  <div id="root">Loading artifact...</div>
  <script crossorigin="anonymous" src="https://unpkg.com/react@18.3.1/umd/react.production.min.js" onerror="window.__hermesArtifactDependencyError('React')"></script>
  <script crossorigin="anonymous" src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js" onerror="window.__hermesArtifactDependencyError('ReactDOM')"></script>
  <script crossorigin="anonymous" src="https://unpkg.com/react-is@18.3.1/umd/react-is.production.min.js" onerror="window.__hermesArtifactDependencyError('ReactIs')"></script>
  <script crossorigin="anonymous" src="https://unpkg.com/@babel/standalone@7.29.8/babel.min.js" onerror="window.__hermesArtifactDependencyError('Babel')"></script>
  <script crossorigin="anonymous" src="https://unpkg.com/recharts@3.8.1/umd/Recharts.js" onerror="window.__hermesArtifactDependencyError('Recharts')"></script>
  <script crossorigin="anonymous" src="https://cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js" onerror="window.__hermesArtifactDependencyError('d3')"></script>
  <script>
    ${buildThemeScript(themeInfo)}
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
      // Fail clearly on imports that have no injected sandbox equivalent. Do not
      // use an unanchored import regex: it can match ordinary JSX text such as
      // "d3 namespace import test" and delete the rest of the source.
      const unsupportedImport = src.split(String.fromCharCode(10)).find(line => line.trim().startsWith("import "));
      if (unsupportedImport) {
        throw new Error("Unsupported artifact import: " + unsupportedImport.trim() + ". Use the documented sandbox imports.");
      }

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

    function sourceUsesModule(input, moduleName) {
      return input.indexOf('from "' + moduleName + '"') !== -1 || input.indexOf("from '" + moduleName + "'") !== -1;
    }

    function assertNamedExports(input, moduleName, namespace, displayName) {
      let cursor = 0;
      const doubleMarker = 'from "' + moduleName + '"';
      const singleMarker = "from '" + moduleName + "'";
      while (cursor < input.length) {
        const start = input.indexOf("import", cursor);
        if (start === -1) return;
        const doubleEnd = input.indexOf(doubleMarker, start);
        const singleEnd = input.indexOf(singleMarker, start);
        const candidates = [doubleEnd, singleEnd].filter((position) => position >= 0);
        if (!candidates.length) return;
        const end = Math.min(...candidates);
        const nextImport = input.indexOf("import", start + 6);
        if (nextImport >= 0 && nextImport < end) {
          cursor = nextImport;
          continue;
        }
        const statement = input.slice(start, end);
        const open = statement.indexOf("{");
        const close = statement.lastIndexOf("}");
        if (open >= 0 && close > open) {
          for (const item of statement.slice(open + 1, close).split(",")) {
            const alias = item.indexOf(" as ");
            const name = (alias >= 0 ? item.slice(0, alias) : item).trim();
            if (name && !(name in namespace)) {
              throw new Error(displayName + " is missing the imported export: " + name);
            }
          }
        }
        cursor = end + (doubleEnd === end ? doubleMarker.length : singleMarker.length);
      }
    }

    function assertRuntimeForSource(input) {
      const missing = [];
      if (!window.React) missing.push("React");
      if (!window.ReactDOM) missing.push("ReactDOM");
      if (!window.Babel) missing.push("Babel");
      if (missing.length) {
        const failed = (window.__hermesArtifactDependencyFailures || []).join(", ");
        throw new Error("Artifact runtime failed to load: " + missing.join(", ") + (failed ? " (failed scripts: " + failed + ")" : ""));
      }
      if (sourceUsesModule(input, "recharts")) {
        if (!window.Recharts || typeof window.Recharts !== "object") {
          throw new Error("This artifact imports Recharts, but the Recharts runtime failed to load.");
        }
        assertNamedExports(input, "recharts", window.Recharts, "Recharts");
      }
      if (sourceUsesModule(input, "d3") && !window.d3) {
        throw new Error("This artifact imports d3, but the d3 runtime failed to load.");
      }
    }

    function isRenderableComponent(value) {
      return typeof value === "function" || Boolean(value && typeof value === "object" && value.$$typeof);
    }

    function render() {
      try {
        if (artifactErrorShown) return;
        assertRuntimeForSource(SOURCE);
        const normalized = normalizeReactSource(SOURCE);
        const transformed = Babel.transform(normalized.code, {
          // runtime "classic" required: automatic runtime emits an import from react/jsx-runtime,
          // which breaks new Function (Cannot use import statement outside a module)
          presets: [["react", { runtime: "classic" }], "typescript"],
          filename: "artifact.tsx"
        }).code;
        const Component = new Function(
          "React",
          "ReactDOM",
          "Recharts",
          "d3",
          "Shadcn",
          "Icons",
          "ARTIFACT_THEME",
          transformed + "\\nreturn " + normalized.componentName + ";"
        )(window.React, window.ReactDOM, window.Recharts || {}, window.d3, Shadcn, Icons, window.ARTIFACT_THEME);
        if (!isRenderableComponent(Component)) {
          throw new Error("Artifact must export a default React component.");
        }
        const mount = document.getElementById("root");
        if (!mount) throw new Error("Artifact mount element is missing.");

        class ArtifactRenderBoundary extends React.Component {
          constructor(props) {
            super(props);
            this.state = { error: null };
          }
          static getDerivedStateFromError(error) {
            return { error };
          }
          componentDidCatch() {
            setTimeout(postHeight, 0);
          }
          render() {
            if (this.state.error) {
              return React.createElement("pre", { className: "artifact-error", role: "alert" }, errorText(this.state.error).slice(0, 12000));
            }
            return this.props.children;
          }
        }

        const element = React.createElement(
          ArtifactRenderBoundary,
          null,
          React.createElement(Component)
        );
        artifactMountNode = mount;
        if (ReactDOM.createRoot) {
          artifactReactRoot = ReactDOM.createRoot(mount);
          artifactReactRoot.render(element);
        } else if (ReactDOM.render) {
          ReactDOM.render(element, mount);
        } else {
          throw new Error("Artifact ReactDOM runtime has no supported mount API.");
        }
        setTimeout(postHeight, 50);
        setTimeout(postHeight, 250);
      } catch (error) {
        showError(error);
      }
    }

    let renderScheduled = false;
    function renderWhenSized(attempt) {
      if (renderScheduled || artifactErrorShown) return;
      const mount = document.getElementById("root");
      const rect = mount && mount.getBoundingClientRect();
      const hasUsableSize = Boolean(rect && rect.width > 0 && rect.height > 0);
      if (hasUsableSize) {
        renderScheduled = true;
        render();
        return;
      }
      if (attempt >= 120) {
        renderScheduled = true;
        showError(new Error("Artifact preview did not receive a usable width and height."));
        return;
      }
      requestAnimationFrame(() => renderWhenSized(attempt + 1));
    }
    window.addEventListener("load", () => renderWhenSized(0));
  </script>
</body>
</html>`
}

function buildHtmlSrcdoc(code: string, targetOrigin: string, themeInfo: ThemeInfo): string {
  const earlyGuard = buildArtifactEarlyGuard()
  const helperScript = `<script>${buildThemeScript(themeInfo)}\n${buildSharedRuntimeScript(targetOrigin)}<\/script>`

  if (/<html[\s>]/i.test(code)) {
    if (/<head[\s>]/i.test(code)) {
      code = code.replace(/<head([\s>])/i, `<head$1${earlyGuard}`)
    } else if (/<body[\s>]/i.test(code)) {
      code = code.replace(/<body([\s>])/i, `<body$1${earlyGuard}`)
    } else {
      code = earlyGuard + code
    }

    const styles = `<style>${artifactStyles(themeInfo)}</style>`
    if (/<\/head>/i.test(code)) {
      code = code.replace(/<\/head>/i, `${styles}</head>`)
    } else {
      code = styles + code
    }
    return /<\/body>/i.test(code)
      ? code.replace(/<\/body>/i, `${helperScript}</body>`)
      : `${code}${helperScript}`
  }

  return `<!doctype html>
<html${themeInfo.mode === "dark" ? ' class="dark"' : ""}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>${artifactStyles(themeInfo)}</style>
</head>
<body>
${earlyGuard}
${code}
${helperScript}
</body>
</html>`
}

const ArtifactRenderer = forwardRef<ArtifactRendererHandle, ArtifactRendererProps>(function ArtifactRenderer(
  { code, language, view }: ArtifactRendererProps,
  ref,
) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(360)
  const [readyCode, setReadyCode] = useState("")
  const [isPreparing, setIsPreparing] = useState(true)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const targetOrigin = typeof window === "undefined" ? "*" : window.location.origin
  const kind = normalizeArtifactKind(language)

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

  const srcDoc = useMemo(() => {
    // Resolve tokens at build time so the sandbox matches the live theme;
    // `theme` in the deps triggers a rebuild (and token re-resolution) on
    // light/dark switches.
    const themeInfo = currentThemeInfo()
    return kind === "html"
      ? buildHtmlSrcdoc(readyCode, targetOrigin, themeInfo)
      : buildReactSrcdoc(readyCode, targetOrigin, themeInfo)
  }, [readyCode, kind, targetOrigin, theme])

  useImperativeHandle(ref, () => ({
    requestFullscreen: () => iframeRef.current?.requestFullscreen?.(),
  }))

  return isPreparing ? (
    <div className="flex flex-col gap-3 p-4">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-28 w-full rounded-lg" />
    </div>
  ) : view === "source" ? (
    <SyntaxHighlighter
      style={oneDark}
      language={kind === "html" ? "markup" : "tsx"}
      PreTag="div"
      customStyle={{
        margin: 0,
        borderRadius: 0,
        padding: "1rem",
        fontSize: "0.75rem",
        lineHeight: "1.5",
      }}
    >
      {code}
    </SyntaxHighlighter>
  ) : (
    <iframe
      ref={iframeRef}
      title="Hermes interactive artifact"
      className="artifact-frame w-full bg-background"
      sandbox="allow-scripts"
      allow="clipboard-write *; fullscreen *"
      srcDoc={srcDoc}
      style={{ height }}
    />
  )
})

export default memo(ArtifactRenderer)
