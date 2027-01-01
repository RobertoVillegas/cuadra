# Cuadra

**¿Qué facturas no vas a poder deducir?** Suelta el ZIP del SAT y ve cuánto dinero tienes en riesgo y con qué proveedores. Tus facturas se leen dentro del navegador y no salen de tu equipo.

### [Abrir Cuadra](https://cuadra.robertovillegas.com)

![Dinero en riesgo: facturas canceladas, proveedores en la lista negra, pagos en efectivo y complementos que faltan](docs/risks.png)

Los datos de la captura son inventados. Son los del botón **Ver un ejemplo**.

## Qué detecta

Una factura puede estar bien hecha y aun así no servirte para deducir:

|                  | Qué busca                                          | Por qué importa                                                          |
| ---------------- | -------------------------------------------------- | ------------------------------------------------------------------------ |
| **En riesgo**    | Factura cancelada                                  | Ya no es válida                                                          |
|                  | Proveedor **definitivo** en la lista 69-B          | Sus facturas "no producen ni produjeron efecto fiscal alguno" (CFF 69-B) |
|                  | Más de $2,000 pagados en efectivo                  | No se deduce (LISR 27, fracción III)                                     |
|                  | Combustible pagado en efectivo, de cualquier monto | No se deduce (LISR 27, fracción III)                                     |
| **Por resolver** | PPD sin complemento de pago, o pagada a medias     | El IVA se acredita hasta que se paga (LIVA 5, fracción III)              |
|                  | Proveedor **presunto** en la lista 69-B            | Todavía puede aclararlo                                                  |

En las facturas que tú emites, avisa qué complementos de pago faltan.

### Cuánto tiempo te queda

Cuando un proveedor pasa a definitivo en la lista 69-B, tienes **30 días hábiles** para demostrar que la compra fue real o corregir tus declaraciones. Si todavía estás a tiempo, Cuadra te dice con qué proveedores, cuánto dinero es y las dos fechas límite:

- **Para demostrar,** no cuentan los días festivos, las vacaciones ni los días inhábiles que publica el SAT (CFF 12 y regla 2.1.6 de la RMF).
- **Para corregir,** las vacaciones sí cuentan, porque la ley las trata como hábiles cuando se trata de declaraciones. Es la lectura más cauta.
- **Si solo aparece en el portal del SAT,** el plazo empieza cuando se publique en el Diario Oficial.

Las fechas son un cálculo: confírmalas con tu contador.

## IVA del mes

Con tus facturas emitidas y recibidas estima el IVA de cada mes, y te da **dos cifras**: la que sale si acreditas todo, y la que queda sin lo que está en riesgo.

![IVA de un mes, paso por paso, con y sin las facturas en riesgo](docs/vat.png)

- **Cuenta cuando se paga** (LIVA 1-B): una PUE, en el mes en que se emite; una PPD, en la fecha de pago de su complemento.
- **Retenciones:** resta lo que te retuvieron, y lo que tú retuviste lo acredita hasta el mes siguiente (LIVA 5, fracción IV, y 5-D).
- **Notas de crédito:** sobre una PPD sin pagar no restan IVA, porque ese IVA todavía no se había pagado.

Es una estimación para revisar, no para presentar tal cual.

### ¿Te conviene el IVA al 7 %?

En 2027, quien está en RESICO puede pagar el 7 % de lo que cobra en vez del IVA de siempre, sin acreditar el de sus gastos (Ley de Ingresos 2027, artículo 25, fracción XVIII; RMF 2027, reglas 3.13.38 y 3.13.39). Se elige al inicio del año y no se puede cambiar hasta que termina.

Cuadra reconoce el régimen en tus facturas y compara las dos formas con tus últimos 12 meses. Donde la ley no es clara, calcula el mejor y el peor caso, y solo da una respuesta si los dos coinciden:

- **Ventas a tasa 0 %:** no se sabe si también pagan el 7 %.
- **Retenciones mayores al 7 %:** no se sabe si el excedente se recupera.
- **Empresas:** el IVA que ya no se acredita quizá se pueda deducir del ISR (LISR 28, fracción XV). Te dice hasta cuánto sería, aparte.
- **Facturas en riesgo:** cuentan de las dos maneras, acreditadas y sin acreditar.

**¿Sin facturas a la mano?** La [calculadora](https://cuadra.robertovillegas.com/iva-7/) da una estimación con tres datos: cuánto te depositan las empresas que te retienen, cuánto los demás clientes y cuánto gastas con factura. También acepta los montos sin IVA. Lo que escribes no sale de tu navegador.

## Cómo se usa

1. **Consigue tus facturas.** Entra a [Consulta y recuperación de comprobantes](<https://wwwmat.sat.gob.mx/consultas/42968/consulta-y-recuperacion-de-comprobantes-(nuevo)>) del SAT y descarga los XML del periodo. También sirve el ZIP que ya tengas guardado.
2. **Consigue los metadatos** (opcional, pero es lo único que dice qué se canceló). En el mismo portal, busca tus CFDI, elige **Descargar Metadata** y recoge el ZIP en **Recuperar Descargas de CFDI**. Entre más recientes, mejor.
3. **Suelta todo junto** en [Cuadra](https://cuadra.robertovillegas.com). Si tienes facturas PPD, incluye los meses siguientes: el complemento de pago suele llegar después.

## Qué entra y qué sale

| Entra                                                 | Sale                                                                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| ZIP del SAT, uno o varios, incluso uno dentro de otro | **Riesgos:** cuánto está en juego, qué facturas son y qué plazos siguen abiertos |
| Carpetas y XML sueltos                                | **Proveedores o clientes:** totales por RFC, primero los de más riesgo           |
| CFDI 3.3 y 4.0, en cualquier moneda                   | **Facturas:** una fila por CFDI, con buscador                                    |
| Metadatos del SAT, en ZIP o TXT                       | **Totales:** IVA, IEPS, retenciones y notas de crédito                           |
|                                                       | **IVA por mes:** con y sin lo que está en riesgo, y al 7 % si estás en RESICO    |
|                                                       | **Otros problemas:** lo repetido, lo dañado y lo que no suma                     |
|                                                       | **Excel** con todo lo anterior                                                   |

Se filtra por RFC, mes, recibidas o emitidas. No lee PDF ni CFDI 3.2 o anteriores.

## Por qué usarla

|                              | Cuadra                                         | A mano                                      |
| ---------------------------- | ---------------------------------------------- | ------------------------------------------- |
| Proveedores en la lista 69-B | Todos a la vez, con la lista vigente           | Buscar cada RFC en el archivo del SAT       |
| Complementos de pago         | Los liga con su factura y calcula lo que falta | Abrir cada complemento y buscar el UUID     |
| Canceladas                   | Todas a la vez, con los metadatos              | Verificar cada factura en el portal del SAT |
| Cuánto dinero es             | Suma la deducción y el IVA sin contar doble    | Hoja de cálculo                             |

- **Privada:** no hay cuenta ni servidor que reciba tus facturas. El navegador tiene bloqueado conectarse a otros sitios, y al cerrar la pestaña no queda nada guardado.
- **Rápida:** 30,000 facturas con sus metadatos, en un ZIP de 98 MB, tardaron 1.3 segundos en una MacBook Pro M1 Pro.

## Lo que no hace

- **No consulta al SAT.** Sin metadatos no sabe qué se canceló, y con ellos solo sabe lo que decían el día que los descargaste.
- **Solo sabe lo que dice el XML.** Si pagaste en efectivo y la factura dice transferencia, no se entera.
- **No conoce las excepciones,** como los pagos en zonas rurales sin servicios financieros.
- **Un complemento que no soltaste cuenta como faltante.** Tampoco entra en el IVA del mes.
- **El IVA no incluye** saldos a favor de otros meses, importaciones ni gastos que solo se acreditan en parte. Supone que cada PUE se pagó el mes en que se emitió.
- **No aparecer en la lista 69-B no garantiza nada.** Su corte va semanas atrás del Diario Oficial.

No es asesoría fiscal ni sustituye a tu contador.

## La lista 69-B se actualiza sola

[![Lista 69-B del SAT](https://github.com/RobertoVillegas/cuadra/actions/workflows/update-blacklist.yml/badge.svg)](https://github.com/RobertoVillegas/cuadra/actions/workflows/update-blacklist.yml)

Es la relación de contribuyentes que, según el SAT, facturan operaciones simuladas. Todos los días se busca una versión nueva en los [datos abiertos del SAT](https://www.sat.gob.mx/minisitio/DatosAbiertos/contribuyentes_publicados.html). Si cambió, se guarda en `public/lists/69b.txt` y el sitio se publica con ella.

Si el archivo viene incompleto, es más viejo o cambió de formato, se queda la lista anterior. La fecha de corte siempre está a la vista, y a los 75 días sin una lista nueva Cuadra lo avisa.

## Cómo está hecha

```
ZIP, XML o TXT ──► worker ──► motor en Blood (WASM) ──► riesgos y totales ──► pantalla y Excel
                                   │ si falla
                                   └──► lector en TypeScript
```

El motor abre el ZIP y lee los XML. Está escrito en [Blood](https://blood-lang.org) 0.0.21, pesa 106 KB comprimido y no puede leer disco ni red. Blood es pre-alpha y sus autores piden no usarlo en producción, así que si falla entra un lector en TypeScript. Las pruebas exigen que los dos den lo mismo, también con XML dañados al azar.

| 20,000 facturas, `bun run bench`                | Tiempo    |
| ----------------------------------------------- | --------- |
| **Motor en Blood:** abrir, leer y clasificar    | **0.6 s** |
| Respaldo en TypeScript: lo mismo                | 2.6 s     |
| `fflate` + `fast-xml-parser`: solo abrir y leer | 2.7 s     |

### Desarrollo

```sh
mise install && bun install
bun run dev        # http://127.0.0.1:3220
bun run verify     # formato, lint, tipos, pruebas, build y navegador
bun run engine     # prueba y compila el motor en Docker
bun run blacklist  # baja la lista 69-B vigente
bun run og         # dibuja la imagen para compartir la calculadora
```

| Ruta             | Qué es                                                   |
| ---------------- | -------------------------------------------------------- |
| `engine/`        | El motor en Blood y su WASM compilado                    |
| `src/reader/`    | ZIP, metadatos, puente con el motor y lector de respaldo |
| `src/data/`      | Riesgos, IVA, totales, Excel y facturas de ejemplo       |
| `src/app/`       | La pantalla                                              |
| `scripts/sat.ts` | Lee y valida la lista del SAT                            |

Cada cambio en `main` se publica solo, después de pasar `bun run check`. Si publicas `dist/` en otro lado, el servidor debe mandar los encabezados de `dist/_headers`: son los que bloquean las conexiones a otros sitios.

## Licencia

[MIT](LICENSE). La lista 69-B son datos públicos del SAT.
