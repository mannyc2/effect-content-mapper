/**
 * A file and the code that is generated for it, next to each other like the pages of a bilingual book. A thread runs
 * from every piece of the file to what became of it.
 */
import { EditorState, StateEffect } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { Array, Effect, Queue, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import { GeneratedFile, Problem } from "../Project.ts"
import * as Editor from "./editor.ts"
import { type Piece, pieces, pointed } from "./pieces.ts"
import { makeThreads } from "./threads.ts"

const Args = Schema.Struct({
  /** What the rest is about. The page starts with it, and is on its own from then on. */
  text: Schema.String,
  /** Nothing if the mapper does not work. Then the code from before stays, and fades. */
  generated: Schema.NullOr(GeneratedFile),
  problems: Schema.Array(Problem)
})

/** Shows both pages, and sends every change of the file. */
export const FacingPages = Mount.makeStream(
  "FacingPages",
  { args: Args },
  (node: HTMLElement, { text }, changes) =>
    Stream.callback<string>(Effect.fnUntraced(function*(edits) {
      const original = yield* Editor.make(node, {
        label: "File",
        language: "text",
        text,
        extensions: [
          Editor.editable((edited) => Queue.offerUnsafe(edits, edited)),
          pieces.extension,
          pointed.extension
        ]
      })
      const generated = yield* Editor.make(node, {
        label: "Generated code",
        language: "typescript",
        text: "",
        extensions: [
          // It still takes the focus, so that the keyboard can point at pieces too.
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({ inputmode: "none" }),
          pieces.extension,
          pointed.extension
        ]
      })
      const pages = [original, generated]
      const drawThreads = yield* makeThreads(node, original, generated)

      const point = (page: EditorView, position: number | null) => {
        const indices = position === null
          ? []
          : Array.map(pieces.get(page.state, { from: position, to: position }), ({ index }) => index)
        for (const target of pages) {
          const found = Array.filter(pieces.get(target.state), ({ index }) => Array.contains(indices, index))
          target.dispatch({ effects: pointed.set(found) })
        }
        drawThreads()
      }
      /** Points at what is under the cursor, and brings its counterpart into view. */
      const follow = (page: EditorView) => {
        point(page, page.state.selection.main.head)
        const other = page === original ? generated : original
        const [counterpart] = pointed.get(other.state)
        if (counterpart !== undefined) {
          other.dispatch({ effects: EditorView.scrollIntoView(counterpart.from, { yMargin: 24 }) })
        }
      }
      for (const page of pages) {
        page.dispatch({
          effects: StateEffect.appendConfig.of([
            EditorView.updateListener.of(({ selectionSet }) => {
              if (selectionSet) follow(page)
            }),
            EditorView.domEventObservers({
              mousemove: (event) => point(page, page.posAtCoords(event)),
              mouseleave: () => point(page, null)
            })
          ])
        })
      }

      const show = (latest: typeof Args.Type) => {
        // Someone who types can be ahead. Then the next result is on its way.
        if (original.state.doc.toString() !== latest.text) return
        Editor.showProblems(original, latest.problems)
        const file = latest.generated
        node.classList.toggle("outdated", file === null)
        if (file === null) return
        original.dispatch({ effects: pieces.set(piecesOf(file, "original")) })
        generated.dispatch({
          changes: { from: 0, to: generated.state.doc.length, insert: file.text },
          effects: pieces.set(piecesOf(file, "generated"))
        })
        // Without a cursor, the first piece shows what there is to see.
        if (original.hasFocus) follow(original)
        else point(original, file.mappings[0]?.original.start ?? 0)
      }
      yield* Stream.runForEach(changes, (args) => Effect.sync(() => show(args))).pipe(Effect.forkScoped)
    }))
)

const piecesOf = ({ mappings }: GeneratedFile, side: "original" | "generated"): ReadonlyArray<Piece> =>
  Array.map(mappings, ({ kind, [side]: { end, start } }, index) => ({ index, kind, from: start, to: end }))
