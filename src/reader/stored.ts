/** A file exactly as stored: inside a ZIP, or on its own (`LOOSE`). */
export type Stored = { method: number; crc: number; size: number; bytes: Uint8Array };

export const METHOD = { stored: 0, deflate: 8, loose: 255 } as const;
