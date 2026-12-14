import { NodeServices } from "@effect/platform-node"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { Command } from "effect/cli"
import path from "node:path"
import { Commands } from "../../src/commands/commands"
import uninstall from "../../src/commands/handlers/uninstall"
import { Updater } from "../../src/services/updater"

const root = process.env.UNINSTALL_TEST_ROOT
if (!root) throw new Error("UNINSTALL_TEST_ROOT must be set")
const home = path.join(root, "home")
// The handler removes the curl binary at process.execPath. Point it at the fixture copy so the real runtime survives.
process.execPath = path.join(home, ".local", "bin", "griphub")

const global = Global.make({
  home,
  data: path.join(root, "data"),
  cache: path.join(root, "cache"),
  config: path.join(root, "config"),
  state: path.join(root, "state"),
  tmp: path.join(root, "tmp"),
  bin: path.join(root, "bin"),
  log: path.join(root, "log"),
  repos: path.join(root, "repos"),
})

// Detection itself is covered by the updater tests; this fixture drives the uninstall handler only.
const updater: Updater.Interface = {
  run: () => Effect.die("uninstall must not check for updates"),
  check: () => Effect.die("uninstall must not check for updates"),
  apply: () => Effect.die("uninstall must not apply updates"),
  managed: () => Effect.die("uninstall must not check the installation owner"),
  latest: () => Effect.die("uninstall must not resolve versions"),
  upgrade: () => Effect.die("uninstall must not upgrade"),
  method: () => Effect.succeed("curl"),
  removal: () => undefined,
}

await Effect.runPromise(
  Command.runWith(Commands.commands.uninstall.spec.pipe(Command.withHandler(uninstall)), { version: "test" })(
    process.argv.slice(2),
  ).pipe(
    Effect.provideService(Updater.Service, updater),
    Effect.provideService(Global.Service, global),
    Effect.provide(NodeServices.layer),
  ),
)
