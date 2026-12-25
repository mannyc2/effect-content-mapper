import { Duration, Effect, Schema } from "effect"
import { ContentMapperClient, SourceFile } from "effect-content-mapper"
import { Query } from "effect/ui"
import { Env, EnvLive } from "env-content-mapper"

export const Problem = Schema.Struct({
  /** Both counted from one, as compilers print them. */
  line: Schema.Int,
  column: Schema.Int,
  message: Schema.String
})

/** Runs the example mapper in the page, through the same server TypeScript would start. */
export class Transform extends Query.Service<Transform>()("playground/Transform", {
  args: { text: Schema.String, secrets: Schema.Array(Schema.String) },
  success: Schema.Struct({
    code: Schema.String,
    /** The code with a marker under every piece that comes from the file. */
    annotated: Schema.String,
    problems: Schema.Array(Problem)
  }),
  // The same text always gives the same code.
  staleTime: Duration.infinity
}) {}

export const layer = Transform.toLayer(Effect.fnUntraced(function*({ secrets, text }) {
  const file = new SourceFile.SourceFile({ path: "/app.env", text })
  const project = yield* ContentMapperClient.open(Env, EnvLive, { options: { secrets } })
  const output = yield* project.transform(file.text, file.path)
  return {
    code: output.text,
    annotated: output.annotated,
    problems: output.diagnostics.map(({ message, span }) => {
      const { character, line } = file.positionAt(span.start)
      return { line: line + 1, column: character + 1, message }
    })
  }
}, Effect.scoped))
