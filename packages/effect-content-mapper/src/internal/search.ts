import * as Array from "effect/Array"

/**
 * Counts the leading items that satisfy a predicate, by binary search. After the first item that does not, none may.
 */
export const countWhile = <A>(items: ReadonlyArray<A>, predicate: (item: A) => boolean): number => {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (predicate(Array.getUnsafe(items, middle))) low = middle + 1
    else high = middle
  }
  return low
}
