import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

// El navegador solo deja hablar con el propio sitio: es lo que respalda que las facturas no salen de aquí.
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

// `no-transform` evita que Cloudflare agregue su script de analítica a la página.
const PAGE = "/\n  Cache-Control: public, max-age=0, must-revalidate, no-transform";

/** La política va en el HTML y en `_headers`: el worker no hereda la del HTML, necesita la del servidor. */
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
      source: `/*\n${lines.join("\n")}\n${PAGE}\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
    });
  },
});

export default defineConfig({
  plugins: [react(), policy()],
  // Sin archivos incrustados: la política no admite `data:`.
  build: { assetsInlineLimit: 0 },
  worker: { format: "es" },
  server: { port: 3220, strictPort: true },
  preview: { port: 3221, strictPort: true, headers: HEADERS },
  test: { include: ["tests/**/*.test.ts"] },
} as Parameters<typeof defineConfig>[0]);
