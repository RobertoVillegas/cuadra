# Cuadra

**¿Qué facturas no vas a poder deducir?** Suelta el ZIP del SAT y ve cuánto dinero tienes en riesgo y con qué proveedores. Tus facturas se leen dentro del navegador y no salen de tu equipo.

### [Abrir Cuadra](https://cuadra.robertovillegas.com)

![Dinero en riesgo: proveedores en la lista negra, pagos en efectivo y complementos que faltan](docs/captura.png)

Los datos de la captura son inventados. Son los del botón **Ver un ejemplo**.

## Qué detecta

Una factura puede estar bien hecha y aun así no servirte para deducir:

|                  | Qué busca                                           | Por qué importa                                                          |
| ---------------- | --------------------------------------------------- | ------------------------------------------------------------------------ |
| **En riesgo**    | Factura cancelada, si sueltas los metadatos del SAT | Ya no es válida                                                          |
|                  | Proveedor **definitivo** en la lista 69-B           | Sus facturas "no producen ni produjeron efecto fiscal alguno" (CFF 69-B) |
|                  | Más de $2,000 pagados en efectivo                   | No se deduce (LISR 27, fracción III)                                     |
|                  | Combustible pagado en efectivo, de cualquier monto  | No se deduce (LISR 27, fracción III)                                     |
| **Por resolver** | PPD sin complemento de pago, o pagada a medias      | El IVA se acredita hasta que se paga (LIVA 5, fracción III)              |
|                  | Proveedor **presunto** en la lista 69-B             | Todavía puede aclararlo                                                  |

En las facturas que emites, avisa de los complementos de pago que faltan.

También separa lo repetido, los archivos dañados y las sumas que no coinciden. Esto último casi nunca pasa: antes de timbrar una factura ya se valida que cuadre.

## Por qué usarla

- **Privada:** no hay cuenta ni servidor que reciba tus facturas. El navegador tiene bloqueado conectarse a cualquier otro sitio, y al cerrar la pestaña no queda nada guardado.
- **Con la lista vigente:** se revisa todos los días si el SAT publicó una nueva. La fecha de corte siempre está a la vista.
- **Un año completo de una vez:** no hay límite de archivos ni de meses, y entra directo al ZIP.
- **En pesos:** no solo marca la factura, también suma cuánta deducción y cuánto IVA están en juego.
- **Rápida:** 20,000 facturas en medio segundo.

## Qué entra

| Entrada                | Detalle                                                     |
| ---------------------- | ----------------------------------------------------------- |
| ZIP del SAT            | Uno o varios, también un ZIP dentro de otro                 |
| Carpetas y XML sueltos | Se pueden arrastrar juntos                                  |
| CFDI 3.3 y 4.0         | Ingreso, egreso, pago, nómina y traslado                    |
| Otras monedas          | Se convierten a pesos con el tipo de cambio de la factura   |
| Metadatos del SAT      | Opcional, en ZIP o TXT. Es lo único que dice qué se canceló |

Incluye los meses siguientes a tus facturas PPD: el complemento de pago suele llegar después. No lee PDF ni CFDI 3.2 o anteriores.

## Qué sale

| Salida                     | Qué trae                                                                          |
| -------------------------- | --------------------------------------------------------------------------------- |
| **Riesgos**                | Cada factura con problema, el motivo, la deducción y el IVA en juego              |
| **Proveedores o clientes** | Totales por RFC, primero los de más riesgo                                        |
| **Facturas**               | Una fila por CFDI, con buscador                                                   |
| **Totales**                | Subtotal, IVA, IEPS, retenciones y total, separado en PUE, PPD y notas de crédito |
| **Otros problemas**        | Lo repetido, lo dañado y lo que no suma                                           |

Todo se filtra por RFC, mes, recibidas o emitidas, y se exporta a Excel.

## La lista 69-B

Es la relación de contribuyentes que, según el SAT, facturan operaciones simuladas. [`lista-69b.yml`](.github/workflows/lista-69b.yml) la busca todos los días en la [página de datos abiertos del SAT](https://www.sat.gob.mx/minisitio/DatosAbiertos/contribuyentes_publicados.html):

1. Si no cambió, no hace nada.
2. Si cambió, la guarda en `public/listas/69b.txt` y Cloudflare publica el sitio con ella.
3. Si el SAT cambió el formato, la lista viene incompleta o es más vieja, falla y se queda la anterior.

Solo se publica el RFC, su situación y la fecha. El corte del SAT va semanas atrás de lo que publica el Diario Oficial, así que **no aparecer en la lista no garantiza nada**. Si pasan más de 75 días sin una lista nueva, Cuadra lo avisa.

## Lo que no hace

- No consulta al SAT. Sin los metadatos no sabe qué se canceló, y con ellos solo sabe lo que decían el día que los descargaste.
- No conoce las excepciones, como los pagos en zonas rurales sin servicios financieros.
- Solo sabe lo que dice el XML. Si pagaste en efectivo y la factura dice transferencia, no se entera.
- Un complemento que no soltaste cuenta como faltante. Tampoco descuenta notas de crédito de una PPD.
- No es asesoría fiscal ni sustituye a tu contador.

## Velocidad

20,000 facturas en un ZIP de 64 MB, con Node 24 en una MacBook Pro M1 Pro. Mediana de 5 corridas de `bun run bench`:

| Lector                       | Qué hace                 | Tiempo    |
| ---------------------------- | ------------------------ | --------- |
| **Motor en Blood**           | Abrir, leer y clasificar | **0.5 s** |
| Respaldo en TypeScript       | Abrir, leer y clasificar | 2.8 s     |
| `fflate` + `fast-xml-parser` | Solo abrir y leer        | 2.5 s     |

## Cómo funciona

```
ZIP o XML ──► worker ──► motor en Blood (WASM) ──► riesgos y totales ──► pantalla y Excel
                              │ si falla
                              └──► lector en TypeScript
```

El motor descomprime, verifica el CRC y lee los XML. Está escrito en [Blood](https://blood-lang.org) 0.0.21 y pesa 86 KB comprimido. No importa ninguna función, así que no puede leer disco ni red.

Blood es pre-alpha y sus autores piden no usarlo en producción. Por eso queda aislado y con dos redes de seguridad:

- Si el WASM no carga o truena, el lector en TypeScript procesa ese lote.
- Las pruebas exigen que los dos lectores den lo mismo en 1,500 facturas, en casos difíciles y en XML dañados al azar.

## Desarrollo

```sh
mise install && bun install
bun run dev      # http://127.0.0.1:3220
bun run verify   # formato, lint, tipos, pruebas, build y navegador
bun run motor    # prueba y compila el motor en Docker
bun run lista    # baja la lista 69-B vigente
```

Cada cambio en `main` se publica solo con Workers Builds, después de pasar `bun run check`.

`bun run build` deja un sitio estático en `dist/`. Si lo publicas en otro lado, el servidor debe mandar los encabezados de `dist/_headers`: son los que bloquean las conexiones a otros sitios.

| Ruta          | Qué es                                                |
| ------------- | ----------------------------------------------------- |
| `engine/`     | El motor en Blood y su WASM compilado                 |
| `src/reader/` | ZIP, worker, puente con el motor y lector de respaldo |
| `src/data/`   | Cuentas, revisiones, Excel y facturas de ejemplo      |
| `src/app/`    | La pantalla                                           |
