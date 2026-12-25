const AMOUNT = /^-?0*(\d{0,11})(?:\.(\d*))?$/;

/** "1234.5" to 1234500000. `null` when it isn't a number or has more than 11 integer digits. */
export function micros(text: string): number | null {
  const match = AMOUNT.exec(text);
  if (!match || !/\d/.test(text)) {
    return null;
  }
  const [, integer = "", fraction = ""] = match;
  const value = Number(integer) * 1e6 + Number(fraction.slice(0, 6).padEnd(6, "0"));
  return text.startsWith("-") && value ? -value : value;
}
