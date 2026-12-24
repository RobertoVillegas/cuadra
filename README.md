# Cuadra

Arrastras el ZIP de facturas del SAT y ves si cuadran: IVA, retenciones, repetidas, diferencias y totales por proveedor o cliente. Exporta todo a Excel. Las facturas se leen dentro de tu navegador y no salen de tu equipo.

![Resumen de facturas recibidas, con el renglón que no cuadra](docs/captura.png)

Los datos de la captura son inventados. Salen del botón **Ver un ejemplo**.

## Qué revisa

- **Total:** subtotal − descuento + impuestos − retenciones tiene que dar el total, al centavo. Cuenta impuestos locales y cargos de aerolínea.
- **Subtotal y descuento:** se comparan con la suma de los conceptos, redondeada a los decimales de la moneda.
- **Repetidas:** cada UUID se cuenta una vez, aunque venga en otro ZIP. Si dos archivos comparten UUID con datos distintos, lo dice.
- **Moneda:** convierte a pesos con el tipo de cambio de cada factura. Si falta, avisa y no la suma.
- **Archivos dañados:** XML cortado, ZIP corrupto, con contraseña o versiones anteriores a la 3.3.

Lee CFDI 3.3 y 4.0 en ZIP (también uno dentro de otro), carpetas y XML sueltos.

## Lo que no hace

- No consulta al SAT: el XML no dice si una factura se canceló después.
- No liga cada PPD con sus complementos de pago. Los pagos se suman aparte.
- No calcula tus impuestos ni sustituye a tu contador.

## Desarrollo

```sh
mise install && bun install
bun run dev      # http://127.0.0.1:3220
bun run verify   # formato, lint, tipos, pruebas, build y navegador
bun run bench    # mide contra otros lectores
bun run motor    # prueba y compila el motor en Docker
```

`bun run build` deja un sitio estático en `dist/`. El servidor debe mandar los encabezados de `dist/_headers` (Cloudflare lo hace solo): son los que impiden que la página se conecte a otro sitio.

| Ruta          | Qué es                                                |
| ------------- | ----------------------------------------------------- |
| `engine/`     | El motor, en Blood, y su WASM compilado               |
| `src/reader/` | ZIP, worker, puente con el motor y lector de respaldo |
| `src/data/`   | Cuentas, revisiones, Excel y facturas de ejemplo      |
| `src/app/`    | La pantalla                                           |

## El motor

Descomprime, verifica el CRC y lee los XML. Está escrito en [Blood](https://blood-lang.org) 0.0.21 y compilado a WebAssembly: 82 KB comprimido y sin ninguna importación, así que no puede leer disco ni red.

20,000 facturas (ZIP de 64 MB) en Node 24, con una MacBook Pro M1 Pro:

| Lector                                          | Mediana |
| ----------------------------------------------- | ------- |
| Motor en Blood: abrir, leer y revisar           | 0.5 s   |
| Respaldo en TypeScript: lo mismo                | 2.7 s   |
| `fflate` + `fast-xml-parser`: solo abrir y leer | 2.5 s   |

Blood es pre-alpha y sus autores piden no usarlo en producción. Por eso queda en un módulo aislado y con red de seguridad:

- Si el WASM no carga o truena, `src/reader/fallback.ts` lee ese lote.
- Las pruebas exigen que los dos lectores den lo mismo en 1,500 facturas, en casos difíciles y en miles de XML dañados al azar.
