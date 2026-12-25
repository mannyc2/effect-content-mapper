import { Console, Effect } from "effect"
import { API_KEY, DATABASE_URL, PORT, VERBOSE } from "./app.env"

const program = Effect.gen(function*() {
  const port = yield* PORT
  const url = yield* DATABASE_URL
  yield* Console.log(`Listening on ${port + 1}, with a database on ${url.host}`)
  if (yield* VERBOSE) yield* Console.log("Verbose")
  // A secret stays one: this prints <redacted>.
  yield* Console.log(`The key is ${yield* API_KEY}`)
})

Effect.runFork(program)
