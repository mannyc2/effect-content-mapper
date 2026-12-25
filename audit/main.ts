/**
 * The audit of Effect's API.
 *
 * - `pnpm audit:write` lists every public export, looks up what the repo uses, and writes `effect-api.csv` and `AUDIT.md`
 * - `pnpm audit:check` fails when a decision is missing or wrong, or when those files are out of date
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Array, Console, Effect, FileSystem, Path, Record, Schema, Stream, String } from "effect"
import { Command } from "effect/cli"
import * as Csv from "effect/encoding/Csv"
import { decisions, type Kind, kinds } from "./decisions.ts"
import * as EffectApi from "./EffectApi.ts"
import * as Usage from "./Usage.ts"

const packages = ["effect", "@effect/platform-node", "@effect/vitest"] as const
const library = "packages/effect-content-mapper/src/"

class AuditFailed extends Schema.TaggedError<AuditFailed, { readonly brand: unique symbol }>()("AuditFailed", {
  message: Schema.String
}) {}

const rules = Record.toEntries(decisions).flatMap(([kind, modules]) =>
  Record.toEntries(modules).map(([pattern, why]) => ({ kind, pattern, why }))
)

/** The most specific rule for a module, which is the one with the longest pattern. */
const ruleFor = (module: string) =>
  rules.reduce<typeof rules[number] | undefined>((best, rule) => {
    const { pattern } = rule
    const applies = pattern === module || pattern.endsWith("*") && module.startsWith(pattern.slice(0, -1))
    return applies && pattern.length > (best?.pattern.length ?? 0) ? rule : best
  }, undefined)

const plural = (count: number, noun: string) => `${count.toLocaleString("en")} ${noun}${count === 1 ? "" : "s"}`

/** The inventory, and who uses what of it. */
const load = Effect.gen(function*() {
  const inventories = yield* Effect.forEach(packages, EffectApi.inspect, { concurrency: 1 })
  const exports = inventories.flatMap((_) => _.exports)
  const modules = Array.groupBy(exports, (_) => _.module)
  const usages = yield* Usage.find(new Set(Record.keys(modules)))
  return {
    versions: inventories.map(({ version }, index) => `${packages[index]}@${version}`),
    exports,
    modules,
    usages,
    usedBy: (module: string, name?: string) => {
      const users = usages.filter((_) => _.module === module && (name === undefined || _.name === name))
      return users.some((_) => _.file.startsWith(library)) ? "library" : users.length > 0 ? "repo" : ""
    }
  }
})
type Inventory = Effect.Success<typeof load>

/** Whether a module of this kind is in use, so that the size of the used part is worth telling. */
const isUsed = (kind: Kind) => kind === "library" || kind === "repo"

/** Decisions have to match the inventory and the code. */
const findProblems = ({ modules, usages, usedBy }: Inventory) => {
  const needed = new Set(Record.keys(modules).map(ruleFor))
  const isPublic = ({ module, name }: Usage.Usage) =>
    module.startsWith("effect-content-mapper") ||
    module in modules && (name === undefined || modules[module]!.some((_) => _.name === name))
  return [
    ...Record.keys(modules).flatMap((module) => {
      const rule = ruleFor(module)
      if (rule === undefined) return [`${module} has no decision`]
      const actual = usedBy(module)
      if (actual === (isUsed(rule.kind) ? rule.kind : "")) return []
      return [`${module} is decided as "${rule.kind}", but ${actual === "" ? "nothing" : `the ${actual}`} imports it`]
    }),
    ...rules.filter((rule) => !needed.has(rule)).map((_) => `No module needs the decision for ${_.pattern}`),
    ...Array.dedupe(
      usages.filter((usage) => !isPublic(usage)).map(({ file, module, name = "" }) =>
        `${file} uses ${module}#${name}, which is not public`
      )
    )
  ]
}

const Row = Schema.Struct({ ...EffectApi.Export.fields, decision: Schema.String, usedBy: Schema.String })

const toCsv = ({ exports, usedBy }: Inventory) =>
  Stream.fromIterable(exports).pipe(
    Stream.map((_) => ({ ..._, decision: ruleFor(_.module)!.kind, usedBy: usedBy(_.module, _.name) })),
    Stream.pipeThroughChannel(Csv.encodeSchema(Row)({ headers: true, newline: "\n" })),
    Stream.decodeText,
    Stream.mkString
  )

const toMarkdown = ({ exports, modules, usedBy, versions }: Inventory, findings: string) => {
  const sections = Record.toEntries(kinds).map(([kind, description]) => {
    const rows = rules.filter((rule) => rule.kind === kind).map((rule) => {
      const matches = Record.keys(modules).filter((module) => ruleFor(module) === rule)
      const all = matches.flatMap((module) => modules[module]!)
      const used = all.filter((_) => usedBy(_.module, _.name) === kind)
      const size = isUsed(kind)
        ? `${used.length} of ${all.length}`
        : rule.pattern.endsWith("*")
        ? `${all.length} in ${plural(matches.length, "module")}`
        : `${all.length}`
      return { modules: matches.length, exports: all.length, line: `| \`${rule.pattern}\` | ${size} | ${rule.why} |` }
    })
    const sum = (key: "modules" | "exports") => rows.reduce((total, row) => total + row[key], 0)
    return `## ${String.capitalize(kind)}

${description} ${plural(sum("modules"), "module")} with ${plural(sum("exports"), "export")}.

| Module | Exports${isUsed(kind) ? " used" : ""} | Why |
| --- | --- | --- |
${rows.map((_) => _.line).join("\n")}
`
  })
  return `# Effect API audit

<!-- Written by audit/main.ts. Edit audit/findings.md and audit/decisions.ts instead. -->

What this repo does with all ${plural(exports.length, "public export")} in ${
  plural(Record.size(modules), "module")
} of ${
  versions.map((_) => `\`${_}\``).join(", ")
}. The full list is in [audit/effect-api.csv](audit/effect-api.csv), with a column that says where each export is used.

${findings}
${sections.join("\n")}`
}

/** What the audit writes, by absolute path. */
const audit = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const inventory = yield* load
  const problems = findProblems(inventory)
  if (problems.length > 0) return yield* new AuditFailed({ message: problems.join("\n") })
  const findings = yield* fs.readFileString(path.join(import.meta.dirname, "findings.md"))
  const { exports, modules, usedBy, versions } = inventory
  const used = exports.filter((_) => usedBy(_.module, _.name) !== "")
  yield* Console.log(
    `${versions.join(", ")}: ${exports.length} exports in ${Record.size(modules)} modules, ${used.length} used`
  )
  return Record.toEntries({
    [path.join(import.meta.dirname, "effect-api.csv")]: yield* toCsv(inventory),
    [path.join(import.meta.dirname, "../AUDIT.md")]: toMarkdown(inventory, findings)
  })
})

const write = Command.make(
  "write",
  {},
  Effect.fnUntraced(function*() {
    const fs = yield* FileSystem.FileSystem
    for (const [file, content] of yield* audit) yield* fs.writeFileString(file, content)
  })
)

const check = Command.make(
  "check",
  {},
  Effect.fnUntraced(function*() {
    const fs = yield* FileSystem.FileSystem
    for (const [file, content] of yield* audit) {
      if ((yield* fs.readFileString(file)) === content) continue
      return yield* new AuditFailed({ message: `${file} is out of date. Run pnpm audit:write.` })
    }
  })
)

Command.make("audit").pipe(
  Command.withSubcommands([write, check]),
  Command.run({ version: "0.0.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain
)
