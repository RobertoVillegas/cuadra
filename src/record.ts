/** `Object.fromEntries` that remembers which keys it was given. */
export const record = <Key extends string, Value>(
  keys: ReadonlyArray<Key>,
  valueOf: (key: Key, index: number) => Value,
): Record<Key, Value> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the record is built from exactly these keys
  Object.fromEntries(keys.map((key, index) => [key, valueOf(key, index)])) as Record<Key, Value>;
