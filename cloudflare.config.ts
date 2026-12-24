import { defineConfig } from "cf/config";

// Sitio estático: no hay código en el servidor que pueda recibir una factura.
export default defineConfig({
  worker: {
    name: "cuadra",
    compatibilityDate: "2026-12-01",
    domains: ["cuadra.robertovillegas.com"],
    workersDev: false,
    previewUrls: false,
  },
});
