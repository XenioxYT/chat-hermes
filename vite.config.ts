import path from "node:path"
import { readFile, writeFile } from "node:fs/promises"
import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"

/**
 * Strip <link rel="modulepreload"> hints for vendor-* chunks from the built
 * index.html. Rollup hoists shared runtime code (React, the unified/markdown
 * pipeline) into the vendor-charts/syntax/math chunks, which makes them static
 * dependencies of the entry even though every consumer component is lazy. Vite
 * then emits modulepreload tags for modules the initial paint may never
 * execute, and Chromium warns "preloaded but not used within a few seconds"
 * on every load. The ES imports in the entry bundle fetch these chunks
 * regardless, so removing the hint costs a small amount of parallelism and
 * silences the warning class permanently — no manualChunks reshuffle can
 * bring it back.
 */
function stripVendorModulePreload(): Plugin {
  return {
    name: "strip-vendor-modulepreload",
    apply: "build",
    closeBundle: async () => {
      const htmlPath = path.resolve(__dirname, "dist/index.html")
      try {
        const html = await readFile(htmlPath, "utf8")
        const cleaned = html.replace(
          /^[ \t]*<link rel="modulepreload"[^>]*href="\.\/assets\/vendor-[^"]*"[^>]*>[^\S\n]*\n?/gm,
          "",
        )
        if (cleaned !== html) {
          await writeFile(htmlPath, cleaned)
          console.log(
            "[strip-vendor-modulepreload] removed vendor modulepreload hints from dist/index.html",
          )
        }
      } catch (err) {
        console.warn("[strip-vendor-modulepreload] skipped:", err)
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), stripVendorModulePreload()],
  // The SPA is also bundled into the Android WebView at file:///android_asset/www/.
  // Root-relative URLs (/assets/...) resolve to file:///assets/... there, so use
  // relative URLs that work from both the web root and the bundled file origin.
  base: "./",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    // noVNC 1.7 performs its WebCodecs capability check with top-level
    // await. ES2022 is the first target that can preserve that module syntax.
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        // Keep rarely-used renderers out of the application/common chunk.
        // Markdown, Mermaid, charts and syntax highlighting are all reached
        // through lazy component paths, so these vendor groups should remain
        // independently cacheable on mobile and in the Android WebView.
        //
        // These chunks are loaded exclusively via dynamic import() from lazy
        // components. Returning undefined here means Rollup hoists them into
        // the entry chunk's static import graph when something pulls them in
        // statically, which emits index.html <link rel="modulepreload"> tags
        // for modules the initial paint never executes — Chromium then warns
        // "preloaded but not used within a few seconds" on every load. The
        // manualChunks groups below only apply once the chunk boundary is
        // genuinely dynamic.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined
          if (id.includes("/recharts/")) return "vendor-charts"
          if (id.includes("/react-syntax-highlighter/") || id.includes("/prismjs/")) {
            return "vendor-syntax"
          }
          if (id.includes("/katex/") || id.includes("/remark-math/") || id.includes("/rehype-katex/")) {
            return "vendor-math"
          }
          return undefined
        },
      },
    },
  },
})
