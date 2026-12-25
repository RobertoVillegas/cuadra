/** Situación de un RFC en la lista del artículo 69-B: definitivo, o presunto (todavía en aclaración). */
export type Standing = {
  status: "final" | "alleged";
  /** Publicación en el DOF, "2018-06-28", o vacío. */ date: string;
  /** También tiene un renglón a su favor. */ cleared: boolean;
};
export type Blacklist = { /** Corte que declara el SAT: "2026-11-30". */ cutoff: string; people: Map<string, Standing> };

export const BLACKLIST_PATH = "/listas/69b.txt";
/** El SAT la actualiza cada mes. Con más días que estos, algo dejó de funcionar. */
const STALE_DAYS = 75;

const CODES = { D: "final", P: "alleged" } as const;

/** Primera línea: `corte`. Después, un RFC por línea: `RFC,D|P,fecha,1 si también tiene un renglón a su favor`. */
export function parseBlacklist(text: string): Blacklist {
  const [cutoff = "", ...lines] = text.trimEnd().split("\n");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff)) {
    throw new Error("La lista 69-B no trae fecha de corte");
  }
  const people = new Map<string, Standing>();
  for (const line of lines) {
    const [rfc, code, date = "", cleared] = line.split(",");
    const status = CODES[code as keyof typeof CODES];
    if (!rfc || !status) {
      throw new Error("La lista 69-B está dañada");
    }
    people.set(rfc, { status, date, cleared: cleared === "1" });
  }
  return { cutoff, people };
}

export function formatBlacklist({ cutoff, people }: Blacklist): string {
  const lines = [...people]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([rfc, s]) => [rfc, s.status === "final" ? "D" : "P", s.date, s.cleared ? "1" : ""].join(","));
  return `${[cutoff, ...lines].join("\n")}\n`;
}

export const isStale = ({ cutoff }: Blacklist, now = Date.now()): boolean => now - Date.parse(cutoff) > STALE_DAYS * 86_400_000;
