/**
 * Finds which exports of Effect the source files of this repo use, by reading their imports and what is done with them.
 */
import { Array, Effect, FileSystem, Path, String } from "effect"
import {
  isIdentifier,
  isImportDeclaration,
  isNamedImports,
  isNamespaceImport,
  isPropertyAccessExpression,
  isQualifiedName,
  isStringLiteral,
  type Node,
  type SourceFile
} from "typescript/ast"
import { API } from "typescript/sync"

export interface Usage {
  readonly file: string
  readonly module: string
  /** `undefined` when a module is imported and nothing of it is used. */
  readonly name: string | undefined
}

/** Reads one file. `modules` are the import specifiers of the inventory. */
const read = (source: SourceFile, file: string, modules: ReadonlySet<string>): ReadonlyArray<Usage> => {
  const usages: Array<Usage> = []
  const namespaces = new Map<string, string>()
  const use = (module: string, name: string | undefined) => {
    usages.push({ file, module, name })
  }

  for (const statement of source.statements) {
    if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) continue
    const specifier = statement.moduleSpecifier.text
    const bindings = statement.importClause?.namedBindings
    if (bindings === undefined || !/^(effect|@effect\/)/.test(specifier)) continue
    if (isNamespaceImport(bindings)) namespaces.set(bindings.name.text, specifier)
    if (!isNamedImports(bindings)) continue
    for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text
      // `import { Effect } from "effect"` imports the module `effect/Effect`.
      if (modules.has(`${specifier}/${imported}`)) namespaces.set(element.name.text, `${specifier}/${imported}`)
      else use(specifier, imported)
    }
  }

  const visit = (node: Node): void => {
    const [namespace, member] = isPropertyAccessExpression(node)
      ? [node.expression, node.name]
      : isQualifiedName(node)
      ? [node.left, node.right]
      : [undefined, undefined]
    if (namespace !== undefined && isIdentifier(namespace) && isIdentifier(member)) {
      const module = namespaces.get(namespace.text)
      if (module !== undefined) use(module, member.text)
    }
    node.forEachChild(visit)
  }
  visit(source)

  for (const module of namespaces.values()) {
    if (!usages.some((_) => _.module === module)) use(module, undefined)
  }
  return usages
}

/** Finds the usages in every TypeScript file of the repo. Paths are relative to its root. */
export const find = Effect.fnUntraced(function*(modules: ReadonlySet<string>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const api = yield* Effect.acquireDisposable(Effect.sync(() => new API({ cwd: root })))
  const files = yield* fs.glob(["**/*.ts", "!**/node_modules/**", "!**/dist/**", "!**/.*/**"], { root })
  const usages = yield* Effect.forEach(
    Array.sort(files, String.Order),
    Effect.fnUntraced(function*(file) {
      const text = yield* fs.readFileString(path.join(root, file))
      const { sourceFile } = yield* Effect.acquireDisposable(Effect.sync(() => api.createSourceFile(file, text)))
      return read(sourceFile, file, modules)
    }, Effect.scoped),
    { concurrency: 1 }
  )
  return usages.flat()
}, Effect.scoped)
