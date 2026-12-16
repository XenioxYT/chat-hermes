# Web Chat rich rendering and media guide

This document is the current authoring and implementation reference for the Xeniox Web Chat renderer. It describes the formats the SPA actually supports, the JSON accepted by each parser, the user-facing interactions, and the fallback behaviour when input is malformed or unavailable.

The source of truth is the live implementation in `src/components/MarkdownRenderer.tsx`, `src/components/MessageList.tsx`, the specialised renderer components, and the `src/lib/*Spec.ts` parsers. Update this document whenever a supported format or interaction changes.

## 1. Renderer contract

`MarkdownRenderer` uses `react-markdown`, `remark-gfm`, and lazy-loaded rich components. It dispatches fenced blocks in this order:

1. `suggestions`
2. `chart`
3. `diff`
4. `steps` and `timeline`
5. `source-card` and `citation`
6. `mermaid`, `flowchart`, and `diagram`
7. `callout`
8. `tree`
9. `map`
10. artifacts
11. `quote-email`, `quote-whatsapp`, and `quote-file`
12. ordinary syntax-highlighted code

Every structured renderer must satisfy three rules:

- Validate and normalise its input before rendering.
- Preserve a readable fallback. Invalid JSON, an unknown fence type, or missing required fields renders as a normal code block.
- Keep the component theme-aware and usable with keyboard focus, narrow message widths, and streamed content.

The renderer also unwraps the outer Markdown `<pre>` wrapper for rich components. Without that override, typography styles can leak a monospace font into chart labels, Mermaid SVG text, tables, and card bodies.

## 2. Format selection at a glance

| Format | Use it for | Input |
|---|---|---|
| GFM Markdown | Prose, headings, lists, ordinary links, tables, task lists, images, and quote panels | Markdown |
| `chart` | Trends, comparisons, proportions, and visual data | Compact JSON |
| `callout` | A meaningful note, status, warning, error, or outcome | Markdown body plus fence metadata |
| `diff` | Unified file changes | Standard unified diff text |
| `steps` | Ordered work, plans, and procedures | Compact JSON |
| `timeline` | Chronological events or investigation history | Compact JSON |
| `source-card` / `citation` | Important evidence with provenance | Compact JSON |
| `tree` | File and directory hierarchies | Tree text |
| `suggestions` | Up to four editable follow-up actions | JSON string array |
| `mermaid` / `flowchart` / `diagram` | Static diagrams | Mermaid DSL |
| `artifact-react` / `artifact` / `artifact-html` | Interactive demos, controls, and dashboards | React/HTML source |
| `map` | Places, routes, directions, map views, and Street View | Compact JSON |
| `quote-email` / `quote-whatsapp` / `quote-file` | Connected-message or file evidence | Compact JSON |
| `$$...$$` | Display mathematics | Block LaTeX |
| `MEDIA:` | Local or remote media attachments | A path or URL |

`section` and `progress` are retired fences. Do not emit or document them as supported formats.

## 3. Authoring rules

- State the conclusion in ordinary prose before a rich block.
- Use one block for each distinct purpose, not one block per paragraph.
- Choose a chart when visual shape adds information; choose a table when exact
  values or many categories matter more.
- Do not split a dataset merely because the chat panel is narrow. Inline charts
  preserve reasonable points, reduce only visible label density, resize within
  their message frame, and provide fullscreen viewing.
- Use an artifact only when executable interactivity, controls, or a demo are
  the point. Do not use one merely to obtain more chart points, responsive
  sizing, or fullscreen.
- Use semantic theme-aware rendering. Do not add arbitrary width, height, or
  CSS fields to structured JSON. Chart colour intent uses only the documented
  `colorMode` and `colors` fields.
- Keep structured JSON compact and valid. Invalid or unsupported input must
  remain readable as an ordinary code block.
- Do not nest equal-length Markdown fences. Use four backticks around an
  example that contains a three-backtick fence.

## 4. Ordinary Markdown and mathematics

Normal GFM Markdown remains the default. Use ordinary Markdown when a rich block would add decoration without improving comprehension.

Supported examples include:

```markdown
## Heading

- **Bold** and *italic* text
- ~~Strikethrough~~
- [External link](https://example.com)
- [ ] Open task
- [x] Completed task
```

Tables are interactive in the SPA. Header labels sort the table, and the rightmost header contains search and copy controls. Long tables collapse to a preview and expose a `Show all` control.

```markdown
| Service | Status | Requests |
|---|---:|---:|
| Web Chat | healthy | 1,204 |
| Gateway | healthy | 1,198 |
| Mail | warning | 42 |
```

When a message has a source list, numbered links such as `[1](https://example.com/report)` can become citation chips with source previews. Without source metadata they remain ordinary links.

Standard Markdown blockquotes render as compact quote panels automatically. No custom fence is needed:

```markdown
> The source text or statement being quoted.
```

The panel keeps the semantic `<blockquote>` element, adds a subtle quote icon, and preserves Markdown inside the quote. Use a `callout` fence instead when the content is a warning, status, or other explicitly typed notice rather than quoted text.

Use block LaTeX only. Single-dollar inline math is deliberately disabled in the main renderer.

```markdown
The throughput is shown below.

$$
T = \frac{N}{\Delta t}
$$
```

## 5. Suggestions

Use `suggestions` for useful next actions, not for arbitrary choices. The SPA caps the array at four strings. Clicking a chip fills and focuses the composer. It does not send the message automatically.

````markdown
```suggestions
["Show the diff", "Explain the failure", "Run the checks"]
```
````

If the click handler is unavailable, or the JSON is not an array of strings, the block remains a readable code block.

## 6. Callouts

The syntax is `callout: TYPE`. The body is Markdown and can contain links, inline code, citations, math, and a nested fenced block.

Supported types and aliases:

- `note`, the default, violet.
- `info` and `tip`, blue.
- `warning` and `warn`, amber.
- `error`, `failed`, `fail`, and `danger`, red.
- `passed`, `success`, `ok`, and `pass`, green.

````markdown
```callout: warning
This operation changes the production configuration. Run the backup first.

See [`deployment.md`](https://example.com/deployment.md) before continuing.
```
````

A callout with no type defaults to `note`. An unknown type falls back to a code block. Callout labels are represented by the icon and colour, not a repeated text label.

## 7. Charts

The `chart` fence is display-only. `ChartWidget.tsx` uses compact JSON and lazy-loads Recharts. Use a table instead when exact values are more important than visual shape.

Choose `bar` for category comparison, `line` for ordered trends or time series,
`area` when filled magnitude helps communicate volume, `donut` or `pie` only
for a small composition of non-negative parts, `radar` for multi-axis profiles
across the same categories, and `scatter` for numeric x/y relationships. Preserve
all meaningful points in one chart when they represent one series; the renderer
controls label density and frame sizing.

### Single-series bar, line, or area chart

```json
{
  "type": "bar",
  "title": "Storage usage",
  "unit": "GB",
  "labels": ["Home", "Data", "Backups"],
  "values": [120, 340, 80]
}
```

In a response, wrap it as:

````markdown
```chart
{"type":"line","title":"Requests","unit":"req/s","labels":["09:00","10:00","11:00"],"values":[42,57,51]}
```
````

Supported `type` values are `bar`, `line`, `area`, `donut`, `pie`, `radar`, `scatter`, and `histogram`.

### Colour modes

Charts use the user's accent colour by default for a single series. Multi-series
charts use one colour per series, and donuts use one colour per slice, so their
parts remain distinguishable. The optional `colorMode` field can make that
intent explicit:

- Omit `colorMode` for the normal default.
- `"colorMode":"accent"` uses the user's accent colour for every mark.
- `"colorMode":"categorical"` uses the theme-aware categorical palette.
- `"colorMode":"custom"` uses the supplied `colors` array.

Custom colours accept only `#RGB` or `#RRGGBB` values. A single custom colour
applies to every relevant mark; otherwise the array must contain one colour per
bar, donut/pie slice, scatter group, or series. For a single-series line or area
chart, custom colours contain one value because the line itself is one mark.
Single-series bars, scatter points, and donut/pie slices take one colour per
category; multi-series bars, lines, areas, radar, and scatter take one colour
per series. The shared tooltip keeps the blurred/glass surface and shows the
active mark colour as a dot, so custom colours remain identifiable on hover
without changing tooltip styling.

```json
{
  "type": "bar",
  "title": "Leader net approval",
  "labels": ["Burnham", "Badenoch", "Farage"],
  "values": [15.1, 2.3, -21.7],
  "colorMode": "custom",
  "colors": ["#16a34a", "#f59e0b", "#dc2626"]
}
```

Colour remains supplementary to labels and values. Invalid or mismatched
optional colour data is ignored and the chart falls back to its normal theme
palette rather than losing the underlying data.

### Multi-series and stacked bars

```json
{
  "type": "bar",
  "title": "Monthly traffic",
  "labels": ["Jan", "Feb", "Mar"],
  "series": [
    {"name": "Web", "values": [120, 150, 180]},
    {"name": "API", "values": [80, 90, 110]}
  ],
  "stacked": true
}
```

Use `"orientation":"horizontal"` for long categorical labels, or `"orientation":"vertical"` when a bar chart must remain vertical. Without an explicit orientation, the renderer keeps recognisable time labels vertical and switches long or large categorical datasets to horizontal bars:

````markdown
```chart
{"type":"bar","orientation":"horizontal","labels":["Very long service name","Another service"],"values":[82,61]}
```
````

The optional `stacked` flag applies to multi-series bar and area charts. `stacked100` normalises each stacked category to 100% and is rejected for negative values. Small bar charts can label bars directly with `showValues: true` (ignored for stacked or percentage charts with more than 24 labels). Cartesian and scatter charts accept one optional `reference` line, drawn on the value axis as `reference: { value, label? }`. Do not add arbitrary width, height, or CSS fields to chart JSON; documented colour intent, chart layout, palette, responsive sizing, label density, tooltips, and fullscreen behaviour are controlled by the Web Chat renderer.

### Donut and pie charts

```json
{
  "type": "donut",
  "title": "Incident state",
  "labels": ["Resolved", "Open", "Investigating"],
  "values": [18, 3, 2]
}
```

`pie` accepts the same shape with a filled centre and no slice gaps; the donut keeps a small gap between segments. Both reject negative values and `series`.

### Histogram and bubble

`histogram` draws a single distribution with contiguous bars and accepts no `series`:

```json
{"type": "histogram", "title": "Response times", "unit": "requests", "labels": ["0-1s", "1-2s", "2-3s", "3-4s"], "values": [120, 340, 80, 20]}
```

Bubble is single-series `scatter` with an optional `sizes` array (one non-negative number per point, same length as `labels`); point area encodes size. Invalid or mismatched `sizes` are ignored and the chart falls back to plain scatter. Multi-series scatter ignores `sizes`.

### Radar, scatter, stacked area, percentage stacking, value labels, reference lines

```json
{"type": "radar", "title": "Leader profile", "labels": ["Trust", "Competence", "Likeability"], "series": [{"name": "Burnham", "values": [7, 8, 9]}, {"name": "Badenoch", "values": [5, 6, 4]}]}
{"type": "scatter", "title": "Poll position", "unit": "%", "labels": ["1", "2", "3"], "values": [26, 24, 27]}
{"type": "area", "title": "Stacked area", "labels": ["May", "Jun"], "series": [{"name": "Lab", "values": [27, 26]}, {"name": "Ref", "values": [24, 25]}], "stacked": true}
{"type": "bar", "title": "Vote share", "labels": ["North", "South"], "series": [{"name": "Lab", "values": [40, 30]}, {"name": "Con", "values": [20, 30]}], "stacked100": true}
{"type": "bar", "title": "Net approval", "labels": ["Burnham", "Badenoch"], "values": [15.1, 2.3], "showValues": true, "reference": {"value": 0, "label": "Even"}}
```

Validation and caps:

- Labels must be a non-empty array.
- Single-series `values` must be finite numbers and have the same length as `labels`.
- Series names must be non-empty and unique. Each series must have one value per label.
- Donut and pie values must be non-negative and have a positive total.
- Bar, line, area, radar, scatter, and histogram charts accept up to 512 points. This is a defensive rendering ceiling, not a layout limit.
- Donuts and pies accept up to 24 slices.
- Multi-series charts accept up to 12 series.
- Input beyond a defensive ceiling is truncated and the renderer records the original count for the UI.
- Donuts, pies, and histograms do not accept `series`.
- Scatter `labels` carry numeric x coordinates, with `values` or series values as y; non-numeric labels fall back to a code block.
- `stacked100` is rejected for negative values.

The chart reads semantic CSS variables and updates when the theme or accent changes. Its responsive frame waits for a positive container size before mounting Recharts, then tracks width changes with `ResizeObserver`. Dense line/area and time-labelled bar charts keep all points and reduce only the visible axis-label frequency; numeric axes are labelled with the chart unit, and the shared tooltip shows a category plus one formatted value without repeating the unit as a row label. The tooltip keeps the existing blurred/glass surface but disables hover animation, uses compact content, and ignores pointer events. Horizontal categorical bars size themselves from row count and use an internal scroll viewport when necessary. Every chart includes a fullscreen control that opens the same data in the shared lightbox viewer.

## 8. Diffs

Use standard unified diff text. Do not convert a diff into JSON.

````diff
```diff
diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -1,3 +1,3 @@
-export const timeout = 30
+export const timeout = 45
```
````

The renderer shows file paths, metadata, hunk headers, line numbers, additions, removals, horizontal scrolling, long-hunk collapse, and a copy-raw-diff action. A block without a real hunk and change lines falls back to ordinary code.

## 9. Steps and timelines

Both fences use the same parser. Use `steps` for ordered work and `timeline` when the ordering is chronological. Each block accepts either an object with `items` or a bare array.

### Steps

````markdown
```steps
{
  "title": "Release checklist",
  "description": "The current deployment sequence.",
  "items": [
    {"title":"Build the SPA","status":"done"},
    {"title":"Reload the browser","status":"current","description":"Use Ctrl+Shift+R if the old bundle is cached."},
    {"title":"Run authenticated UI checks","status":"pending"}
  ]
}
```
````

### Timeline

````markdown
```timeline
[
  {"time":"09:00","title":"Build started","status":"done"},
  {"time":"09:04","title":"TypeScript check","status":"current"},
  {"time":"09:06","title":"Publish","status":"pending"}
]
```
````

Canonical statuses are `done`, `current`, `pending`, `failed`, and `blocked`. The parser also accepts `complete`, `completed`, `success`, `active`, `in_progress`, `todo`, `error`, and related aliases. At most 12 items render.

## 10. Source cards

`source-card` is for a small number of important evidence items. It validates the URL but does not fetch arbitrary content from Markdown. `citation` is an alias.

````markdown
```source-card
{
  "title": "Web Chat API reference",
  "publisher": "Xeniox",
  "date": "2026-08-25",
  "url": "https://example.com/docs/webchat-api",
  "quote": "The endpoint returns a streaming response.",
  "note": "Primary documentation for the behaviour described above."
}
```
````

Required fields are `title` and an `http` or `https` URL. Optional fields are `publisher`, `date`, `quote`, and `note`. Keep quotes and dates grounded in the source. Routine links should remain ordinary Markdown links.

## 11. File trees

Use `tree` for a hierarchy rather than a prose list. The parser accepts box-drawing output or two-space indentation.

````markdown
```tree
chat-hermes/
├── src/
│   ├── components/
│   │   ├── MapEmbed.tsx
│   │   └── MarkdownRenderer.tsx
│   └── lib/
│       └── mapSpec.ts
├── docs/
│   └── webchat-rich-rendering.md
└── package.json
```
````

Names ending in `/` render as folders. Other names render as files. Keep the hierarchy shallow enough to remain readable on mobile.

## 12. Mermaid diagrams

The aliases `mermaid`, `flowchart`, and `diagram` all render through `MermaidRenderer`.

````markdown
```mermaid
flowchart LR
  User[User] --> Chat[Web Chat]
  Chat --> Renderer[MarkdownRenderer]
  Renderer --> Map[Map card]
```
````

The renderer:

- Lazy-loads Mermaid.
- Uses `securityLevel: "strict"` and disables Mermaid HTML labels.
- Uses the current dark/light theme when parsing.
- Shows a rendering placeholder while the diagram is being parsed.
- Provides copy-source and fullscreen controls.
- Uses the shared lightbox for fullscreen diagrams.

The lightbox is a real viewport-sized stage, not a small centred image. It supports wheel and double-click zoom, drag-to-pan when zoomed, pinch zoom, keyboard controls, reset, and Escape/backdrop dismissal. The fullscreen Mermaid wrapper has explicit width and height because Mermaid emits an SVG with `width="100%"`; leaving the immediate flex child shrink-to-fit can produce a blank or black viewer.

While a message is streaming, the renderer removes an unterminated Mermaid fence and shows a placeholder rather than flashing raw Mermaid DSL. Once the closing fence arrives, the closed source is frozen while the rest of the message streams, so the diagram does not reparse on every token.

## 13. Artifacts

Use an artifact when the reader needs an interactive demo, form, dashboard, or live control. Use a normal code block for source that should not execute or preview.

The supported title forms are:

- `artifact-react: Title`
- `artifact: Title`
- `artifact-html: Title`

Compatibility aliases `artifact-tsx`, `artifact-jsx`, and `artifact-shadcn` are treated as React artifacts.

````markdown
```artifact-react: Request tester
export default function RequestTester() {
  return <button onClick={() => alert("ready")}>Run check</button>
}
```
````

````markdown
```artifact-html: Static preview
<div class="preview-card">Preview content</div>
```
````

The exact sandbox imports and component kit are documented by the artifact runtime. Do not place credentials, tokens, or destructive side effects in an artifact. If the artifact sidebar callback is not available, the renderer retains a readable card/code fallback.

During an active response, a closed artifact fence is shown inline as a live preview. An open `artifact-react` or `artifact-html` fence is held out of the Markdown parser and labelled `Writing artifact…`; source is only promoted to the iframe after a conservative check confirms it does not visibly end inside an unbalanced delimiter, string, or JSX element. This prevents the iframe from flashing syntax errors on every streamed token. Once the response is committed, the normal lightweight artifact launcher remains available for the full sidebar view.

Artifact previews run in an isolated iframe with an early `window.onerror`/unhandled-rejection buffer, dependency `onerror` reporting, stable-size gating for React/Recharts mounts, runtime/import validation, and an in-iframe React error boundary. A failed dependency, malformed export, unsupported import, or user-code exception is converted into a visible `role="alert"` error panel and cannot replace the parent chat renderer. HTML artifacts without a `#root` use the document body as the fallback host.

### Artifact runtime contract

The React sandbox uses a deliberately pinned UMD stack:

- React 18.3.1 and ReactDOM 18.3.1;
- `@babel/standalone` 7.29.8, transformed with the classic JSX runtime;
- `react-is` 18.3.1;
- Recharts 3.8.1 from its full `umd/Recharts.js` build;
- d3 7.9.0.

Recharts 3.8.1 is kept in step with the SPA. Its UMD wrapper requires the additional `react-is` global, and omitting that dependency previously caused the sandbox's Recharts script to fail before user code ran. All CDN URLs are exact-version pinned and use `crossorigin="anonymous"` so dependency errors retain useful diagnostics.

The supported React-side import forms are named imports from `react`, `recharts`, `lucide-react`, and the small `@/components/ui/*` kit, plus `import * as d3 from "d3"`. The runtime rewrites these imports to its injected globals. Unsupported package imports are not installed into the iframe and should not be added to an artifact without extending the runtime deliberately.

Use React state or in-memory values inside artifacts. Do not rely on `localStorage`, `sessionStorage`, cookies, IndexedDB, or same-origin access to `window.parent`. Tailwind is not JIT-compiled inside the iframe, so prefer the injected semantic CSS variables and ordinary CSS for artifact styling. Keep artefacts self-contained and include a short title in the fence info string.

## 14. Maps

The `map` fence accepts five modes:

| Mode | Required fields | Behaviour |
|---|---|---|
| `directions` | `origin`, `destination` | Directions card with route link and optional metrics |
| `place` | `query` | Single-place map view or safe Google Maps deep link |
| `places` | Non-empty `places` array | Custom multi-place tile map with markers |
| `view` | `center` | Map view centred on a location |
| `streetview` | `center` | Street View embed when configured, otherwise a safe deep link |

### Directions

````markdown
```map
{
  "mode": "directions",
  "title": "Route to the office",
  "origin": "Wickersley, Rotherham",
  "destination": "EORI UK Ltd, Worksop",
  "travelMode": "driving",
  "distance": "24 miles",
  "duration": "36 min",
  "normalDuration": "31 min"
}
```
````

`travelMode` accepts `driving`, `walking`, `bicycling`, `transit`, or `flying`. Route metrics are agent-supplied display values. They are not calculated by the renderer.

### Single place or view

````markdown
```map
{"mode":"place","title":"Town Hall","query":"Doncaster Town Hall"}
```
````

````markdown
```map
{"mode":"view","title":"Central London","center":"51.5074,-0.1278","zoom":12}
```
````

`zoom` is an integer from 1 to 21. `center` may be a readable location or a latitude/longitude string.

### Multiple places

````markdown
```map
{
  "mode": "places",
  "title": "Recommended cafés",
  "places": [
    {
      "placeId": "example-1",
      "name": "Example Café",
      "address": "1 High Street, London",
      "latitude": 51.5074,
      "longitude": -0.1278,
      "rating": 4.7,
      "reviewCount": 128,
      "openNow": true,
      "distance": "0.4 miles",
      "type": "cafe",
      "url": "https://www.google.com/maps/search/?api=1&query=Example%20Cafe"
    },
    {
      "name": "Second Café",
      "address": "2 High Street, London",
      "latitude": 51.5081,
      "longitude": -0.1269,
      "rating": 4.5,
      "reviewCount": 64,
      "openNow": false
    }
  ]
}
```
````

Each place requires `name`, `latitude`, and `longitude`. Optional fields are `placeId`, `address`, `rating`, `reviewCount`, `openNow`, `distance`, `type`, and `url`. The parser also accepts common provider aliases: `displayName`, `lat`, `lng`, `lon`, `formattedAddress`, `googleMapsUri`, `google_maps_uri`, `review_count`, `user_ratings_total`, and `open_now`.

The parser accepts at most 20 places. Coordinates are validated against the real latitude and longitude ranges. Place URLs must be `http` or `https` when supplied. If a place URL is missing, the UI builds a Google Maps search URL from the name and address.

### Multi-place map behaviour

The multi-place map is intentionally not a Google Maps Embed iframe:

- It uses OpenStreetMap raster tiles with OpenStreetMap attribution.
- Light mode uses the standard OpenStreetMap tile layer.
- Dark mode uses the same keyless tiles with a muted invert/desaturate treatment so roads and labels remain readable.
- The map observes the root `.dark` class and changes tiles without a page reload.
- Markers use the current semantic `--primary` accent, are numbered, and grow on hover/focus.
- Hovering or keyboard-focusing a marker shows its name, address, rating, review count, opening state, and a direct Google Maps action.
- Clicking a marker opens the place in Google Maps and records it as selected.
- The full place list remains available below the map but is collapsed by default.
- The map can be dragged to pan and has zoom controls. Dragging starts only on map background, not on links or buttons.
- The map resizes with its container and calculates a fit zoom for the supplied places.

For other modes, a `VITE_GOOGLE_MAPS_EMBED_KEY` enables the configured Google Maps Embed view. Places mode deliberately bypasses that iframe. Without the key, the card remains useful and offers an `Open` Google Maps link instead of showing a broken preview.

The map card also has a `Share` action. On browsers with `navigator.share` it opens the native share sheet; otherwise it copies the Google Maps URL to the clipboard.

## 15. Quotes

Standard Markdown blockquotes are the default for short quoted passages and render as compact quote panels. Use the normal `>` syntax; do not add a custom fence just to make a quote look like a panel.

Quote fences are reserved for live, structured evidence cards. They do not interpret arbitrary prose as a quote.

### Email

`quote-email` fetches the original message through the connected account when both IDs are available. If the live message cannot be fetched, it displays the supplied snippet and explains that the original is unavailable.

````markdown
```quote-email
{
  "connection_id": "google-connection-id",
  "email_id": "gmail-message-id",
  "snippet": "The quoted sentence from the email."
}
```
````

The email card can show the subject, sender, date, HTML or text body, snippet highlighting, and a fullscreen view. The body is sandboxed in an iframe.

### WhatsApp or Discord

The `quote-whatsapp` fence also supports Discord by setting `platform` to `discord`.

````markdown
```quote-whatsapp
{
  "platform": "whatsapp",
  "chat": "faith",
  "from": "Tom",
  "time": "2026-08-25 14:00 BST",
  "text": "The message text being quoted."
}
```
````

````markdown
```quote-whatsapp
{"platform":"discord","chat":"#engineering","time":"14:05","text":"The Discord message being quoted."}
```
````

### Files

`quote-file` can download a local media path and preview images, Markdown, and common text/code files.

````markdown
```quote-file
{
  "name": "config.yaml",
  "path": "/home/gpu/config.yaml",
  "type": "text/yaml",
  "size": "3 KB",
  "modified": "2026-08-25"
}
```
````

Previewable extensions include images, Markdown, and common text/code formats. Other files retain a download or view link without pretending that an inline preview exists.

## 16. Media attachments and the image gallery

`MEDIA:` is the canonical attachment marker. Legacy emoji markers are also accepted:

- `MEDIA:`
- `🖼️ Image:`
- `🎬 Video:`
- `🎵 Audio:`
- `📄 File:`
- `📎 File:`

Use one marker per local path or remote URL:

```text
MEDIA:/home/gpu/screenshots/map.png
MEDIA:https://example.com/assets/diagram.svg
```

Local absolute paths are resolved through the authenticated media API. HTTP URLs are used directly. The renderer recognises image extensions `png`, `jpg`, `jpeg`, `gif`, `webp`, `bmp`, and `svg`. Non-image attachments render as compact file pills; previewable text files can open the file preview panel.

Adjacent image markers with no prose between them form one gallery. Any normal text between markers deliberately starts a new media run:

```text
MEDIA:/home/gpu/one.png
MEDIA:/home/gpu/two.png
MEDIA:/home/gpu/three.png
```

The inline `ImageCarousel` in `MessageList.tsx` is designed for a narrow chat message:

- Cards use a 5:4 aspect ratio and `object-cover` images.
- Three cards fit across when the message is wide enough.
- Additional cards overflow horizontally instead of shrinking to unreadable thumbnails.
- Scrollbars are visually hidden while native scrolling remains available.
- Pointer dragging scrolls the strip when movement exceeds the click threshold.
- A normal click opens that image in the fullscreen viewer. A drag does not accidentally open it.
- Native browser image dragging is disabled.
- There is no second thumbnail rail.

The shared `LightboxViewer` provides fullscreen image navigation, zoom, pan, pinch zoom, wheel zoom, keyboard navigation, reset, download, and dismissal by Escape or backdrop. Zoom is clamped from 1x to 8x. Changing the current image resets zoom and pan so a new slide cannot inherit stale bounds.

## 17. Theme and accessibility rules

All new rich components should use semantic design tokens rather than fixed theme colours:

- `bg-card`, `bg-background`, and `bg-muted` for surfaces.
- `text-foreground` and `text-muted-foreground` for text.
- `border-border` for borders.
- `bg-primary`, `text-primary`, `border-primary`, and `ring-primary` for the user accent.

Do not replace the user accent with a hard-coded indigo, green, or blue class. The map markers, chart palette, focus rings, buttons, and active states should follow the current `--primary` value.

Interactive requirements:

- Use buttons for state changes and links for navigation.
- Give map markers, media cards, fullscreen controls, and collapsible lists accessible labels.
- Preserve visible focus styles.
- Do not put block-level Markdown output inside a `<span>`.
- Do not nest interactive buttons inside other buttons. This is particularly important for galleries and map cards.
- Keep external links on a new tab with `rel="noreferrer"` where the surrounding component expects that behaviour.

## 18. Streaming behaviour and fallbacks

While an assistant message streams, `MarkdownRenderer` detects an unterminated rich fence at the end of the message. It removes the raw JSON or DSL and renders a format-specific placeholder until the closing fence arrives. This prevents partial charts, maps, Mermaid source, and structured cards from flashing as raw code.

Supported streaming placeholders cover charts, Mermaid aliases, suggestions, callouts, trees, diffs, steps, timelines, source cards, maps, quotes, and artifacts. If streaming stops with a broken fence, the final content remains readable raw code rather than silently disappearing.

Invalid examples intentionally fall back:

````markdown
```chart
{"type":"bar","labels":["A"],"values":["not a number"]}
```
````

````markdown
```map
{"mode":"places","places":[{"name":"Missing coordinates"}]}
```
````

Do not paper over invalid input in the renderer. Fix the producer or emit ordinary Markdown instead.

## 19. Implementation and verification checklist

When adding or changing a rich format:

1. Inspect the live parser dispatch before editing documentation or code.
2. Define the smallest syntax that the model can emit reliably.
3. Add validation and a readable fallback.
4. Add streaming-tail handling if the format can appear while a message is streaming.
5. Reuse the existing theme, card, icon, source, and lightbox primitives.
6. Add at least one valid and one malformed example to this document.
7. Keep lazy-loaded renderers as default exports. `React.lazy` resolves `.default`.
8. Give SVG and chart primitives real non-zero dimensions before measuring them.
9. Run the frontend checks:

```bash
npm run build
npx tsc --noEmit
git diff --check
```

10. Reload the SPA after rebuilding. A frontend-only change does not require a gateway restart.

For a visual change, an authenticated browser check should cover both light and dark themes, narrow and wide message widths, keyboard focus, map hover and direct links, image click versus drag, fullscreen pan/zoom, and Mermaid rendering. If the browser is at a login or human-verification screen, do not navigate away from it.
