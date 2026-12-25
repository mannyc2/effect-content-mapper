import { Effect, Queue, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import { Problem } from "../Project.ts"
import * as Editor from "./editor.ts"

/** An editor for a text, which sends every change. */
export const CodeEditor = Mount.makeStream(
  "CodeEditor",
  {
    args: {
      label: Schema.String,
      language: Editor.Language,
      /** What the problems are about. The editor starts with it, and is on its own from then on. */
      text: Schema.String,
      problems: Schema.Array(Problem)
    }
  },
  (node: HTMLElement, { label, language, text }, changes) =>
    Stream.callback<string>(Effect.fnUntraced(function*(edits) {
      const extensions = Editor.editable((edited) => Queue.offerUnsafe(edits, edited))
      const view = yield* Editor.make(node, { label, language, text, extensions })
      yield* Stream.runForEach(changes, (latest) =>
        Effect.sync(() => {
          // Someone who types can be ahead. Then the next result is on its way.
          if (view.state.doc.toString() === latest.text) Editor.showProblems(view, latest.problems)
        })).pipe(Effect.forkScoped)
    }))
)
