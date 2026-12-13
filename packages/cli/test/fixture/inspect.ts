import { NodeServices } from "@effect/platform-node"
import { EffectFlock } from "@opencode/util/effect-flock"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AppProcess } from "@opencode/util/process"
import { Effect } from "effect"
import os from "node:os"
import path from "node:path"
import { Updater } from "../../src/services/updater"

const requests: string[] = []
globalThis.fetch = Object.assign(
  async (...args: Parameters<typeof fetch>) => {
    const input = args[0]
    requests.push(input instanceof Request ? input.url : input.toString())
    return Response.json({ version: "9.9.9", metadata: { package: "@opencode/cli" } })
  },
  { preconnect: fetch.preconnect },
)

const root = process.env.OPENCODE_TEST_HOME ?? path.join(os.tmpdir(), "griphub-inspect")
const global = Global.layerWith({
  home: root,
  data: path.join(root, "data"),
  cache: path.join(root, "cache"),
  config: path.join(root, "config"),
  state: path.join(root, "state"),
  tmp: path.join(root, "tmp"),
  bin: path.join(root, "bin"),
  log: path.join(root, "log"),
  repos: path.join(root, "repos"),
})

await Effect.runPromise(
  Effect.gen(function* () {
    const updater = yield* Updater.Service
    const result = yield* updater.run()
    console.log(`EVENT ${JSON.stringify(["result", result ?? null])}`)
    console.log(`EVENT ${JSON.stringify(["fetch", requests])}`)
  }).pipe(
    Effect.provide(Updater.layer),
    Effect.provide(
      LayerNode.compile(LayerNode.group([Global.node, AppProcess.node, EffectFlock.node]), {
        replacements: [Global.node.replace(global)],
      }),
    ),
    Effect.provide(NodeServices.layer),
    Effect.scoped,
  ),
)
