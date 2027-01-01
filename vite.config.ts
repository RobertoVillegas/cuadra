import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";

// The browser only lets the page talk to its own site: this is what backs the promise that invoices never leave.
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
const HEADERS = {
  "Content-Security-Policy": `${POLICY}; frame-ancestors 'none'`,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

// `no-transform` keeps Cloudflare from adding its analytics script to the page.
const PAGES = ["/", "/iva-7/"].map((path) => `${path}\n  Cache-Control: public, max-age=0, must-revalidate, no-transform`).join("\n");

/** The policy goes in the HTML and in `_headers`: workers don't inherit the one in the HTML, they need the server's. */
const policy = (): Plugin => ({
  name: "cuadra-policy",
  apply: "build",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" },
  ],
  generateBundle() {
    const lines = Object.entries(HEADERS).map(([name, value]) => `  ${name}: ${value}`);
    this.emitFile({
      type: "asset",
      fileName: "_headers",
      source: `/*\n${lines.join("\n")}\n${PAGES}\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
    });
  },
});

export default defineConfig({
  plugins: [react(), policy()],
  // No inlined files: the policy doesn't allow `data:`.
  build: { assetsInlineLimit: 0, rolldownOptions: { input: ["index.html", "iva-7/index.html"] } },
  worker: { format: "es" },
  server: { port: 3220, strictPort: true },
  preview: { port: 3221, strictPort: true, headers: HEADERS },
  test: { include: ["tests/**/*.test.ts"] },
});
