import { defineConfig } from "cf/config";

// A static site: there's no code on the server that could receive an invoice.
export default defineConfig({
  worker: {
    name: "cuadra",
    compatibilityDate: "2026-12-01",
    domains: ["cuadra.robertovillegas.com"],
    workersDev: false,
    previewUrls: false,
  },
});
