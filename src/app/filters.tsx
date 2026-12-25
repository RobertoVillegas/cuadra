import type { Direction, Filter, Owner } from "../data/summary.ts";
import { count, DIRECTION_NAME, monthName } from "../data/words.ts";

type Props = {
  filter: Filter;
  owners: Array<Owner>;
  months: Array<string>;
  counts: Record<Direction, number>;
  /** VAT always takes both directions into account. */
  isDirectionLocked: boolean;
  onChange: (change: Partial<Filter>) => void;
};

export function Filters({ filter, owners, months, counts, isDirectionLocked, onChange }: Props) {
  return (
    <div className="filters">
      <div className="field">
        <label htmlFor="me">RFC</label>
        <select id="me" name="rfc" value={filter.me} onChange={({ target }) => onChange({ me: target.value })}>
          {owners.map(({ rfc, name }) => (
            <option key={rfc} value={rfc}>
              {rfc} {name}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="field" disabled={isDirectionLocked}>
        <legend>Facturas</legend>
        <div className="segments">
          {(["received", "issued"] as const).map((direction) => (
            <label key={direction}>
              <input type="radio" name="direction" checked={filter.direction === direction} onChange={() => onChange({ direction })} />
              <span>
                {DIRECTION_NAME[direction]} <span className="count">{count(counts[direction])}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor="month">Periodo</label>
        <select id="month" name="month" value={filter.month} onChange={({ target }) => onChange({ month: target.value })}>
          <option value="">Todo</option>
          {months.map((month) => (
            <option key={month} value={month}>
              {monthName(month)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
