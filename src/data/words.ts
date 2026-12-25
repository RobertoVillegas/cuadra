import type { Group, ProblemKind } from "./invoice.ts";
import type { RiskKind } from "./risk.ts";
import type { Direction } from "./summary.ts";

// Every name the user reads, in Spanish.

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
export const PROBLEM_NAME: Record<ProblemKind, string> = {
  total: "El total no cuadra",
  subtotal: "El subtotal no cuadra",
  discount: "El descuento no cuadra",
  rate: "Falta el tipo de cambio",
  unstamped: "Sin timbre",
  duplicate: "Repetida",
  unreadable: "No se pudo leer",
};
export const RISK_NAME: Record<RiskKind, string> = {
  cancelled: "Factura cancelada",
  blacklisted: "Proveedor en la lista negra",
  cash: "Pagada en efectivo",
  fuelCash: "Combustible en efectivo",
  unsettled: "Sin complemento de pago",
  alleged: "Proveedor en revisión",
};
export const RISK_REASON: Record<RiskKind, string> = {
  cancelled: "Ya no es válida. Si hay otra que la sustituye, usa esa",
  blacklisted: "El SAT ya resolvió que sus facturas no tienen efecto fiscal",
  cash: "Más de $2,000 en efectivo no se deduce",
  fuelCash: "No se deduce, sin importar el monto",
  unsettled: "El IVA de una PPD se acredita hasta que se paga",
  alleged: "El SAT duda de sus operaciones, pero aún puede aclararlo",
};
export const DIRECTION_NAME: Record<Direction, string> = { received: "Recibidas", issued: "Emitidas" };
export const PARTNERS_NAME: Record<Direction, string> = { received: "Proveedores", issued: "Clientes" };
export const PARTNER_NAME: Record<Direction, string> = { received: "Proveedor", issued: "Cliente" };

export const MONTH_NAMES = [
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
/** "2026-11" to "noviembre de 2026". */
export const monthName = (month: string): string => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month} de ${month.slice(0, 4)}`;
/** "2026-11-30" to "30 de noviembre de 2026". */
export const longDate = (date: string): string => `${Number(date.slice(8, 10))} de ${monthName(date)}`;
/** "2026-11-05T10:00:00" to "05/11/2026". */
export const shortDate = (date: string): string =>
  /^\d{4}-\d{2}-\d{2}/.test(date) ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : date;

/** How far a date is, in calendar days: "hoy", "mañana", "en 12 días" or "ya pasó". */
export function countdown(days: number): string {
  if (days < 0) {
    return "ya pasó";
  }
  return ["hoy", "mañana"][days] ?? `en ${days} días`;
}

const integer = new Intl.NumberFormat("es-MX");
export const count = (value: number): string => integer.format(value);
export const plural = (value: number, one: string, many: string): string => `${count(value)} ${value === 1 ? one : many}`;
