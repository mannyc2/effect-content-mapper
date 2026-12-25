import * as Predicate from "effect/Predicate"
import { expect } from "vitest"

/**
 * Compares the messages of errors too. Effect's errors can be yielded, which makes them iterable, so Vitest compares them
 * like lists. That leaves the message out: `toStrictEqual` finds two diagnostics equal that say different things.
 */
expect.addEqualityTesters([
  (left, right) =>
    Predicate.isError(left) && Predicate.isError(right) && left.message !== right.message ? false : undefined
])
