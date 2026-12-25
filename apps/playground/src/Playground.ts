import { Array, Schema, String } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import * as Transform from "./Transform.ts"

const example = `# The port the server listens on
PORT=3000
DATABASE_URL=postgres://localhost/app
VERBOSE=false
API_KEY=change-me
`

export const PlaygroundMessage = UiSchema.TaggedEnum({
  UpdatedText: { text: Schema.String },
  UpdatedSecrets: { secrets: Schema.String },
  ToggledMappings: { checked: Schema.Boolean }
})

export const PlaygroundNoDeps = Html.component({
  name: "Playground",
  model: Schema.Struct({ text: Schema.String, secrets: Schema.String, showMappings: Schema.Boolean }),
  message: PlaygroundMessage,
  queries: {
    output: {
      query: Transform.Transform,
      args: ({ model }) => ({
        text: model.text,
        secrets: Array.filter(model.secrets.split(/[\s,]+/), String.isNonEmpty)
      })
    }
  }
}).make({
  init: () => ({ text: example, secrets: "API_KEY", showMappings: true }),
  update: {
    UpdatedText: ($, { text }) => $.evolve({ text }),
    UpdatedSecrets: ($, { secrets }) => $.evolve({ secrets }),
    ToggledMappings: ($, { checked }) => $.evolve({ showMappings: checked })
  },
  view: (h, model) =>
    h.main(
      h.header(
        h.h1("effect-content-mapper"),
        h.p(
          "A content mapper lets TypeScript type check files it does not know. This one gives the values in a ",
          h.code(".env"),
          " file types, as Effect ",
          h.code("Config"),
          "s."
        )
      ),
      h.div.class("panes").children(
        h.section(
          h.label.attr("for", "source").children("app.env"),
          h.textarea.attrs({ id: "source", spellcheck: "false", autocomplete: "off", rows: "14" }).value(model.text)
            .on("input", ({ value }) => PlaygroundMessage.UpdatedText({ text: value })),
          h.label.attr("for", "secrets").children("Names that hold secrets"),
          h.input.attrs({ id: "secrets", spellcheck: "false", autocomplete: "off" }).value(model.secrets)
            .on("input", ({ value }) => PlaygroundMessage.UpdatedSecrets({ secrets: value }))
        ),
        h.section(
          h.h2("What TypeScript sees"),
          AsyncResult.match(h.queries.output, {
            onInitial: () => h.pre.attr("aria-busy", "true"),
            onFailure: () => h.p.attr("role", "alert").children("The mapper stopped working. Reload the page."),
            onSuccess: ({ value }) => [
              h.pre.attr("aria-label", "Generated code").children(model.showMappings ? value.annotated : value.code),
              h.label.class("toggle").children(
                h.input.attrs({ type: "checkbox" }).checked(model.showMappings)
                  .on("change", ({ checked }) => PlaygroundMessage.ToggledMappings({ checked })),
                "Show where each name comes from (line:column, from zero)"
              ),
              value.problems.length > 0 && h.ul.attrs({ class: "problems", "aria-label": "Errors" }).children(
                value.problems.map((problem, index) =>
                  h.li.key(`${index}`).children(`app.env(${problem.line},${problem.column}): ${problem.message}`)
                )
              )
            ]
          })
        )
      )
    )
})

export const Playground = PlaygroundNoDeps.pipe(Component.provide(Transform.layer))
