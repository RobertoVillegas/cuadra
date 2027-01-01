import { describe, expect, it } from "vitest";
import { estimate, parsePesos } from "../src/data/estimate.ts";
import type { Estimate } from "../src/data/estimate.ts";

/** An average month, in pesos. */
function of(collected: number, withheldOn: number, credited: number): Estimate {
  const found = estimate({ collected: collected * 100, withheldOn: withheldOn * 100, credited: credited * 100 });
  if (!found) {
    throw new Error("There was nothing to estimate");
  }
  return found;
}

describe("an average month, for a whole year", () => {
  it("favors whoever has few expenses, up to 9% of what they collect", () => {
    expect(of(100_000, 0, 3200)).toMatchObject({
      best: "flat",
      usual: { low: 15_360_000 },
      flat: { low: 8_400_000, high: 8_400_000 },
      difference: { low: 6_960_000, high: 6_960_000 },
      limit: 10_800_000,
      purchases: 67_500_000,
      excess: 0,
    });
  });

  it("goes against whoever resells", () => {
    expect(of(100_000, 0, 12_800)).toMatchObject({ best: "usual", difference: { low: 4_560_000 }, limit: 10_800_000 });
  });

  it("subtracts what companies withhold both ways, and doesn't count the excess as savings", () => {
    // 16,000 − 10,666.67 − 2,000 a month the usual way. With the 7%, 7,000 − 10,666.67: nothing to pay.
    expect(of(100_000, 100_000, 2000)).toMatchObject({
      best: "flat",
      usual: { low: 3_999_996 },
      flat: { high: 0 },
      difference: { low: 3_999_996 },
      limit: 6_399_996,
      excess: 4_400_004,
    });
  });

  it("doesn't answer when it depends on recovering the excess", () => {
    expect(of(100_000, 100_000, 6000).best).toBe("unclear");
  });

  it("still pays something when only some customers withhold", () => {
    expect(of(100_000, 30_000, 0)).toMatchObject({ best: "flat", flat: { high: 4_560_000 }, excess: 0 });
  });

  it("has nothing to say without income", () => {
    expect(estimate({ collected: 0, withheldOn: 0, credited: 100 })).toBeNull();
  });
});

it.each([
  ["31,831.03", 3_183_103],
  ["$ 25 000", 2_500_000],
  ["1,250,000", 125_000_000],
  ["0", 0],
  ["12.", 1200],
  ["", null],
  ["31831,03", null],
  ["-5", null],
  ["5 mil", null],
  ["1e5", null],
])("reads %j as an amount", (text, cents) => {
  expect(parsePesos(text)).toBe(cents);
});
