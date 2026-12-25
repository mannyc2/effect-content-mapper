/**
 * Gives SQL queries types, from the tables that are listed in the options.
 */
import { Array, Effect, Schema, String } from "effect"
import { Code, ContentMapper, Diagnostic, type SourceFile, VirtualFile } from "effect-content-mapper"

export const Queries = ContentMapper.make("queries", {
  extensions: [".sql"],
  options: Schema.Struct({
    /** The columns of each table, with their types in TypeScript. */
    tables: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String))
  })
})

const query = /-- name: (?<name>\w+)\s+select (?<columns>[\w\s,]+?)\s+from (?<table>\w+)(?<rest>[^;]*)/i

export const QueriesLive = Queries.toLayer({
  transform: Effect.fnUntraced(function*(file) {
    const { options } = yield* Queries.Project
    const problems: Array<Diagnostic.Diagnostic> = []

    const functions = Array.map(file.matchAll(query), ({ groups: { columns, name, rest, table } }) => {
      if (name === undefined || columns === undefined || table === undefined || rest === undefined) return ""

      const typeOf = (column: SourceFile.Excerpt) => {
        const type = options.tables[table.text]?.[column.text]
        if (type !== undefined) return type
        problems.push(Diagnostic.make(`There is no column ${column.text} in ${table.text}`, column))
        return "unknown"
      }

      // Columns have names like user_id, which are userId in TypeScript. Errors still say user_id.
      const row = Array.map(
        file.matchAll(/\w+/, columns),
        (column) => Code.make`${Code.alias(String.camelCase(column.text), column)}: ${typeOf(column)}`
      )
      const values = Array.map(
        file.matchAll(/(?<column>\w+) = :(?<value>\w+)/, rest),
        ({ groups: { column, value } }) =>
          column === undefined || value === undefined ? "" : Code.make`${value}: ${typeOf(column)}`
      )

      return Code.make`export declare const ${name}: (values: {
  ${Code.join(values, "\n  ")}
}) => Promise<ReadonlyArray<{
  ${Code.join(row, "\n  ")}
}>>\n\n`
    })
    return VirtualFile.ts`${functions}`.pipe(VirtualFile.withDiagnostics(problems))
  })
})
