import path from "node:path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"

export default defineConfig({
  plugins: [react()],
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
