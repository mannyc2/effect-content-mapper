import { Effect, Layer } from "effect"
import { BrowserHost } from "effect/ui/html"
import { Playground } from "./Playground.ts"

BrowserHost.mount(Playground, {}, document.getElementById("app")!).pipe(Layer.launch, Effect.runFork)
