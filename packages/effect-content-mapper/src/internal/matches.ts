import * as Array from "effect/Array"

/** Finds every match of a global pattern. Unlike `String.matchAll`, its type knows that each has an index. */
export const matches = (text: string, pattern: RegExp): ReadonlyArray<RegExpExecArray> =>
  // oxlint-disable-next-line effecttsgo/prefer-effect-string -- see above
  Array.fromIterable(text.matchAll(pattern))
