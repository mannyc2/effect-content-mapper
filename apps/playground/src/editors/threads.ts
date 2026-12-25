import { type EditorState, StateEffect } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { Array, Effect } from "effect"
import { type Piece, pieces, pointed } from "./pieces.ts"

const svg = "http://www.w3.org/2000/svg"

/** A piece of several lines is tied at the first one with text. */
const tiedPart = ({ doc }: EditorState, { from, to }: Piece) => {
  const indentation = /^\s*/.exec(doc.sliceString(from, to))?.[0].length ?? 0
  const start = Math.min(from + indentation, to)
  return { start, end: Math.min(to, doc.lineAt(start).to) }
}

/**
 * Draws a thread from every piece to its counterpart. It only shows between the pages, except for a piece that someone
 * points at: then it runs from word to word. Returns what draws them again.
 */
export const makeThreads = Effect.fnUntraced(function*(
  parent: HTMLElement,
  original: EditorView,
  generated: EditorView
) {
  const drawing = document.createElementNS(svg, "svg")
  drawing.setAttribute("aria-hidden", "true")
  parent.append(drawing)

  let frame = 0
  const draw = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => drawing.replaceChildren(...makePaths(parent, original, generated)))
  }

  for (const page of [original, generated]) {
    page.dispatch({
      effects: StateEffect.appendConfig.of([
        EditorView.updateListener.of(({ geometryChanged, viewportChanged }) => {
          if (geometryChanged || viewportChanged) draw()
        }),
        EditorView.domEventObservers({ scroll: draw })
      ])
    })
  }
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const observer = new ResizeObserver(draw)
      observer.observe(parent)
      return observer
    }),
    (observer) =>
      Effect.sync(() => {
        observer.disconnect()
        cancelAnimationFrame(frame)
      })
  )
  return draw
})

const makePaths = (parent: HTMLElement, original: EditorView, generated: EditorView) => {
  const box = parent.getBoundingClientRect()
  const left = original.dom.getBoundingClientRect().right - box.left
  const right = generated.dom.getBoundingClientRect().left - box.left
  const middle = (left + right) / 2
  const counterparts = new Map(Array.map(pieces.get(generated.state), (piece) => [piece.index, piece]))
  const active = new Set(Array.map(pointed.get(original.state), ({ index }) => index))

  return Array.flatMap(pieces.get(original.state), (piece) => {
    const { index, kind } = piece
    const counterpart = counterparts.get(index)
    // What is scrolled out of view has no place.
    const start = original.coordsAtPos(tiedPart(original.state, piece).end, -1)
    const end = counterpart && generated.coordsAtPos(tiedPart(generated.state, counterpart).start, 1)
    if (!start || !end) return []

    const isActive = active.has(index)
    const from = { x: isActive ? start.right - box.left : left, y: start.bottom - box.top }
    const until = { x: isActive ? end.left - box.left : right, y: end.bottom - box.top }
    const path = document.createElementNS(svg, "path")
    path.setAttribute("class", isActive ? `${kind} pointed` : kind)
    path.setAttribute(
      "d",
      `M${from.x} ${from.y}H${left}C${middle} ${from.y} ${middle} ${until.y} ${right} ${until.y}H${until.x}`
    )
    return [path]
  })
}
