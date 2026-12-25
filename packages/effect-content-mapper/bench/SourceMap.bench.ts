/**
 * Compares `SourceMap` with `@jridgewell/sourcemap-codec`, which Vitest brings along, and fails if it is not faster.
 *
 * The source maps are those of Effect, so they are what TypeScript writes and what a bundler reads.
 */
import * as SourceMap from "effect-content-mapper/SourceMap"
import * as Array from "effect/Array"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as String from "effect/String"
import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, test } from "vitest"

/** Finds a dependency of a dependency. */
const find = (...packages: ReadonlyArray<string>) =>
  Array.reduce(packages, import.meta.url, (from, name) => createRequire(from).resolve(`${name}/package.json`))

const codec: {
  readonly decode: (mappings: string) => ReadonlyArray<unknown>
  readonly encode: (lines: ReadonlyArray<unknown>) => string
} = createRequire(find("vitest", "magic-string"))("@jridgewell/sourcemap-codec")

const mappingsOf = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ mappings: Schema.String })))

const directory = join(dirname(find("effect")), "dist")
const files = Array.filter(
  readdirSync(directory, { encoding: "utf8", recursive: true }),
  String.endsWith(".js.map")
)
const all = Array.map(files, (file) => mappingsOf(readFileSync(join(directory, file), "utf8")).mappings)
const small = Array.filter(all, (mappings) => mappings.length < 1000)

describe.each([
  { what: `${all.length} source maps`, maps: all },
  { what: `the ${small.length} smallest`, maps: small }
])("$what", ({ maps }) => {
  const segments = Array.map(maps, (mappings) => Result.getOrThrow(SourceMap.decode(mappings)))
  const lines = Array.map(maps, (mappings) => codec.decode(mappings))

  test.for([
    {
      what: "decode",
      ours: () => Array.forEach(maps, SourceMap.decode),
      theirs: () => Array.forEach(maps, codec.decode)
    },
    {
      what: "encode",
      ours: () => Array.forEach(segments, SourceMap.encode),
      theirs: () => Array.forEach(lines, codec.encode)
    }
  ])("$what", async ({ ours, theirs }, { bench }) => {
    const results = await bench.compare(
      bench("SourceMap", ours),
      bench("@jridgewell/sourcemap-codec", theirs),
      { time: 2000 }
    )
    expect(results.get("SourceMap")).toBeFasterThan(results.get("@jridgewell/sourcemap-codec"))
  })
})
