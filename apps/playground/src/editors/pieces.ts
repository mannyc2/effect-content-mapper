/**
 * The pieces of a page that have a counterpart on the other page.
 */
import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state"
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view"
import { Array } from "effect"
import type { Mapping } from "effect-content-mapper"

export interface Piece {
  /** The same as that of its counterpart. */
  readonly index: number
  readonly kind: Mapping.Kind
  readonly from: number
  readonly to: number
}

/** Pieces that are marked in a text, and move along while someone types. */
interface Layer {
  readonly extension: Extension
  readonly set: (pieces: ReadonlyArray<Piece>) => StateEffect<DecorationSet>
  /** Finds those that touch a range, or all of them. */
  readonly get: (state: EditorState, range?: { readonly from: number; readonly to: number }) => ReadonlyArray<Piece>
}

const makeLayer = (className: string): Layer => {
  const replace = StateEffect.define<DecorationSet>()
  const marks = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update: (current, { changes, effects }) =>
      Array.reduce(effects, current.map(changes), (last, effect) => effect.is(replace) ? effect.value : last),
    provide: (field) => EditorView.decorations.from(field)
  })
  return {
    extension: marks,
    set: (pieces) => replace.of(Decoration.set(Array.map(pieces, (piece) => mark(piece, className)), true)),
    get: (state, range = { from: 0, to: state.doc.length }) => {
      const found: Array<Piece> = []
      state.field(marks).between(range.from, range.to, (from, to, { spec }) => {
        const { index, kind }: Piece = spec
        found.push({ index, kind, from, to })
      })
      return found
    }
  }
}

const mark = (piece: Piece, className: string) => {
  const spec = { ...piece, class: `${className} ${piece.kind}` }
  return piece.from === piece.to
    ? Decoration.widget({ ...spec, widget: new Gap(`${spec.class} gap`) }).range(piece.from)
    : Decoration.mark(spec).range(piece.from, piece.to)
}

/** Stands in for a piece without text, such as a value that is still missing. */
class Gap extends WidgetType {
  readonly className: string
  constructor(className: string) {
    super()
    this.className = className
  }
  override eq(other: Gap) {
    return other.className === this.className
  }
  override toDOM() {
    const element = document.createElement("span")
    element.className = this.className
    return element
  }
}

export const pieces = makeLayer("piece")

/** Those that someone points at. */
export const pointed = makeLayer("pointed")
