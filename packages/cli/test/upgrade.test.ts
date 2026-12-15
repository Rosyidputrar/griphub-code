import { describe, expect, spyOn, test } from "bun:test"
import { NodeServices } from "@effect/platform-node"
import { EffectFlock } from "@opencode/util/effect-flock"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AppProcess } from "@opencode/util/process"
import { Effect, FileSystem, Layer, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Updater } from "../src/services/updater"
import { renderHelp } from "./fixture/help"

describe.concurrent("upgrade command", () => {
  test("is registered in root help and documents its options", async () => {
    const root = await renderHelp(["--help"])
    const help = await renderHelp(["upgrade", "--help"])
    expect(root.exitCode).toBe(0)
    expect(root.stdout).toContain("upgrade")
    expect(help.exitCode).toBe(0)
    expect(help.stdout).toContain("[<target>]")
    expect(help.stdout).toContain("--method")
    expect(help.stdout).toContain("-m")
  }, 30_000)

  test("detects the installation method and resolves the latest version", async () => {
    const result = await cli([])
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual(["method", { latest: "npm" }, { method: "npm", version: "0.0.0-beta-new" }])
    expect(result.stdout).toContain("Upgrade complete")
  }, 30_000)

  test("resolves the latest version for an explicit method without detection", async () => {
    const result = await cli(["--method", "pnpm"], { UPGRADE_TEST_METHOD: "brew" })
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual([{ latest: "pnpm" }, { method: "pnpm", version: "0.0.0-beta-new" }])
  }, 30_000)

  test("accepts an explicit version and method without detection or a version lookup", async () => {
    const result = await cli(["v0.0.0-beta-target", "--method", "pnpm"])
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual([{ method: "pnpm", version: "v0.0.0-beta-target" }])
    expect(result.stdout).toContain("0.0.0-beta-old → 0.0.0-beta-target")
  }, 30_000)

  test("accepts the short method flag and an explicit major upgrade", async () => {
    const result = await cli(["2.0.0", "-m", "bun"])
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual([{ method: "bun", version: "2.0.0" }])
  }, 30_000)

  test("accepts vp as an explicit installation method", async () => {
    const result = await cli(["2.0.0", "--method", "vp"])
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual([{ method: "vp", version: "2.0.0" }])
  }, 30_000)

  test("skips the already installed version", async () => {
    const result = await cli(["v0.0.0-beta-old"])
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual(["method"])
    expect(result.stdout).toContain("already installed")
  }, 30_000)

  test("requires an explicit method when detection fails", async () => {
    const result = await cli([], { UPGRADE_TEST_METHOD: "unknown" })
    expect(result.exitCode).toBe(1)
    expect(result.events).toEqual(["method"])
    expect(result.stdout).toContain("Pass --method")
  }, 30_000)

  test("rejects unsupported methods before attempting an upgrade", async () => {
    const result = await cli(["--method", "apt"])
    expect(result.exitCode).not.toBe(0)
    expect(result.events).toEqual([])
  }, 30_000)

  test("reports version lookup failures without installing", async () => {
    const result = await cli([], { UPGRADE_TEST_LATEST_ERROR: "1" })
    expect(result.exitCode).toBe(1)
    expect(result.events).toEqual(["method", { latest: "npm" }])
    expect(result.stdout).toContain("Update check failed")
  }, 30_000)

  test("reports installation failures with a nonzero exit code", async () => {
    const result = await cli([], { UPGRADE_TEST_INSTALL_ERROR: "1" })
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toContain("Upgrade failed")
    expect(result.stdout).toContain("Permission denied")
    expect(result.stdout).not.toContain("Upgrade complete")
  }, 30_000)

  test("fails fast without an update feed and never contacts opencode.ai", async () => {
    const result = await cli([], { GRIPHUB_UPDATE_FEED: "", UPGRADE_TEST_REPORT_FETCH: "1" })
    expect(result.exitCode).toBe(1)
    expect(result.events).toEqual([["fetch", []]])
    expect(result.stdout).toContain("Pembaruan otomatis belum tersedia untuk griphub code")
  }, 30_000)

  ;["http://feed.example/update", "feed.example/update", "ftp://feed.example/update"].forEach((feed) => {
    test(`rejects the non-https feed "${feed}" before detecting an installation method`, async () => {
      const result = await cli([], { GRIPHUB_UPDATE_FEED: feed, UPGRADE_TEST_REPORT_FETCH: "1" })
      expect(result.exitCode).toBe(1)
      // No "method" event: the handler fails before resolving Updater.Service or detecting anything.
      expect(result.events).toEqual([["fetch", []]])
      expect(result.stdout).toContain("Pembaruan otomatis belum tersedia untuk griphub code")
      expect(result.stdout).toContain("https")
    }, 30_000)
  })

  test("accepts an https feed and detects the installation method", async () => {
    const result = await cli([], { GRIPHUB_UPDATE_FEED: "https://feed.example/update" })
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual(["method", { latest: "npm" }, { method: "npm", version: "0.0.0-beta-new" }])
  }, 30_000)
})

describe("configuredFeed", () => {
  test("returns only an absolute https feed without a trailing slash", () => {
    expect(Updater.configuredFeed("")).toBeUndefined()
    expect(Updater.configuredFeed("   ")).toBeUndefined()
    expect(Updater.configuredFeed("http://feed.example/update")).toBeUndefined()
    expect(Updater.configuredFeed("ftp://feed.example/update")).toBeUndefined()
    expect(Updater.configuredFeed("feed.example/update")).toBeUndefined()
    expect(Updater.configuredFeed(" https://feed.example/update/ ")).toBe("https://feed.example/update")
    expect(Updater.configuredFeed("https://feed.example/update/path?x=1")).toBe(
      "https://feed.example/update/path?x=1",
    )
  })
})

describe.concurrent("automatic update checks", () => {
  test("do not fetch when no update feed is configured", async () => {
    const result = await inspect({})
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual([
      ["result", null],
      ["fetch", []],
    ])
  }, 30_000)

  test("check the configured feed when the environment opts in", async () => {
    const result = await inspect({ GRIPHUB_UPDATE_FEED: "https://feed.example/update" })
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual([
      ["result", { type: "available", version: "9.9.9" }],
      ["fetch", ["https://feed.example/update/api/test/cli/npm?current=0.0.0-test"]],
    ])
  }, 30_000)

  test("do not fetch when the feed is not an https URL", async () => {
    const result = await inspect({ GRIPHUB_UPDATE_FEED: "http://feed.example/update" })
    expect(result.exitCode).toBe(0)
    expect(result.events).toEqual([
      ["result", null],
      ["fetch", []],
    ])
  }, 30_000)
})

describe("updater service without an update feed", () => {
  test("latest and apply fail closed without fetching or spawning", async () => {
    const result = await realUpdater(undefined, (updater) =>
      Effect.all([updater.latest().pipe(Effect.flip), updater.apply("9.9.9").pipe(Effect.flip)], {
        concurrency: 1,
      }),
    )
    expect(result.value.map((error) => error.message)).toEqual([
      "This build has no update feed configured, so it does not contact the OpenCode update service or run its installer.",
      "This build has no update feed configured, so it does not contact the OpenCode update service or run its installer.",
    ])
    expect(result.fetchCalls).toBe(0)
    expect(result.spawnCalls).toBe(0)
    expect(result.commands).toEqual([])
  }, 30_000)

  test("a whitespace-only feed is treated as unconfigured", async () => {
    const result = await realUpdater("   ", (updater) => updater.latest().pipe(Effect.flip))
    expect(result.value.message).toContain("no update feed configured")
    expect(result.fetchCalls).toBe(0)
    expect(result.spawnCalls).toBe(0)
    expect(result.commands).toEqual([])
  }, 30_000)

  ;[
    ["an http feed", "http://feed.example/update"],
    ["a non-URL feed", "feed.example/update"],
  ].forEach(([label, feed]) => {
    test(`${label} is treated as unconfigured and contacts nothing`, async () => {
      const result = await realUpdater(feed, (updater) =>
        Effect.all([updater.upgrade("npm", "9.9.9").pipe(Effect.flip), updater.latest().pipe(Effect.flip)], {
          concurrency: 1,
        }),
      )
      expect(result.value.map((error) => error.message)).toEqual([
        expect.stringContaining("Feed pembaruan griphub belum tersedia"),
        expect.stringContaining("Feed pembaruan griphub belum tersedia"),
      ])
      result.value.forEach((error) => expect(error.message).toContain("https"))
      expect(result.fetchCalls).toBe(0)
      expect(result.spawnCalls).toBe(0)
      expect(result.commands).toEqual([])
    }, 30_000)
  })
})

describe("updater service with an opt-in feed", () => {
  const feed = "https://feed.example/update"
  const reject = (result: { value: Error; spawnCalls: number; commands: string[][] }) => {
    expect(result.value.message).toContain("Feed pembaruan griphub belum tersedia")
    expect(result.spawnCalls).toBe(0)
    expect(result.commands).toEqual([])
  }

  test("rejects the upstream OpenCode package before spawning", async () => {
    const result = await realUpdater(
      feed,
      (updater) => updater.upgrade("npm", "9.9.9").pipe(Effect.flip),
      () => ({ version: "9.9.9", metadata: { package: "opencode" } }),
    )
    reject(result)
    expect(result.value.message).toContain('"opencode"')
  }, 30_000)

  test("rejects an arbitrary feed package before spawning", async () => {
    const result = await realUpdater(
      feed,
      (updater) => updater.upgrade("npm", "9.9.9").pipe(Effect.flip),
      () => ({ version: "9.9.9", metadata: { package: "evil-pkg" } }),
    )
    reject(result)
    expect(result.value.message).toContain('"evil-pkg"')
  }, 30_000)

  test("rejects the squatted griphub-evil package before spawning", async () => {
    const result = await realUpdater(
      feed,
      (updater) => updater.upgrade("npm", "9.9.9").pipe(Effect.flip),
      () => ({ version: "9.9.9", metadata: { package: "griphub-evil" } }),
    )
    reject(result)
    expect(result.value.message).toContain('"griphub-evil"')
  }, 30_000)

  ;["griphub", "griphub-code", "@griphub/cli"].forEach((packageName) => {
    test(`accepts the exact griphub package "${packageName}" and allowlists its scripts`, async () => {
      const result = await realUpdater(
        feed,
        (updater) => updater.upgrade("npm", "9.9.9").pipe(Effect.flip),
        () => ({ version: "9.9.9", metadata: { package: packageName } }),
      )
      expect(result.commands).toHaveLength(1)
      expect(result.commands[0]).toContain(`--allow-scripts=${packageName}`)
      expect(result.commands[0]).toContain(`${packageName}@9.9.9`)
      expect(result.spawnCalls).toBe(0)
    }, 30_000)
  })

  test("fails when the feed does not publish its own package", async () => {
    const missing = await realUpdater(
      feed,
      (updater) => updater.upgrade("npm", "9.9.9").pipe(Effect.flip),
      () => ({ version: "9.9.9" }),
    )
    reject(missing)
    const empty = await realUpdater(
      feed,
      (updater) => updater.upgrade("npm", "9.9.9").pipe(Effect.flip),
      () => ({}),
    )
    reject(empty)
  }, 30_000)

  test("fails for brew and winget when the feed has no griphub package", async () => {
    const result = await realUpdater(
      feed,
      (updater) =>
        Effect.all(
          [updater.upgrade("brew", "9.9.9").pipe(Effect.flip), updater.upgrade("winget", "9.9.9").pipe(Effect.flip)],
          { concurrency: 1 },
        ),
      () => ({ version: "9.9.9" }),
    )
    expect(result.value).toHaveLength(2)
    result.value.forEach((error) => expect(error.message).toContain("Feed pembaruan griphub belum tersedia"))
    expect(result.spawnCalls).toBe(0)
    expect(result.commands).toEqual([])
  }, 30_000)

  test("fails the curl method without fetching the upstream installer", async () => {
    const result = await realUpdater(feed, (updater) => updater.upgrade("curl", "9.9.9").pipe(Effect.flip))
    expect(result.value.message).toContain("never downloads or runs the OpenCode install script")
    expect(result.fetchCalls).toBe(0)
    expect(result.spawnCalls).toBe(0)
    expect(result.commands).toEqual([])
  }, 30_000)

  test("installs a griphub-owned npm package from the feed", async () => {
    const result = await realUpdater(
      feed,
      (updater) => updater.upgrade("npm", "9.9.9").pipe(Effect.flip),
      () => ({ version: "9.9.9", metadata: { package: "griphub-code" } }),
    )
    expect(result.commands).toHaveLength(1)
    expect(result.commands[0]).toContain("--allow-scripts=griphub-code")
    expect(result.commands[0]).toContain("griphub-code@9.9.9")
    expect(result.spawnCalls).toBe(0)
  }, 30_000)
})

async function realUpdater<T>(
  feed: string | undefined,
  body: (updater: Updater.Interface) => Effect.Effect<T, unknown>,
  respond: (url: string) => unknown = () => ({ version: "9.9.9", metadata: { package: "griphub" } }),
) {
  const root = await mkdtemp(path.join(os.tmpdir(), "opencode-updater-real-"))
  const saved = process.env.GRIPHUB_UPDATE_FEED
  if (feed === undefined) delete process.env.GRIPHUB_UPDATE_FEED
  else process.env.GRIPHUB_UPDATE_FEED = feed
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: string | URL | Request) =>
        Response.json(respond(input instanceof Request ? input.url : input.toString())),
      { preconnect: fetch.preconnect },
    ),
  )
  const spawnSpy = spyOn(Bun, "spawn")
  const commands: string[][] = []
  try {
    const global = Global.make({
      home: path.join(root, "home"),
      data: path.join(root, "data"),
      cache: path.join(root, "cache"),
      config: path.join(root, "config"),
      state: path.join(root, "state"),
      tmp: path.join(root, "tmp"),
      bin: path.join(root, "bin"),
      log: path.join(root, "log"),
      repos: path.join(root, "repos"),
    })
    const value = await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        yield* fs.makeDirectory(global.home, { recursive: true })
        const updater = yield* Updater.Service.pipe(
          Effect.provide(Updater.layer),
          Effect.provideService(Global.Service, global),
          Effect.provideService(
            AppProcess.Service,
            AppProcess.Service.of({
              ...spawner,
              run: (command) =>
                Effect.suspend(() => {
                  commands.push(
                    command._tag === "StandardCommand" ? [command.command, ...command.args.map(String)] : [command._tag],
                  )
                  return Effect.fail(new AppProcess.AppProcessError({ command: command._tag }))
                }),
              runStream: () => Stream.die("Unexpected streaming command"),
            }),
          ),
        )
        return yield* body(updater)
      }).pipe(
        Effect.provide(
          LayerNode.compile(LayerNode.group([Global.node, AppProcess.node, EffectFlock.node]), {
            replacements: [Global.node.replace(Layer.succeed(Global.Service, global))],
          }),
        ),
        Effect.provide(NodeServices.layer),
        Effect.scoped,
      ),
    )
    return { value, fetchCalls: fetchSpy.mock.calls.length, spawnCalls: spawnSpy.mock.calls.length, commands }
  } finally {
    fetchSpy.mockRestore()
    spawnSpy.mockRestore()
    if (saved === undefined) delete process.env.GRIPHUB_UPDATE_FEED
    else process.env.GRIPHUB_UPDATE_FEED = saved
    await rm(root, { recursive: true, force: true })
  }
}

async function cli(args: string[], env: Record<string, string> = {}, entry = "fixture/upgrade.ts") {
  const root = await mkdtemp(path.join(os.tmpdir(), "opencode-upgrade-"))
  try {
    const child = Bun.spawn(
      [process.execPath, "--define", 'OPENCODE_VERSION="0.0.0-beta-old"', path.join(import.meta.dir, entry), ...args],
      {
        cwd: path.join(import.meta.dir, ".."),
        env: {
          ...process.env,
          OPENCODE_TEST_HOME: root,
          XDG_DATA_HOME: path.join(root, "data"),
          XDG_CONFIG_HOME: path.join(root, "config"),
          XDG_CACHE_HOME: path.join(root, "cache"),
          XDG_STATE_HOME: path.join(root, "state"),
          OPENCODE_DISABLE_AUTOUPDATE: "1",
          GRIPHUB_UPDATE_FEED: "https://feed.example/update",
          ...env,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    const events = stdout
      .split("\n")
      .filter((line) => line.startsWith("EVENT "))
      .map((line) => JSON.parse(line.slice(6)))
    expect(await Bun.file(path.join(root, "state", "griphub", "service-local.json")).exists()).toBe(false)
    return { stdout, stderr, exitCode, events }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function inspect(env: Record<string, string>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "opencode-inspect-"))
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        "--define",
        'OPENCODE_VERSION="0.0.0-test"',
        "--define",
        'OPENCODE_CHANNEL="test"',
        path.join(import.meta.dir, "fixture", "inspect.ts"),
      ],
      {
        cwd: path.join(import.meta.dir, ".."),
        env: {
          ...process.env,
          OPENCODE_TEST_HOME: root,
          XDG_DATA_HOME: path.join(root, "data"),
          XDG_CONFIG_HOME: path.join(root, "config"),
          XDG_CACHE_HOME: path.join(root, "cache"),
          XDG_STATE_HOME: path.join(root, "state"),
          OPENCODE_DISABLE_AUTOUPDATE: "",
          GRIPHUB_UPDATE_FEED: "",
          ...env,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    const events = stdout
      .split("\n")
      .filter((line) => line.startsWith("EVENT "))
      .map((line) => JSON.parse(line.slice(6)))
    return { stdout, stderr, exitCode, events }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
