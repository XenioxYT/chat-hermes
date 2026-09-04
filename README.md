# Xeniox Web Chat

The Xeniox Web Chat frontend is a React/Vite single-page application for the Hermes webchat adapter. It renders normal Markdown plus interactive rich blocks, media attachments, maps, diagrams, charts, quotes, and artifacts.

## Quick start

```bash
npm install
npm run dev
```

Build the production SPA with:

```bash
npm run build
```

Preview the production build locally with:

```bash
npm run preview
```

The complete authoring and implementation guide is [docs/webchat-rich-rendering.md](docs/webchat-rich-rendering.md). It is the single source for fence selection, schemas, limits, examples, renderer behaviour, fallbacks, accessibility, and interactions. The `webchat-rich-fences` skill is the implementation pointer for changes to the renderer itself; it does not maintain a second authoring contract.

## Project layout

- `src/components/MarkdownRenderer.tsx`: Markdown and rich-fence dispatch.
- `src/components/MessageList.tsx`: message media parsing, image galleries, file pills, and message rendering.
- `src/components/LightboxViewer.tsx`: shared zoom, pan, pinch, and fullscreen viewer.
- `src/components/MapEmbed.tsx`: map cards, custom multi-place tile maps, markers, and Google Maps links.
- `src/components/MermaidRenderer.tsx`: Mermaid SVG rendering and fullscreen diagrams.
- `src/components/ChartWidget.tsx`: Recharts rendering for `chart` fences.
- `src/lib/*Spec.ts`: parsers and validation for structured fences.
- `dist/`: generated production assets. It is rebuilt by `npm run build` and is not edited by hand.

## Deployment notes

This is an SPA-only frontend. Rebuilding `dist/` is enough for the gateway to serve the new assets on the next page load. Frontend changes do not require a gateway restart. Changes to the Python webchat adapter are separate and require an explicitly approved gateway restart.

After a frontend change, use:

```bash
npm run build
```

Then reload the chat. If an old bundle is cached, use `Ctrl+Shift+R`.

## Verification

The normal frontend checks are:

```bash
npm run build
npx tsc --noEmit
git diff --check
```

The Vite build may report existing large-chunk and ambiguous Tailwind utility warnings. They do not fail the build. See the rich-rendering guide for format-specific validation rules and graceful fallback behaviour.
