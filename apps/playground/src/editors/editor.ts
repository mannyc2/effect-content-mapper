/**
 * What the editors on the page have in common. They are made with CodeMirror, and `style.css` has their looks.
 */
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { javascript } from "@codemirror/lang-javascript"
import { json } from "@codemirror/lang-json"
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language"
import { type Diagnostic, setDiagnostics } from "@codemirror/lint"
import { EditorState, type Extension } from "@codemirror/state"
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import { Array, Effect, Schema } from "effect"
import type { Problem } from "../Project.ts"

export const Language = Schema.Literals(["typescript", "json", "text"])

const languages: { readonly [name in typeof Language.Type]: Extension } = {
  typescript: javascript({ typescript: true }),
  json: json(),
  text: []
}

/** Code is only ink, because on this page color says what belongs together. */
const ink = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.comment, class: "comment" },
  { tag: tags.keyword, class: "keyword" },
  { tag: [tags.string, tags.regexp], class: "string" }
]))

/** Lets someone change the text, and takes every change. */
export const editable = (onEdit: (text: string) => void): Extension => [
  history(),
  bracketMatching(),
  indentOnInput(),
  keymap.of(historyKeymap),
  EditorView.updateListener.of(({ docChanged, state }) => {
    if (docChanged) onEdit(state.doc.toString())
  })
]

/** Makes an editor that lives as long as the element it is in. */
export const make = (
  parent: HTMLElement,
  { extensions, label, language, text }: {
    readonly label: string
    readonly language: typeof Language.Type
    readonly text: string
    readonly extensions: Extension
  }
) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      new EditorView({
        parent,
        doc: text,
        extensions: [
          extensions,
          languages[language],
          ink,
          lineNumbers(),
          drawSelection(),
          keymap.of(defaultKeymap),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label }),
          // Keeps other line endings as they are, so that all places are those that the mapper sees.
          EditorState.lineSeparator.of("\n")
        ]
      })
    ),
    (view) => Effect.sync(() => view.destroy())
  )

/** Underlines what is wrong. */
export const showProblems = (view: EditorView, problems: ReadonlyArray<Problem>) => {
  const diagnostics = Array.flatMap(
    problems,
    ({ message, span }): ReadonlyArray<Diagnostic> =>
      span === null ? [] : [{ from: span.start, to: span.end, message, severity: "error" }]
  )
  view.dispatch(setDiagnostics(view.state, diagnostics))
}
