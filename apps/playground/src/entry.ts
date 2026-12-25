import { Effect, Layer, Stream } from "effect"
import { BrowserHost } from "effect/ui/html"
import * as Address from "./Address.ts"
import { Playground } from "./Playground.ts"
import { Runner } from "./Runner.ts"

// oxlint-disable-next-line typescript/no-non-null-assertion -- index.html has it
const app = document.getElementById("app")!

// Links to examples, and going back, only change the address. Either way, the page starts again with another project.
Stream.fromEventListener(window, "hashchange").pipe(
  Stream.map(() => location.hash),
  Stream.prepend([location.hash]),
  Stream.mapEffect(Address.decode),
  Stream.switchMap((project) => Stream.fromEffect(Layer.launch(BrowserHost.mount(Playground, { project }, app)))),
  Stream.provide(Layer.merge(Runner.layer, Address.Address.layer)),
  Stream.runDrain,
  Effect.runFork
)
