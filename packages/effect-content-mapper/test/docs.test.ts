/**
 * What the documentation says about the code.
 */
import { NodeServices } from "@effect/platform-node"
import { expect, layer } from "@effect/vitest"
import * as Array from "effect/Array"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Order from "effect/Order"
import * as String from "effect/String"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../..", import.meta.url))

const read = (path: string) => Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(`${root}/${path}`))

const findAll = (text: string, pattern: RegExp) =>
  Array.map(Array.fromIterable(String.matchAll(text, pattern)), ([, group = ""]) => group)

layer(NodeServices.layer)((it) => {
  it.effect("the README quotes the examples as they are", () =>
    Effect.gen(function*() {
      const examples = yield* Effect.forEach([
        "examples/env-app/rolldown.config.ts",
        "examples/env-app/tsconfig.json",
        "examples/env-mapper/package.json",
        "examples/env-mapper/src/mapper.ts",
        "examples/env-mapper/src/server.ts",
        "examples/env-mapper/test/mapper.test.ts",
        "examples/page-mapper/src/mapper.ts"
      ], read)
      const code = withoutSpace(Array.join(examples, "\n"))
      const quotes = findAll(yield* read("packages/effect-content-mapper/README.md"), /```(?:ts|json)\n([^]*?)```/g)
      expect(quotes).not.toHaveLength(0)
      expect(Array.filter(quotes, (quote) => !String.includes(code, withoutSpace(quote)))).toStrictEqual([])
    }))

  it.effect("the audit lists what the library imports", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const files = Array.filter(
        yield* fs.readDirectory(`${root}/packages/effect-content-mapper/src`, { recursive: true }),
        String.endsWith(".ts")
      )
      const sources = yield* Effect.forEach(files, (file) => read(`packages/effect-content-mapper/src/${file}`))
      const audit = yield* read("docs/effect-audit.md")
      const [, table = ""] = String.split(audit, /^## /m)
      const names = findAll(table, /^\|([^|]*)\|/gm)
      expect(sorted(Array.flatMap(names, (cell) => findAll(cell, /`([^`]+)`/g)))).toStrictEqual(
        sorted(Array.flatMap(sources, (source) => findAll(source, /^(?:import|\} from) .*?"effect\/([^"]+)"$/gm)))
      )
    }))
})

/** Quotes can be indented in another way. */
const withoutSpace = String.replaceAll(/\s+/g, "")

const sorted = (names: ReadonlyArray<string>) => Array.sort(Array.dedupe(names), Order.String)
