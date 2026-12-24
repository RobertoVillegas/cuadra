import type { Group, Problem } from "./invoice.ts";
import type { Direction } from "./summary.ts";

export const GROUP_NAME: Record<Group, string> = {
  pue: "Facturas de contado (PUE)",
  ppd: "Facturas a crédito (PPD)",
  noMethod: "Facturas sin método de pago",
  credit: "Notas de crédito",
  payroll: "Nómina",
  payment: "Complementos de pago",
  transfer: "Traslados",
};
export const GROUP_SHORT: Record<Group, string> = {
  pue: "PUE",
  ppd: "PPD",
  noMethod: "Sin método",
  credit: "Nota de crédito",
  payroll: "Nómina",
  payment: "Pago",
  transfer: "Traslado",
};
export const PROBLEM_NAME: Record<Problem["kind"], string> = {
  total: "El total no cuadra",
  subtotal: "El subtotal no cuadra",
  discount: "El descuento no cuadra",
  rate: "Falta el tipo de cambio",
  unstamped: "Sin timbre",
  duplicate: "Repetida",
  unreadable: "No se pudo leer",
};
export const DIRECTION_NAME: Record<Direction, string> = { received: "Recibidas", issued: "Emitidas" };
export const PARTNERS_NAME: Record<Direction, string> = { received: "Proveedores", issued: "Clientes" };
export const PARTNER_NAME: Record<Direction, string> = { received: "Proveedor", issued: "Cliente" };

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];
/** "2026-11" a "noviembre de 2026". */
export const monthName = (month: string): string => `${MONTHS[Number(month.slice(5, 7)) - 1] ?? month} de ${month.slice(0, 4)}`;
/** "2026-11-05T10:00:00" a "05/11/2026". */
export const shortDate = (date: string): string =>
  /^\d{4}-\d{2}-\d{2}/.test(date) ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : date;
export const integer = new Intl.NumberFormat("es-MX");
export const plural = (n: number, one: string, many: string): string => `${integer.format(n)} ${n === 1 ? one : many}`;
