import type { Party } from "../data/summary.ts";

/** A name with its RFC below. */
export const PartyName = ({ rfc, name }: Party) => (
  <>
    <span className="clip" title={name}>
      {name || "Sin nombre"}
    </span>
    <span className="code">{rfc}</span>
  </>
);
