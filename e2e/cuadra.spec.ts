import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { sampleFiles } from "../src/data/sample.ts";

const zip = (files: Record<string, string>) =>
  Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))));
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "application/zip", buffer });

/** Falla si la página deja un error en la consola o pide algo fuera de su propio sitio. */
function guard(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    const own = r.url().startsWith("http://127.0.0.1:3221/") || r.url().startsWith("blob:http://127.0.0.1:3221/");
    if (!own || r.method() !== "GET" || r.postData()) problems.push(`${r.method()} ${r.url()}`);
  });
  return () => expect(problems).toEqual([]);
}

test("el ejemplo carga, se filtra y se exporta", async ({ page }) => {
  const check = guard(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Ver un ejemplo" }).click();
  await expect(page.getByLabel("RFC")).toHaveValue("DEM010101AA1");
  await expect(page.locator(".progress")).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Por revisar" })).toContainText("El total no cuadra");
  await expect(page.locator(".is-net .off")).toBeVisible();

  await page.getByRole("tab", { name: /Proveedores/ }).click();
  await page.getByRole("button", { name: /PAPELERÍA/ }).click();
  await expect(page.getByRole("tab", { name: /Facturas/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("searchbox")).toHaveValue("PAX010101AA2");

  await page.getByRole("radio", { name: /Emitidas/ }).check();
  await expect(page.getByRole("tab", { name: /Clientes/ })).toBeVisible();
  await page.getByLabel("Periodo").selectOption("2025-03");

  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar a Excel" }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe("cuadra-emitidas-2025-03.xlsx");
  expect(Object.keys(unzipSync(await readFile(await saved.path())))).toContain("xl/worksheets/sheet4.xml");
  check();
});

test("lee un ZIP propio, avisa de lo repetido y de lo dañado", async ({ page }) => {
  const check = guard(page);
  const xml = sampleFiles(1)[0]!.xml;
  await page.goto("/");
  const input = page.locator("input[type=file]");
  await input.setInputFiles([file("sat.zip", zip({ "a.xml": xml, "copia/a.xml": xml, "rota.xml": xml.slice(0, 900) }))]);
  await expect(page.getByRole("tab", { name: "Facturas 1" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Por revisar 2" })).toBeVisible();
  await expect(page.getByText("Es la misma que a.xml. Se cuenta una vez")).toBeVisible();
  await expect(page.getByText("El XML está dañado o incompleto")).toBeVisible();

  await input.setInputFiles([file("otro.zip", zip({ "b.xml": xml }))]);
  await expect(page.getByRole("tab", { name: "Por revisar 3" })).toBeVisible();
  await page.getByRole("button", { name: "Empezar de nuevo" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Suelta aquí el ZIP de facturas del SAT");
  check();
});

test("si no hay ninguna factura, lo dice y explica por qué", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles([file("fotos.zip", zip({ "a.pdf": "x" })), file("notas.txt", Buffer.from("x"))]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No hay facturas en esos archivos");
  await expect(page.getByText("El ZIP no trae archivos XML")).toBeVisible();
  await expect(page.getByRole("button", { name: "Exportar a Excel" })).toBeDisabled();
});

test("si el WASM no carga, el respaldo da lo mismo", async ({ page }) => {
  const net = async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "Ver un ejemplo" }).click();
    await expect(page.locator(".progress")).toHaveCount(0, { timeout: 20_000 });
    return page.locator(".is-net").innerText();
  };
  const fast = await net();
  await page.route("**/*.wasm", (route) => route.abort());
  expect(await net()).toBe(fast);
});

test("el navegador bloquea cualquier envío a otro sitio", async ({ page, request }) => {
  await page.goto("/");
  const sent = await page.evaluate(() =>
    fetch("https://example.com/", { method: "POST", body: "factura" }).then(
      () => true,
      () => false,
    ),
  );
  expect(sent).toBe(false);
  const headers = await request.get("/_headers");
  const text = await headers.text();
  expect(text).toContain("connect-src 'self'");
  expect(text).toContain("no-transform");
});

test("en un teléfono nada se sale de la pantalla", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "Ver un ejemplo" }).click();
  for (const name of [/Por revisar/, /Proveedores/, /Facturas/]) {
    await page.getByRole("tab", { name }).click();
    await expect(page.locator(".rows-body .row").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // Cada fila mide lo que ocupa: si no, se enciman.
    const spills = await page
      .locator(".rows-body .row")
      .evaluateAll((rows) => rows.filter((r) => r.scrollHeight > r.clientHeight + 1).length);
    expect(spills).toBe(0);
  }
});
