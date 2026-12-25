/**
 * The page: a file and its generated code, and below them the mapper that made one from the other.
 */
import { Array, Duration, Effect, Layer, Schema, Stream } from "effect"
import { SourceFile } from "effect-content-mapper"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Mount, Query, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Address } from "./Address.ts"
import { CodeEditor } from "./editors/CodeEditor.ts"
import { FacingPages } from "./editors/FacingPages.ts"
import { examples } from "./examples/index.ts"
import { Output, type Problem, Project } from "./Project.ts"
import { Runner } from "./Runner.ts"

export class RunProject extends Query.Service<RunProject>()("playground/RunProject", {
  args: Project,
  success: Schema.Struct({ project: Project, output: Output }),
  // The same project always has the same output.
  staleTime: Duration.infinity
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const runner = yield* Runner
    return (project) => Effect.map(runner.run(project), (output) => ({ project, output }))
  }))
}

export const PlaygroundMessage = UiSchema.TaggedEnum({
  EditedFile: { text: Schema.String },
  EditedMapper: { text: Schema.String },
  EditedOptions: { text: Schema.String },
  RenamedFile: { fileName: Schema.String },
  StoppedEditing: {},
  ChoseGeneratedFile: { index: Schema.Int },
  ClickedCopyLink: {},
  CopiedLink: {},
  FailedCopyLink: {}
})

export class ReplaceAddress extends Command.Service<ReplaceAddress>()("playground/ReplaceAddress", {
  args: { project: Project }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const address = yield* Address
    return ({ project }) => address.replace(project)
  }))
}

export class CopyLink extends Command.Service<CopyLink>()("playground/CopyLink", {
  args: { project: Project },
  success: PlaygroundMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const address = yield* Address
    return ({ project }) =>
      Effect.match(address.copy(project), {
        onSuccess: () => PlaygroundMessage.CopiedLink(),
        onFailure: () => PlaygroundMessage.FailedCopyLink()
      })
  }))
}

const PlaygroundDef = Html.component({
  name: "Playground",
  props: Schema.Struct({ project: Project }),
  model: Schema.Struct({
    project: Project,
    /** Counts the changes, so that each of them can be waited for. */
    edits: Schema.Int,
    /** Which of the generated files shows. */
    generatedFile: Schema.Int,
    link: Schema.Literals(["", "Link copied", "Copy the link from the address bar"])
  }),
  message: PlaygroundMessage,
  queries: {
    result: { query: RunProject, args: ({ model }) => model.project, debounce: "150 millis" }
  }
})

const edit = (change: Partial<Project>) =>
  PlaygroundDef.update(($) =>
    $.evolve({ project: (project) => ({ ...project, ...change }), edits: (edits) => edits + 1, link: "" })
  )

const nothing: Output = { files: [], problems: [], printed: [] }

/** Where a problem is, as compilers print it. */
const placeOf = ({ part, span }: Problem, project: Project) => {
  const path = { mapper: "mapper.ts", text: project.fileName, options: "options" }[part]
  if (span === null) return path
  const { character, line } = new SourceFile.SourceFile({ path, text: project[part] }).positionAt(span.start)
  return `${path}:${line + 1}:${character + 1}`
}

const header = PlaygroundDef.fragment((h, link: string) =>
  h.header(
    h.h1("effect-content-mapper"),
    h.p(
      "TypeScript cannot read this kind of file. The mapper below turns it into code that it can read, and keeps track ",
      "of every word: point at one to follow it. You can change everything here."
    ),
    h.nav.attr("aria-label", "Examples").children(
      Array.map(
        examples,
        ({ id, project, title }) =>
          h.a.key(id).attrs({ href: `#${id}`, "aria-current": project === h.props.project ? "page" : undefined })
            .children(title)
      )
    ),
    h.div.class("actions").children(
      h.p.attr("role", "status").children(link),
      h.button.attr("type", "button").on("click", PlaygroundMessage.ClickedCopyLink()).children("Copy link"),
      h.a.attr("href", "https://github.com/mannyc2/effect-content-mapper").children("GitHub")
    )
  )
)

/** Most mappers generate one file, but there can be more. */
const generatedFiles = PlaygroundDef.fragment((h, { files }: Output, shown: number) =>
  files.length < 2
    ? h.h2("What TypeScript reads")
    : h.select.attr("aria-label", "What TypeScript reads").value(`${shown}`)
      .on("change", ({ value }) => PlaygroundMessage.ChoseGeneratedFile({ index: Number(value) }))
      .children(Array.map(files, ({ name }, index) => h.option.key(name).attr("value", `${index}`).children(name)))
)

const legend = PlaygroundDef.fragment((h) =>
  h.ul.attr("aria-label", "Kinds of pieces").children(
    h.li(h.span.class("piece", "verbatim").children("copied")),
    h.li(h.span.class("piece", "alias").children("renamed")),
    h.li(h.span.class("piece", "atom").children("stands for"))
  )
)

export const PlaygroundNoDeps = PlaygroundDef.make({
  init: ($) => ({ project: $.props.project, edits: 0, generatedFile: 0, link: "" }),
  update: {
    EditedFile: ($, { text }) => $.combine(edit({ text })),
    EditedMapper: ($, { text }) => $.combine(edit({ mapper: text })),
    EditedOptions: ($, { text }) => $.combine(edit({ options: text })),
    RenamedFile: ($, { fileName }) => $.combine(edit({ fileName })),
    StoppedEditing: ($) => $.run(ReplaceAddress.make({ project: $.model.project })),
    ChoseGeneratedFile: ($, { index }) => $.evolve({ generatedFile: index }),
    ClickedCopyLink: ($) => $.run(CopyLink.make({ project: $.model.project })),
    CopiedLink: ($) => $.evolve({ link: "Link copied" }),
    FailedCopyLink: ($) => $.evolve({ link: "Copy the link from the address bar" })
  },
  subscriptions: ({ model }) => [
    model.edits > 0 &&
    Subscription.make(
      "edits",
      model.edits,
      () => Stream.fromEffect(Effect.as(Effect.sleep("500 millis"), PlaygroundMessage.StoppedEditing()))
    )
  ],
  view: (h, model) => {
    // While someone types, this is about the project from a moment ago.
    const { output, project } = AsyncResult.getOrElse(h.queries.result, () => ({
      output: nothing,
      project: model.project
    }))
    const problemsIn = (part: Problem["part"]) => Array.filter(output.problems, (problem) => problem.part === part)
    const generated = output.files[model.generatedFile] ?? output.files[0] ?? null

    return h.div.class("page").children(
      header(h, model.link),
      h.section.class("translation").attr("aria-label", "File and generated code").children(
        h.input.attrs({ "aria-label": "Name of the file", spellcheck: "false", autocomplete: "off" })
          .value(model.project.fileName)
          .on("input", ({ value }) => PlaygroundMessage.RenamedFile({ fileName: value })),
        generatedFiles(h, output, model.generatedFile),
        legend(h),
        h.div.class("pages").onMount(
          FacingPages({ text: project.text, generated, problems: problemsIn("text") }).pipe(
            Mount.map((text) => PlaygroundMessage.EditedFile({ text }))
          )
        )
      ),
      h.main.class("workbench").children(
        h.section.class("mapper").attr("aria-label", "mapper.ts").children(
          h.h2("mapper.ts"),
          h.div.class("editor").onMount(
            CodeEditor({
              label: "mapper.ts",
              language: "typescript",
              text: project.mapper,
              problems: problemsIn("mapper")
            }).pipe(Mount.map((text) => PlaygroundMessage.EditedMapper({ text })))
          )
        ),
        h.div.class("side").children(
          h.section.attr("aria-label", "Options").children(
            h.h2("Options"),
            h.div.class("editor").onMount(
              CodeEditor({
                label: "Options",
                language: "json",
                text: project.options,
                problems: problemsIn("options")
              }).pipe(Mount.map((text) => PlaygroundMessage.EditedOptions({ text })))
            )
          ),
          h.section.attr("aria-label", "Problems").children(
            h.h2("Problems"),
            AsyncResult.isFailure(h.queries.result)
              ? h.p.attr("role", "alert").children("This page stopped working. Reload it.")
              : Array.isReadonlyArrayEmpty(output.problems)
              ? h.p("None")
              : h.ul(
                Array.map(
                  output.problems,
                  (problem, index) =>
                    h.li.key(`${index}`).children(h.code(placeOf(problem, project)), " ", problem.message)
                )
              )
          ),
          Array.isReadonlyArrayNonEmpty(output.printed) &&
            h.section.attr("aria-label", "Printed").children(
              h.h2("Printed"),
              h.pre(Array.join(output.printed, "\n"))
            )
        )
      )
    )
  }
})

export const Playground = PlaygroundNoDeps.pipe(
  Component.provide(Layer.mergeAll(RunProject.layer, ReplaceAddress.layer, CopyLink.layer))
)
