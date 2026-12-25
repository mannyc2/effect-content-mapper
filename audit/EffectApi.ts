/**
 * Lists the public API of an installed Effect package with TypeScript's own compiler API, so the inventory is what
 * `import` can actually reach rather than what a regular expression finds.
 */
import { Array, Codegen, Effect, FileSystem, Option, Order, Path, Schema, String } from "effect"
import { createFileSystemLayer } from "typescript/fs"
import { API, type Checker, type Symbol as TsSymbol } from "typescript/sync"

/** One public export of one public module. */
export const Export = Schema.Struct({
  module: Schema.String,
  name: Schema.String,
  /** What the symbol is, from the caller's point of view. */
  kind: Schema.Literals(["function", "value", "class", "interface", "type", "namespace"]),
  category: Schema.String,
  stability: Schema.String,
  since: Schema.String,
  summary: Schema.String
})
export type Export = typeof Export.Type

const decodePackageJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({
  version: Schema.String,
  exports: Schema.Record(Schema.String, Schema.Unknown)
})))

// See `typescript/enums/symbolFlags`.
const Alias = 1 << 21
const kinds = [
  ["class", 1 << 5],
  ["function", 1 << 4],
  ["value", (1 << 0) | (1 << 1)],
  ["interface", 1 << 6],
  ["type", 1 << 19],
  ["namespace", (1 << 9) | (1 << 10)]
] as const

const describe = (checker: Checker, module: string, symbol: TsSymbol): Export => {
  const target = (symbol.flags & Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol)
  const kind = kinds.find(([, flags]) => (target.flags & flags) !== 0)?.[0] ?? "value"
  const isCallable = kind === "value" &&
    checker.getSignaturesOfType(checker.getTypeOfSymbol(target)!, 0).length > 0
  const tags = checker.getJsDocTagsOfSymbol(symbol)
  const tag = (name: string) => tags.find((tag) => tag.name === name)?.text ?? ""
  return {
    module,
    name: symbol.name,
    kind: isCallable ? "function" : kind,
    category: tag("category"),
    stability: tag("stability"),
    since: tag("since"),
    summary: checker.getDocumentationCommentOfSymbol(symbol).split("\n\n")[0]!.replaceAll(/\s+/g, " ").trim()
  }
}

/** Import specifiers a consumer may write: the package's declaration files, without those `exports` blocks. */
const modulesIn = (packageName: string, files: ReadonlyArray<string>, exports: { readonly [key: string]: unknown }) => {
  const blocked = Object.entries(exports).flatMap(([pattern, target]) => target === null ? [pattern.split("*")] : [])
  return files.flatMap((file) => {
    const subpath = `./${file.replaceAll("\\", "/").slice(0, -".d.ts".length)}`
    if (subpath === "./index") return [packageName]
    const isBlocked = blocked.some(([before = "", after = ""]) => subpath.startsWith(before) && subpath.endsWith(after))
    return !file.endsWith(".d.ts") || subpath.endsWith("/index") || isBlocked ? [] : [packageName + subpath.slice(1)]
  }).sort()
}

/** The version of a package, and all its public exports by module and name. */
export const inspect = Effect.fnUntraced(function*(packageName: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const directory = path.join(root, "node_modules", packageName)
  const packageJson = yield* Effect.flatMap(fs.readFileString(path.join(directory, "package.json")), decodePackageJson)
  const files = yield* fs.readDirectory(path.join(directory, "dist"), { recursive: true })
  const modules = modulesIn(packageName, files, packageJson.exports)

  // A program that only exists in memory imports them all.
  const entry = path.join(root, "audit/__entry.ts")
  const config = path.join(root, "audit/__tsconfig.json")
  const imports = modules.map((module, index) => `import * as M${index} from ${Codegen.literal(module)}`)
  const options = `{ "module": "nodenext", "target": "esnext", "strict": true, "types": ["node"] }`
  const api = yield* Effect.acquireDisposable(Effect.sync(() => new API({ cwd: root })))
  const snapshot = api.createSnapshot({
    openProjects: [config],
    fileSystem: createFileSystemLayer([
      [entry, imports.join("\n")],
      [config, `{ "compilerOptions": ${options}, "files": ["__entry.ts"] }`]
    ])
  })
  const { checker, program } = snapshot.getConfiguredProject(config)!

  const exports = program.getSourceFile(entry)!.imports.flatMap((specifier, index) => {
    const module = modules[index]!
    // A module without exports has no symbol.
    const symbol = Option.fromNullishOr(checker.getSymbolAtLocation(specifier))
    return Array.fromOption(symbol).flatMap((_) => checker.getExportsOfModule(_))
      // A package root mostly re-exports modules listed on their own, such as `Effect`. Keep what is only there.
      .filter((_) => module !== packageName || !modules.includes(`${packageName}/${_.name}`))
      .map((_) => describe(checker, module, _))
  })
  const byName = Order.mapInput(String.Order, (_: Export) => _.name)
  const byModule = Order.mapInput(String.Order, (_: Export) => _.module)
  return { version: packageJson.version, exports: Array.sort(exports, Order.combine(byModule, byName)) }
}, Effect.scoped)
