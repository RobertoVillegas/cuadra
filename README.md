# Cuadra

Arrastras el ZIP de facturas del SAT y ves si cuadran: IVA, duplicados, diferencias y totales por proveedor. Todo pasa en tu navegador; las facturas no salen de tu equipo.

> **En construcción.** Hoy está el motor que lee los CFDI, con sus pruebas. Falta la aplicación web.

## El motor

`engine/` lee CFDI 3.3 y 4.0 desde un ZIP o sueltos. Está escrito en [Blood](https://blood-lang.org) 0.0.21 y compilado a WebAssembly (80 KB comprimido), sin acceso a disco ni a red.

- Separa IVA, IEPS, retenciones e impuestos locales, y suma los conceptos para compararlos con el SubTotal.
- Solo toma los datos de la factura: ignora la Addenda y no confunde los nodos de Nómina o Pagos.
- Dice qué archivo no pudo leer y por qué: XML dañado, versión anterior a la 3.3, importe inválido o ZIP corrupto.

Blood es pre-alpha y sus autores piden no usarlo en producción. Por eso aquí se limita a un módulo aislado, y la aplicación tendrá un lector de respaldo en TypeScript.

```sh
cd engine
blood test
blood build cuadra.root --emit cdylib --target wasm32-unknown-unknown --lto thin --opt 3 -o cuadra.wasm
```

## Lo que no hace

- No consulta al SAT: el XML no dice si la factura se canceló después.
- No calcula tus impuestos ni sustituye a tu contador.
