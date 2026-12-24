/** Un archivo tal como está guardado: dentro de un ZIP o suelto (`LOOSE`). */
export type Stored = { method: number; crc: number; size: number; bytes: Uint8Array };

export const LOOSE = 255;
