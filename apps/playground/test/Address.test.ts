import { describe, expect, it } from "@effect/vitest"
import { Effect, String } from "effect"
import * as Address from "../src/Address.ts"
import { examples } from "../src/examples/index.ts"
import { Project } from "../src/Project.ts"

const sample: Project = {
  mapper: `export const smile = "😀"\n`,
  fileName: "a.txt",
  text: "first\r\nsecond",
  options: `{ "size": 1 }`
}

describe("a link", () => {
  it.effect("holds the whole project", () =>
    Effect.gen(function*() {
      const hash = yield* Address.encode(sample)
      expect(yield* Address.decode(hash)).toStrictEqual(sample)
    }))

  it.effect.prop("holds any project", { project: Project }, ({ project }) =>
    Effect.gen(function*() {
      // Some of these have no prototype, which is no difference.
      expect(yield* Address.decode(yield* Address.encode(project))).toEqual(project)
    }))

  it.effect("has no characters that end a link in a text", () =>
    Effect.gen(function*() {
      expect(yield* Address.encode(sample)).toMatch(/^#project=[\w-]+$/)
    }))

  it.effect("is shorter than what is in it", () =>
    Effect.gen(function*() {
      const text = String.repeat("SELECT * FROM users;\n", 100)
      expect(String.length(yield* Address.encode({ ...sample, text }))).toBeLessThan(400)
    }))
})

describe("an address", () => {
  it.effect.each(examples)("with #$id opens that example", ({ id, project }) =>
    Effect.gen(function*() {
      expect(yield* Address.decode(`#${id}`)).toBe(project)
    }))

  it.effect.each([
    { what: "nothing", hash: "" },
    { what: "the name of no example", hash: "#unknown" },
    { what: "a link that is cut off", hash: "#project=q1YqLkksSVWyUqpNrSg" },
    { what: "a link with other characters", hash: "#project=%%%" },
    { what: "something else that is packed", hash: "#project=q1ZKVrJSMlSqBQA" }
  ])("with $what opens the first example", ({ hash }) =>
    Effect.gen(function*() {
      expect(yield* Address.decode(hash)).toBe(examples[0].project)
    }))
})
