import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { BLACKLIST_PATH, parseBlacklist } from "../src/data/blacklist.ts";
import { endOfTerm, termFrom } from "../src/data/deadline.ts";
import { sampleFiles, sampleMetadata } from "../src/data/sample.ts";

const SITE = "http://127.0.0.1:3221/";
const ME = "DEM010101AA1";

const upload = (name: string, buffer: Buffer) => ({ name, mimeType: "application/octet-stream", buffer });
const zip = (name: string, files: Record<string, string>) => {
  const entries = Object.entries(files).map(([path, text]) => [path, strToU8(text)] as const);
  return upload(name, Buffer.from(zipSync(Object.fromEntries(entries))));
};
const fileInput = (page: Page) => page.locator("input[type=file]");

/** A purchase already paid, so nothing is wrong with it. */
function samplePurchase() {
  const found = sampleFiles(40).find(({ xml }) => xml.includes(`Receptor Rfc="${ME}"`) && xml.includes('MetodoPago="PUE"'));
  if (!found) {
    throw new Error("The sample has no paid purchase");
  }
  return found;
}

/** Fails if the page logs an error or asks for anything outside its own site. */
function watch(page: Page): () => void {
  const problems: Array<string> = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", ({ message }) => problems.push(message));
  page.on("request", (request) => {
    const isOwn = request.url().startsWith(SITE) || request.url().startsWith(`blob:${SITE}`);
    if (!isOwn || request.method() !== "GET" || request.postData()) {
      problems.push(`${request.method()} ${request.url()}`);
    }
  });
  return () => expect(problems).toEqual([]);
}

async function openSample(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "Ver un ejemplo" }).click();
  await expect(page.getByLabel("RFC")).toHaveValue(ME);
  await expect(page.locator(".progress")).toHaveCount(0, { timeout: 20_000 });
}

test("the sample loads, filters and exports", async ({ page }) => {
  const check = watch(page);
  await openSample(page);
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

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar a Excel" }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe("cuadra-emitidas-2025-03.xlsx");
  expect(Object.keys(unzipSync(await readFile(await saved.path())))).toContain("xl/worksheets/sheet6.xml");
  check();
});

test("a risk leads to its invoices, and back to all of them", async ({ page }) => {
  await openSample(page);
  const rows = page.getByRole("table", { name: "Riesgos" }).getByRole("row");
  await page.getByRole("button", { name: "Pagada en efectivo" }).click();
  await expect(page.getByRole("heading", { name: /^Pagada en efectivo/ })).toBeInViewport();
  await expect(rows.filter({ hasText: "Pagada en efectivo por" }).first()).toBeVisible();
  await expect(rows.filter({ hasText: "lista 69-B" })).toHaveCount(0);
  await page.getByRole("button", { name: "Ver todos los riesgos" }).click();
  await expect(
    rows
      .filter({ hasText: "lista 69-B" })
      .or(rows.filter({ hasText: "Se canceló" }))
      .first(),
  ).toBeVisible();
});

test("tells how long is left to respond for a recently blacklisted supplier", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 25, 12));
  await openSample(page);
  const deadlines = page.locator(".deadlines");
  await expect(deadlines).toContainText("Todavía estás a tiempo con 1 proveedor de la lista negra");
  await expect(deadlines.getByRole("row", { name: /LIMPIEZA RECHINANDO/ })).toContainText(/19 de enero de 2027\s*en 25 días/);
  await expect(deadlines.getByRole("row", { name: /LIMPIEZA RECHINANDO/ })).toContainText(/3 de febrero de 2027\s*en 40 días/);

  // The term doesn't depend on the month being looked at, and neither do the invoices behind it.
  await page.getByLabel("Periodo", { exact: true }).selectOption("2025-03");
  await deadlines.getByRole("button", { name: /LIMPIEZA RECHINANDO/ }).click();
  await expect(page.getByRole("searchbox")).toHaveValue("LIX010101AA7");
  await expect(page.getByLabel("Periodo", { exact: true })).toHaveValue("");
});

test("tells someone in RESICO whether the 7% VAT would have cost less", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2027, 0, 10, 12));
  await openSample(page);
  await page.getByRole("tab", { name: "IVA del mes" }).click();
  const panel = page.locator(".flat-rate");
  await expect(panel.getByRole("heading")).toHaveText(/Con el 7 % habrías pagado al menos \$[\d,]+ más de IVA, pero quizá menos ISR/);
  await expect(panel).toContainText("de enero de 2025 a diciembre de 2025");

  // A supplier of the sample isn't in RESICO: there's nothing to choose.
  await page.getByLabel("RFC").selectOption("FEX010101AA1");
  await expect(page.locator(".vat")).toBeVisible();
  await expect(panel).toHaveCount(0);

  // The option only exists during 2027.
  await page.clock.setFixedTime(new Date(2028, 0, 1, 12));
  await openSample(page);
  await page.getByRole("tab", { name: "IVA del mes" }).click();
  await expect(page.locator(".months")).toBeVisible();
  await expect(panel).toHaveCount(0);
});

test("the calculator answers with three figures and sends none", async ({ page }) => {
  const check = watch(page);
  await page.clock.setFixedTime(new Date(2027, 0, 10, 12));
  await page.goto("/");
  await page.getByRole("link", { name: "Calcúlalo con tres datos" }).click();
  await expect(page).toHaveURL(/\/iva-7\/$/);
  const [withheld, others] = [page.getByLabel(/que te retienen IVA/), page.getByLabel(/demás clientes/)];
  const result = page.getByRole("region", { name: "Resultado" });
  const heading = result.getByRole("heading");

  await withheld.fill("0");
  await others.fill("116,000");
  await expect(result).toContainText("Llena los tres datos");
  await page.getByLabel(/Cuánto gastas/).fill("23,200");
  await expect(heading).toHaveText("Te conviene el 7 %: pagarías $69,600 menos de IVA al año");
  await expect(result).toContainText("Deja de convenirte si en el año acreditas $108,000 de IVA o más");
  await expect(result).toContainText("cobras unos $100,000 al mes antes de IVA y acreditas unos $3,200 de IVA");

  // The other way of answering starts empty, and each one keeps its own.
  await page.getByRole("radio", { name: "Montos sin IVA" }).check();
  await expect(others).toHaveValue("");
  await withheld.fill("0");
  await others.fill("100000");
  const credited = page.getByLabel(/IVA acreditas/);
  await credited.fill("12800");
  await expect(heading).toHaveText("No te conviene el 7 %: pagarías $45,600 más de IVA al año");
  await withheld.fill("100000");
  await others.fill("0");
  await credited.fill("6000");
  await expect(heading).toHaveText("No es claro si te conviene el 7 %");
  await expect(result).toContainText("Depende de si puedes recuperar");
  await withheld.fill("0");
  await expect(result).toContainText("con 0 no hay nada que comparar");

  await withheld.fill("100000,5");
  await others.focus();
  await expect(page.getByText("Escribe solo la cantidad")).toBeVisible();
  await expect(withheld).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("radio", { name: "Lo que me depositan" }).check();
  await expect(others).toHaveValue("116,000");
  await expect(page.getByText("Escribe solo la cantidad")).toHaveCount(0);
  check();
});

test("each question of the calculator explains itself", async ({ page }) => {
  const check = watch(page);
  await page.goto("/iva-7/");
  const title = page.getByRole("heading", { level: 1 });
  const button = page.getByRole("button", { name: "Ayuda sobre retenciones" });
  const tip = page.locator("#withheld-help");
  await expect(tip).toBeHidden();

  // With the pointer it comes and goes, and can be read without leaving.
  await button.hover();
  await expect(tip).toContainText("Escribe 10,408.33");
  await expect(tip).toBeVisible();
  await tip.hover();
  await page.waitForTimeout(300);
  await expect(tip).toBeVisible();
  await title.hover();
  await expect(tip).toBeHidden();

  // A click keeps it open until the next one.
  await button.click();
  await title.hover();
  await page.waitForTimeout(300);
  await expect(tip).toBeVisible();
  await button.click();
  await expect(tip).toBeHidden();
  await title.hover();

  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await expect(button).toHaveAttribute("aria-expanded", "false");

  // Each way of answering has its own examples, and none leaves a small screen.
  await page.setViewportSize({ width: 320, height: 568 });
  for (const mode of ["Lo que me depositan", "Montos sin IVA"]) {
    await page.getByRole("radio", { name: mode }).check();
    for (const name of ["Ayuda sobre retenciones", "Ayuda sobre quien no retiene", "Ayuda sobre gastos"]) {
      await page.getByRole("button", { name }).click();
      const shown = page.locator(".tip:popover-open");
      await expect(shown).toHaveCount(1);
      await expect(shown).toContainText("Ejemplo:");
      await expect(shown).toContainText(name === "Ayuda sobre gastos" ? "gasolina" : "Escribe");
      await expect(shown).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
    }
  }
  check();
});

test("each page has its own image to be shared with", async ({ page }) => {
  for (const [path, image] of [
    ["/", "/og/portada.png"],
    ["/iva-7/", "/og/iva-7.png"],
  ] as const) {
    await page.goto(path);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", `https://cuadra.robertovillegas.com${image}`);
    const size = await page.evaluate(async (src) => {
      const found = new Image();
      found.src = src;
      await found.decode();
      return [found.naturalWidth, found.naturalHeight];
    }, image);
    expect(size).toEqual([1200, 630]);
  }
});

test("the calculator fits a phone, and goes away with the option", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.clock.setFixedTime(new Date(2027, 0, 10, 12));
  await page.goto("/iva-7/");
  for (const [label, value] of [
    [/que te retienen IVA/, "9,999,999"],
    [/demás clientes/, "9,999,999"],
    [/Cuánto gastas/, "0"],
  ] as const) {
    await page.getByLabel(label).fill(value);
  }
  await expect(page.getByRole("heading", { level: 2 })).toContainText("Te conviene");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.clock.setFixedTime(new Date(2028, 0, 1, 12));
  await page.goto("/iva-7/");
  await expect(page.getByText("Esta opción era solo para 2027")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Calcúlalo con tres datos" })).toHaveCount(0);
});

test("changing what the tab shows goes back to its start", async ({ page }) => {
  await openSample(page);
  await page.getByRole("tab", { name: /Facturas/ }).click();
  await page.mouse.wheel(0, 9000);
  await expect(page.getByRole("searchbox")).not.toBeInViewport();
  await page.getByRole("tab", { name: "IVA del mes" }).click();
  await expect(page.getByRole("button", { name: "enero de 2025" })).toBeInViewport();
  await page.getByRole("button", { name: "diciembre de 2025" }).click();
  await expect(page.getByRole("heading", { name: /de IVA por pagar/ })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Ver todos los meses" }).click();
  await expect(page.getByLabel("Periodo", { exact: true })).toHaveValue("");
});

test("your invoices never mix with the sample's", async ({ page }) => {
  await openSample(page);
  await fileInput(page).setInputFiles([zip("sat.zip", { "a.xml": samplePurchase().xml })]);
  await expect(page.getByRole("tab", { name: "Facturas 1", exact: true })).toBeVisible();
  await expect(page.getByText("Datos de ejemplo")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Agregar archivos" })).toBeVisible();
});

test("checks suppliers against the SAT's real list", async ({ page }) => {
  // Any RFC from the published list, put into a made-up invoice.
  const list = parseBlacklist(await readFile(new URL(`../public${BLACKLIST_PATH}`, import.meta.url), "utf8"));
  const [rfc] = [...list.people].find(([, { status }]) => status === "final") ?? [];
  const xml = samplePurchase().xml.replace(/Emisor Rfc="[^"]+"/, `Emisor Rfc="${rfc}"`);
  await page.goto("/");
  await fileInput(page).setInputFiles([zip("sat.zip", { "a.xml": xml })]);
  await page.getByLabel("RFC").selectOption(ME);
  await expect(page.getByText(/Está como definitivo en la lista 69-B/)).toBeVisible();
});

test("the term of a real supplier opens and closes", async ({ page }) => {
  const list = parseBlacklist(await readFile(new URL(`../public${BLACKLIST_PATH}`, import.meta.url), "utf8"));
  const inDof = [...list.people].filter(([, { status, isInDof }]) => status === "final" && isInDof);
  const [rfc, { date }] = inDof.toSorted(([, a], [, b]) => b.date.localeCompare(a.date))[0] ?? ["", { date: "" }];
  const { prove } = termFrom(date);
  const xml = samplePurchase().xml.replace(/Emisor Rfc="[^"]+"/, `Emisor Rfc="${rfc}"`);
  const openOn = async (day: string) => {
    await page.clock.setFixedTime(new Date(`${day}T12:00:00`));
    await page.goto("/");
    await fileInput(page).setInputFiles([zip("sat.zip", { "a.xml": xml })]);
    await page.getByLabel("RFC").selectOption(ME);
    await expect(page.locator(".verdict-line")).toContainText("en riesgo");
  };
  await openOn(prove);
  await expect(page.locator(".deadlines")).toContainText("hoy");
  await openOn(endOfTerm(prove, 1, { skipsSatDaysOff: false }));
  await expect(page.locator(".deadlines")).toHaveCount(0);
});

test("marks cancelled invoices whether the metadata comes before or after the XML", async ({ page }) => {
  const purchase = samplePurchase();
  const invoices = zip("sat.zip", { "a.xml": purchase.xml });
  const metadata = sampleMetadata([purchase]).replace(/~1~(\r\n)$/, "~0~2025-11-03 08:00:00$1");
  await page.goto("/");
  await fileInput(page).setInputFiles([zip("metadata.zip", { "ABC_01.txt": metadata })]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ahora suelta los XML");
  await fileInput(page).setInputFiles([invoices]);
  await page.getByLabel("RFC").selectOption(ME);
  await expect(page.getByText("Se canceló el 03/11/2025, según los metadatos del SAT")).toBeVisible();
  await page.getByRole("tab", { name: "Totales" }).click();
  await expect(page.getByText(/No entran en la suma: 1 CFDI cancelado/)).toBeVisible();

  await page.getByRole("button", { name: "Empezar de nuevo" }).click();
  await fileInput(page).setInputFiles([invoices]);
  await page.getByLabel("RFC").selectOption(ME);
  await expect(page.getByText("El XML no lo dice. Suelta también los metadatos del SAT")).toBeVisible();
  await fileInput(page).setInputFiles([upload("metadata.txt", Buffer.from(metadata))]);
  await expect(page.locator(".risks")).toContainText("Ya no es válida");
});

test("doesn't say everything is fine when the list fails to load", async ({ page }) => {
  await page.route(`**${BLACKLIST_PATH}`, (route) => route.abort());
  await openSample(page);
  await expect(page.getByText("No se pudo cargar la lista 69-B")).toBeVisible();
  await expect(page.locator(".risks").getByText("Sin revisar")).toHaveCount(2);
});

test("reads a ZIP and points out what is repeated or damaged", async ({ page }) => {
  const check = watch(page);
  const { xml } = samplePurchase();
  await page.goto("/");
  await fileInput(page).setInputFiles([zip("sat.zip", { "a.xml": xml, "copy/a.xml": xml, "broken.xml": xml.slice(0, 900) })]);
  await expect(page.getByRole("tab", { name: "Facturas 1" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Otros problemas 2" })).toBeVisible();
  await page.getByRole("tab", { name: /Otros problemas/ }).click();
  await expect(page.getByText("Es la misma que a.xml. Se cuenta una vez")).toBeVisible();
  await expect(page.getByText("El XML está dañado o incompleto")).toBeVisible();

  await fileInput(page).setInputFiles([zip("other.zip", { "b.xml": xml })]);
  await expect(page.getByRole("tab", { name: "Otros problemas 3" })).toBeVisible();
  await page.getByRole("button", { name: "Empezar de nuevo" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("¿Qué facturas no vas a poder deducir?");
  check();
});

test("explains why when there isn't a single invoice", async ({ page }) => {
  await page.goto("/");
  await fileInput(page).setInputFiles([zip("photos.zip", { "a.pdf": "x" }), upload("notes.txt", Buffer.from("x"))]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No hay facturas en esos archivos");
  await expect(page.getByText("El ZIP no trae facturas ni metadatos")).toBeVisible();
  await expect(page.getByRole("button", { name: "Exportar a Excel" })).toBeDisabled();
});

test("gives the same figures when the WASM doesn't load", async ({ page }) => {
  const readFigures = async () => {
    await openSample(page);
    const risks = await page.locator(".risks").innerText();
    await page.getByRole("tab", { name: "Totales" }).click();
    return [risks, await page.locator(".is-net").innerText()];
  };
  const fast = await readFigures();
  await page.route("**/*.wasm", (route) => route.abort());
  expect(await readFigures()).toEqual(fast);
});

test("the browser blocks sending anything to another site", async ({ page, request }) => {
  await page.goto("/");
  const wasSent = await page.evaluate(async () => {
    try {
      await fetch("https://example.com/", { method: "POST", body: "factura" });
      return true;
    } catch {
      return false;
    }
  });
  expect(wasSent).toBe(false);
  const headers = await (await request.get("/_headers")).text();
  expect(headers).toContain("connect-src 'self'");
  expect(headers).toContain("no-transform");
});

test("a phone shows what matters, and nothing overflows", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await openSample(page);
  await page.getByRole("tab", { name: /Proveedores/ }).click();
  await expect(page.locator(".is-risk").first()).toBeVisible();
  for (const name of [/Riesgos/, /IVA/, /Proveedores/, /Facturas/, /Totales/, /Otros problemas/]) {
    await page.getByRole("tab", { name }).click();
    await expect(page.locator("#panel .row, #panel tr").filter({ visible: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // Virtual rows have a fixed height: a taller one would cover the next.
    const overflowing = await page
      .locator(".rows-body .row")
      .evaluateAll((rows) => rows.filter((row) => row.scrollHeight > row.clientHeight + 1).length);
    expect(overflowing).toBe(0);
  }
});
