# Cuadra

**Arrastra el ZIP de facturas del SAT y ve en segundos si cuadran.** Tus facturas se leen dentro del navegador y no salen de tu equipo.

### [Abrir Cuadra](https://cuadra.robertovillegas.com)

![Resumen de facturas recibidas, con los renglones que no cuadran](docs/captura.png)

Los datos de la captura son inventados. Son los del botón **Ver un ejemplo**.

## Por qué usarla

- **Privada:** no hay cuenta, ni servidor que reciba tus facturas. El navegador tiene bloqueado conectarse a cualquier otro sitio, y al cerrar la pestaña no queda nada guardado.
- **Rápida:** 100,000 facturas cargaron en 2.8 segundos en una MacBook Pro M1 Pro.
- **Sin instalar nada:** es una página web. Se probó en Chrome y en el motor de Safari.
- **Explica cada problema:** no solo marca la factura, también dice qué importe no coincide y por cuánto.

## Qué entra

| Entrada                | Detalle                                                   |
| ---------------------- | --------------------------------------------------------- |
| ZIP del SAT            | Uno o varios, también un ZIP dentro de otro               |
| Carpetas y XML sueltos | Se pueden arrastrar juntos                                |
| CFDI 3.3 y 4.0         | Ingreso, egreso, pago, nómina y traslado                  |
| Otras monedas          | Se convierten a pesos con el tipo de cambio de la factura |

No lee PDF, metadatos en TXT ni CFDI 3.2 o anteriores.

## Qué sale

| Salida                     | Qué trae                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| **Resumen**                | Subtotal, descuento, IVA, IEPS, retenciones y total, separado en PUE, PPD y notas de crédito |
| **Proveedores o clientes** | Los mismos totales por RFC                                                                   |
| **Facturas**               | Una fila por CFDI, con buscador                                                              |
| **Por revisar**            | Lo que no cuadra, lo repetido y lo que no se pudo leer, con el motivo                        |

Todo se filtra por RFC, mes, recibidas o emitidas, y se exporta a un Excel con esas cuatro hojas.

### Un ejemplo

Entra una factura con estos importes:

```xml
<cfdi:Comprobante Version="4.0" SubTotal="1000.00" Total="1169.00" …>
  <cfdi:Traslado Impuesto="002" Importe="160.00"/>
```

Y sale en **Por revisar**:

> **El total no cuadra.** El total dice $1,169.00 y sus partes suman $1,160.00

## Qué revisa

- **Total:** subtotal − descuento + impuestos − retenciones, al centavo. Cuenta impuestos locales y cargos de aerolínea.
- **Subtotal y descuento:** contra la suma de los conceptos, redondeada a los decimales de la moneda.
- **Repetidas:** cada UUID se cuenta una vez, aunque venga en otro ZIP. Si dos archivos comparten UUID con datos distintos, lo dice.
- **Tipo de cambio:** si falta, avisa y no suma la factura.
- **Archivos dañados:** XML cortado, ZIP corrupto o con contraseña.

## Comparativa

### Contra otras formas de revisar

|                                 | Cuadra | Abrir los XML uno por uno | Programa de descarga masiva |
| ------------------------------- | ------ | ------------------------- | --------------------------- |
| Suma y revisa miles de facturas | Sí     | No                        | Depende del programa        |
| Instalación o cuenta            | No     | No                        | Normalmente sí              |
| Baja las facturas del SAT       | **No** | No                        | Sí                          |
| Consulta si están canceladas    | **No** | No                        | Depende del programa        |

Cuadra no sustituye a un programa de descarga: empieza cuando ya tienes el ZIP.

### Velocidad

20,000 facturas en un ZIP de 64 MB, con Node 24 en una MacBook Pro M1 Pro. Mediana de 5 corridas:

| Lector                       | Qué hace              | Tiempo    |
| ---------------------------- | --------------------- | --------- |
| **Motor en Blood**           | Abrir, leer y revisar | **0.5 s** |
| Respaldo en TypeScript       | Abrir, leer y revisar | 2.7 s     |
| `fflate` + `fast-xml-parser` | Solo abrir y leer     | 2.5 s     |

Se repite con `bun run bench`.

## Lo que no hace

- No consulta al SAT: el XML no dice si una factura se canceló después.
- No liga cada PPD con sus complementos de pago. Los pagos se suman aparte.
- No calcula tus impuestos ni sustituye a tu contador.

## Cómo funciona

```
ZIP o XML ──► worker ──► motor en Blood (WASM) ──► cuentas y revisión ──► pantalla y Excel
                              │ si falla
                              └──► lector en TypeScript
```

El motor descomprime, verifica el CRC y lee los XML. Está escrito en [Blood](https://blood-lang.org) 0.0.21 y pesa 82 KB comprimido. No importa ninguna función, así que no puede leer disco ni red.

Blood es pre-alpha y sus autores piden no usarlo en producción. Por eso queda aislado y con dos redes de seguridad:

- Si el WASM no carga o truena, el lector en TypeScript procesa ese lote.
- Las pruebas exigen que los dos lectores den lo mismo en 1,500 facturas, en casos difíciles y en XML dañados al azar.

## Desarrollo

```sh
mise install && bun install
bun run dev      # http://127.0.0.1:3220
bun run verify   # formato, lint, tipos, pruebas, build y navegador
bun run motor    # prueba y compila el motor en Docker
bun run deploy   # verifica y publica en Cloudflare
```

`bun run build` deja un sitio estático en `dist/`. Si lo publicas en otro lado, el servidor debe mandar los encabezados de `dist/_headers`: son los que bloquean las conexiones a otros sitios.

| Ruta          | Qué es                                                |
| ------------- | ----------------------------------------------------- |
| `engine/`     | El motor en Blood y su WASM compilado                 |
| `src/reader/` | ZIP, worker, puente con el motor y lector de respaldo |
| `src/data/`   | Cuentas, revisiones, Excel y facturas de ejemplo      |
| `src/app/`    | La pantalla                                           |
