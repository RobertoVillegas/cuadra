import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { sampleFiles, sampleMetadata } from "../src/data/sample.ts";

const zip = (files: Record<string, string>) =>
  Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))));
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "application/zip", buffer });

/** Falla si la página deja un error en la consola o pide algo fuera de su propio sitio. */
function guard(page: Page) {
  const problems: Array<string> = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    const own = r.url().startsWith("http://127.0.0.1:3221/") || r.url().startsWith("blob:http://127.0.0.1:3221/");
    if (!own || r.method() !== "GET" || r.postData()) {
      problems.push(`${r.method()} ${r.url()}`);
    }
  });
  return () => expect(problems).toEqual([]);
}

test("el ejemplo carga, se filtra y se exporta", async ({ page }) => {
  const check = guard(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Ver un ejemplo" }).click();
  await expect(page.getByLabel("RFC")).toHaveValue("DEM010101AA1");
  await expect(page.locator(".progress")).toHaveCount(0);
  await expect(page.locator(".verdict-line")).toContainText("de IVA en riesgo");
  await expect(page.locator(".risks")).toContainText("Proveedor en la lista negra");
  await expect(page.getByText(/Lista 69-B del SAT con corte al \d+ de/)).toBeVisible();
  await expect(page.getByRole("table", { name: "Riesgos" })).toContainText("LIMPIEZA RECHINANDO");

  await page.getByRole("tab", { name: "IVA del mes" }).click();
  await page.getByRole("button", { name: "marzo de 2025" }).click();
  await expect(page.getByLabel("Periodo", { exact: true })).toHaveValue("2025-03");
  await expect(page.locator(".statement .is-result")).toContainText("Sin lo que está en riesgo");
  await page.getByRole("tab", { name: "Totales" }).click();
  await expect(page.locator(".is-net")).toContainText("Cuadra");
  await page.getByRole("tab", { name: /Proveedores/ }).click();
  await page.getByRole("button", { name: /PAPELERÍA/ }).click();
  await expect(page.getByRole("tab", { name: /Facturas/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("searchbox")).toHaveValue("PAX010101AA2");

  await page.getByRole("radio", { name: /Emitidas/ }).check();
  await expect(page.getByRole("tab", { name: /Clientes/ })).toBeVisible();
  await page.getByLabel("Periodo", { exact: true }).selectOption("2025-03");

  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar a Excel" }).click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe("cuadra-emitidas-2025-03.xlsx");
  expect(Object.keys(unzipSync(await readFile(await saved.path())))).toContain("xl/worksheets/sheet6.xml");
  check();
});

test("cruza tus facturas con la lista real del SAT", async ({ page }) => {
  // Un RFC cualquiera de la lista publicada, puesto en una factura inventada.
  const list = await readFile(new URL("../public/listas/69b.txt", import.meta.url), "utf8");
  const [rfc] = list
    .split("\n")
    .find((line) => /,D,/.test(line))!
    .split(",");
  const xml = sampleFiles(40).find((f) => f.xml.includes('Receptor Rfc="DEM010101AA1"') && f.xml.includes('MetodoPago="PUE"'))!.xml;
  await page.goto("/");
  await page
    .locator("input[type=file]")
    .setInputFiles([file("sat.zip", zip({ "a.xml": xml.replace(/Emisor Rfc="[^"]+"/, `Emisor Rfc="${rfc}"`) }))]);
  await page.getByLabel("RFC").selectOption("DEM010101AA1");
  await expect(page.getByText(/Está como definitivo en la lista 69-B/)).toBeVisible();
});

test("con los metadatos marca las canceladas, vengan antes o después de los XML", async ({ page }) => {
  const [bill] = sampleFiles(40).filter((f) => f.xml.includes('Receptor Rfc="DEM010101AA1"') && f.xml.includes('MetodoPago="PUE"'));
  const metadata = sampleMetadata([bill!]).replace(/~1~(\r\n)$/, "~0~2025-11-03 08:00:00$1");
  const input = page.locator("input[type=file]");
  await page.goto("/");
  await input.setInputFiles([file("metadatos.zip", zip({ "ABC_01.txt": metadata }))]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ahora suelta los XML");
  await input.setInputFiles([file("sat.zip", zip({ "a.xml": bill!.xml }))]);
  await page.getByLabel("RFC").selectOption("DEM010101AA1");
  await expect(page.getByText("Se canceló el 03/11/2025, según los metadatos del SAT")).toBeVisible();
  await page.getByRole("tab", { name: "Totales" }).click();
  await expect(page.getByText(/No entran en la suma: 1 CFDI cancelado/)).toBeVisible();

  await page.getByRole("button", { name: "Empezar de nuevo" }).click();
  await input.setInputFiles([file("sat.zip", zip({ "a.xml": bill!.xml }))]);
  await page.getByLabel("RFC").selectOption("DEM010101AA1");
  await expect(page.getByText("El XML no lo dice. Suelta también los metadatos del SAT")).toBeVisible();
  await input.setInputFiles([{ name: "metadatos.txt", mimeType: "text/plain", buffer: Buffer.from(metadata) }]);
  await expect(page.locator(".risks")).toContainText("Ya no es válida");
});

test("si la lista no carga, no dice que todo está bien", async ({ page }) => {
  await page.route("**/listas/69b.txt", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Ver un ejemplo" }).click();
  await expect(page.getByText("No se pudo cargar la lista 69-B")).toBeVisible();
  await expect(page.locator(".risks").getByText("Sin revisar")).toHaveCount(2);
});

test("lee un ZIP propio, avisa de lo repetido y de lo dañado", async ({ page }) => {
  const check = guard(page);
  const xml = sampleFiles(1)[0]!.xml;
  await page.goto("/");
  const input = page.locator("input[type=file]");
  await input.setInputFiles([file("sat.zip", zip({ "a.xml": xml, "copia/a.xml": xml, "rota.xml": xml.slice(0, 900) }))]);
  await expect(page.getByRole("tab", { name: "Facturas 1" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Otros problemas 2" })).toBeVisible();
  await page.getByRole("tab", { name: /Otros problemas/ }).click();
  await expect(page.getByText("Es la misma que a.xml. Se cuenta una vez")).toBeVisible();
  await expect(page.getByText("El XML está dañado o incompleto")).toBeVisible();

  await input.setInputFiles([file("otro.zip", zip({ "b.xml": xml }))]);
  await expect(page.getByRole("tab", { name: "Otros problemas 3" })).toBeVisible();
  await page.getByRole("button", { name: "Empezar de nuevo" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("¿Qué facturas no vas a poder deducir?");
  check();
});

test("si no hay ninguna factura, lo dice y explica por qué", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").setInputFiles([file("fotos.zip", zip({ "a.pdf": "x" })), file("notas.txt", Buffer.from("x"))]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No hay facturas en esos archivos");
  await expect(page.getByText("El ZIP no trae facturas ni metadatos")).toBeVisible();
  await expect(page.getByRole("button", { name: "Exportar a Excel" })).toBeDisabled();
});

test("si el WASM no carga, el respaldo da lo mismo", async ({ page }) => {
  const net = async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "Ver un ejemplo" }).click();
    await expect(page.locator(".progress")).toHaveCount(0, { timeout: 20_000 });
    await page.getByRole("tab", { name: "Totales" }).click();
    return (await page.locator(".is-net").innerText()) + (await page.locator(".risks").innerText());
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
  for (const name of [/Riesgos/, /IVA/, /Proveedores/, /Facturas/, /Otros problemas/]) {
    await page.getByRole("tab", { name }).click();
    await expect(page.locator("#panel .row, #panel tr").filter({ visible: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // Cada fila mide lo que ocupa: si no, se enciman.
    const spills = await page
      .locator(".rows-body .row")
      .evaluateAll((rows) => rows.filter((r) => r.scrollHeight > r.clientHeight + 1).length);
    expect(spills).toBe(0);
  }
});
