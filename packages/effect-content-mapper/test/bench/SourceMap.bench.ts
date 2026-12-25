/**
 * Compares `SourceMap` with `@jridgewell/sourcemap-codec`, which Vitest brings along. `pnpm bench` runs it, and fails
 * when `SourceMap` is not faster.
 *
 * The source maps are those of Effect, so they are what TypeScript writes and what a bundler reads.
 */
// @effect-diagnostics nodeBuiltinImport:off -- tests are named after what is in the files, so they are read up front
import { Result } from "effect"
import * as SourceMap from "effect-content-mapper/SourceMap"
import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, test } from "vitest"

/** Finds a dependency of a dependency. */
const find = (...packages: ReadonlyArray<string>) =>
  packages.reduce((from, name) => createRequire(from).resolve(`${name}/package.json`), import.meta.url)

const codec: {
  readonly decode: (mappings: string) => ReadonlyArray<unknown>
  readonly encode: (lines: ReadonlyArray<unknown>) => string
} = createRequire(find("vitest", "magic-string"))("@jridgewell/sourcemap-codec")

const directory = join(dirname(find("effect")), "dist")
const all = readdirSync(directory, { encoding: "utf8", recursive: true })
  .filter((file) => file.endsWith(".js.map"))
  .map((file): string => JSON.parse(readFileSync(join(directory, file), "utf8")).mappings)
const small = all.filter((mappings) => mappings.length < 1000)

describe.each([
  [`${all.length} source maps`, all],
  [`the ${small.length} smallest`, small]
])("%s", (_, maps) => {
  const segments = maps.map((mappings) => Result.getOrThrow(SourceMap.decode(mappings)))
  const lines = maps.map(codec.decode)

  test.for([
    ["decode", () => maps.forEach(SourceMap.decode), () => maps.forEach(codec.decode)] as const,
    ["encode", () => segments.forEach(SourceMap.encode), () => lines.forEach(codec.encode)] as const
  ])("%s", async ([, ours, theirs], { bench }) => {
    const results = await bench.compare(
      bench("SourceMap", ours),
      bench("@jridgewell/sourcemap-codec", theirs),
      { time: 2000 }
    )
    expect(results.get("SourceMap")).toBeFasterThan(results.get("@jridgewell/sourcemap-codec"))
  })
})
