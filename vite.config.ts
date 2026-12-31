import { readFileSync } from "node:fs";
import { version } from "./package.json";
import { defineConfig, type Connect } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Serve the same editor file at the clean URL in dev and preview.
const routes: Connect.NextHandleFunction = (req, _res, next) => {
  req.url = req.url?.replace(/^\/editor\/?(?=\?|$)/, "/editor/index.html");
  next();
};

export default defineConfig({
  plugins: [
    {
      name: "flowlens-pages",
      configureServer(server) { server.middlewares.use(routes); },
      configurePreviewServer(server) { server.middlewares.use(routes); },
      // Keep the landing page outside the single-file editor bundle.
      generateBundle() {
        this.emitFile({
          type: "asset", fileName: "index.html",
          source: readFileSync(new URL("./index.html", import.meta.url), "utf8"),
        });
      },
    },
    viteSingleFile(),
    {
      name: "standalone-license-notices",
      transformIndexHtml(html, context) {
        if (!context.filename.endsWith("editor/index.html")) return html;
        const notices = ["LICENSE", "THIRD_PARTY_NOTICES.txt"]
          .map(file => readFileSync(new URL(file, import.meta.url), "utf8"))
          .join("\n");
        if (notices.includes("-->")) throw new Error("Invalid HTML comment in notices");
        return html.replaceAll("%FLOWLENS_VERSION%", version).replace("</body>", () => `<!-- FlowLens — Apache-2.0\n${notices}-->\n</body>`);
      },
    },
  ],
  build: {
    outDir: "dist",
    rollupOptions: { input: "editor/index.html" },
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
  },
});
