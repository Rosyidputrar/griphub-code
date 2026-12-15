import { NodeServices } from "@effect/platform-node"
import { EffectFlock } from "@opencode/util/effect-flock"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AppProcess } from "@opencode/util/process"
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { Effect, FileSystem, Layer, PlatformError, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Updater } from "../src/services/updater"
import { testEffect } from "../../core/test/lib/effect"
import { isolatedEnv } from "./fixture/environment"

// Updates are fail-closed unless a feed is configured, and these tests cover the feed-enabled paths.
// Keep the opt-in scoped to this file: the test runner uses --no-isolate, so module scope would leak.
let previousUpdateFeed: string | undefined
beforeAll(() => {
  previousUpdateFeed = process.env.GRIPHUB_UPDATE_FEED
  process.env.GRIPHUB_UPDATE_FEED = "https://opencode.ai/update"
})
afterAll(() => {
  if (previousUpdateFeed === undefined) delete process.env.GRIPHUB_UPDATE_FEED
  else process.env.GRIPHUB_UPDATE_FEED = previousUpdateFeed
})

const it = testEffect(NodeServices.layer)

declare const OPENCODE_CLI_NAME: string | undefined

function fixture(
  respond: (command: {
    readonly command: string
    readonly args: ReadonlyArray<string>
  }) => Partial<AppProcess.RunResult> & {
    error?: AppProcess.AppProcessError
  } = () => ({}),
  name = "@opencode/cli",
  failCleanup = false,
  // The feed may only publish griphub-owned packages; tests override this to replay bad feeds.
  releasePackage = "griphub-code",
  formula?: string,
  executableOverride?: (
    root: string,
    home: string,
  ) => Effect.Effect<string, PlatformError.PlatformError, FileSystem.FileSystem>,
  options: { readonly feed?: string | null; readonly manifest?: boolean } = {},
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    // The updater captures the feed while its layer is built, so a test can scope an explicit value here.
    if (options.feed !== undefined)
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previous = process.env.GRIPHUB_UPDATE_FEED
          if (options.feed === null) delete process.env.GRIPHUB_UPDATE_FEED
          else process.env.GRIPHUB_UPDATE_FEED = options.feed
          return previous
        }),
        (previous) =>
          Effect.sync(() => {
            if (previous === undefined) delete process.env.GRIPHUB_UPDATE_FEED
            else process.env.GRIPHUB_UPDATE_FEED = previous
          }),
      )
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "opencode-updater-" })
    const execPath = process.execPath
    // npm's global layout on POSIX.
    const modules = path.join(root, "lib", "node_modules")
    const executable = executableOverride
      ? yield* executableOverride(root, path.join(root, "home"))
      : formula
        ? path.join(root, "Cellar", formula, "2.0.20", "bin", "opencode")
        : path.join(modules, ...name.split("/"), "bin", "opencode")
    yield* fs.makeDirectory(path.dirname(executable), { recursive: true })
    yield* fs.writeFileString(executable, "binary")
    const hasManifest = !formula && !executableOverride && options.manifest !== false
    if (hasManifest)
      yield* fs.writeFileString(
        path.join(modules, ...name.split("/"), "package.json"),
        JSON.stringify({ name, bin: { opencode: "bin/opencode" } }),
      )
    const requests: string[] = []
    // The updater uses global fetch; scope this replacement to each install test.
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        spyOn(globalThis, "fetch").mockImplementation(
          Object.assign(
            async (input: string | URL | Request) => {
              const url = input instanceof Request ? input.url : input.toString()
              requests.push(url)
              return Response.json({ version: "2.3.4", metadata: { package: releasePackage } })
            },
            { preconnect: fetch.preconnect },
          ),
        ),
      ),
      (request) => Effect.sync(() => request.mockRestore()),
    )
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
    // Windows locates the installer's Git Bash through `git --exec-path`; answer it with a fixture install.
    const git = path.join(root, "Git")
    const bash = process.platform === "win32" ? path.join(git, "bin", "bash.exe") : "bash"
    if (process.platform === "win32") {
      yield* fs.makeDirectory(path.dirname(bash), { recursive: true })
      yield* fs.writeFileString(bash, "bash")
    }
    const commands: string[][] = []
    const paths: Array<string | undefined> = []
    const manifest = path.join(modules, ...name.split("/"), "package.json")
    const updater = yield* Updater.Service.pipe(
      Effect.provide(Updater.layer),
      Effect.provide(
        LayerNode.compile(EffectFlock.node, {
          replacements: [Global.node.replace(Layer.succeed(Global.Service, global))],
        }),
      ),
      Effect.provideService(Global.Service, global),
      Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        remove: (target, options) =>
          failCleanup && target.startsWith(global.cache)
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "remove",
                  pathOrDescriptor: target,
                }),
              )
            : fs.remove(target, options),
        realPath: (input) => (input === execPath ? fs.realPath(executable) : fs.realPath(input)),
      }),
      Effect.provideService(
        AppProcess.Service,
        AppProcess.Service.of({
          ...spawner,
          run: (command) =>
            Effect.suspend(() => {
              if (command._tag !== "StandardCommand") return Effect.die("Unexpected piped install command")
              const args = command.args.map(String)
              const lookup = command.command === "git" && args[0] === "--exec-path"
              if (!lookup) commands.push([command.command, ...args])
              if (!lookup) paths.push(command.options.env?.PATH?.toString())
              const result = lookup
                ? { stdout: Buffer.from(`${path.join(git, "mingw64", "libexec", "git-core")}\n`) }
                : respond({ command: command.command, args })
              if (result.error) return Effect.fail(result.error)
              // Successful installs replace the running copy, which the updater verifies afterwards.
              const installed = args.find((arg) => arg.startsWith(`${name}@`))?.slice(name.length + 1)
              if (hasManifest && installed && (result.exitCode ?? 0) === 0)
                writeFileSync(manifest, JSON.stringify({ name, version: installed, bin: { opencode: "bin/opencode" } }))
              return Effect.succeed({
                command: command.command,
                exitCode: 0,
                stdout: Buffer.alloc(0),
                stderr: Buffer.alloc(0),
                stdoutTruncated: false,
                stderrTruncated: false,
                ...result,
              })
            }),
          runStream: () => Stream.die("Unexpected streaming install command"),
        }),
      ),
    )
    const prefix = yield* fs.realPath(root)
    // Windows keeps the npm on PATH and its default prefix.
    const prefixArgs = process.platform === "win32" ? [] : ["--prefix", prefix]
    return { updater, commands, paths, requests, global, fs, executable, bash, prefix, prefixArgs }
  })
}

const windows = process.platform === "win32" ? it.live : it.live.skip
const unix = process.platform === "win32" ? it.live.skip : it.live

const scopedEnv = (name: string, value: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.env[name]
      process.env[name] = value
      return previous
    }),
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env[name]
        else process.env[name] = previous
      }),
  )

const installs = [
  {
    method: "npm",
    manifest: true,
    command: (prefixArgs: string[]) => [
      "npm",
      "install",
      "--global",
      ...prefixArgs,
      "--allow-scripts=griphub-code",
      "--force",
      "griphub-code@2.3.4-beta.1",
    ],
  },
  {
    method: "pnpm",
    manifest: false,
    command: () => ["pnpm", "add", "--global", "--allow-build=griphub-code", "griphub-code@2.3.4-beta.1"],
  },
  {
    method: "yarn",
    manifest: false,
    command: () => ["yarn", "global", "add", "griphub-code@2.3.4-beta.1"],
  },
  {
    method: "vp",
    manifest: false,
    command: () => ["vp", "update", "-g", "griphub-code@2.3.4-beta.1"],
  },
] as const

installs.forEach(({ method, manifest, command }) => {
  it.live(`${method} installs the explicit griphub feed version without a leading v`, () =>
    Effect.gen(function* () {
      const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub-code", undefined, undefined, {
        manifest,
      })
      yield* test.updater.upgrade(method, "v2.3.4-beta.1")
      expect(test.commands).toEqual([command(test.prefixArgs)])
    }),
  )
})

// Installs a 2.2.7 package at <root>/<directory>, optionally with an npm in <root>/bin.
const installed = (directory: string[], npm = false) =>
  fixture(
    () => ({}),
    "@opencode/cli",
    false,
    "griphub-code",
    undefined,
    (root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const pkg = path.join(root, ...directory)
        yield* fs.makeDirectory(pkg, { recursive: true })
        yield* fs.writeFileString(
          path.join(pkg, "package.json"),
          JSON.stringify({ name: "@opencode/cli", version: "2.2.7", bin: { opencode: "bin/opencode" } }),
        )
        if (npm) {
          yield* fs.makeDirectory(path.join(root, "bin"), { recursive: true })
          yield* fs.writeFileString(path.join(root, "bin", "npm"), "npm")
        }
        return path.join(pkg, "bin", "opencode")
      }),
  )
const npmGlobal = ["lib", "node_modules", "@opencode", "cli"]

// Version managers such as fnm give each Node install its own prefix, while the npm on PATH may belong to another one.
unix("npm runs from the prefix that owns the running binary with that prefix's node first on PATH", () =>
  Effect.gen(function* () {
    const test = yield* installed(npmGlobal, true)
    const npm = path.join(test.prefix, "bin", "npm")
    yield* test.updater.method()
    yield* test.updater.upgrade("npm", "2.2.7")
    const removal = test.updater.removal("npm")
    if (!removal) return yield* Effect.die("Expected npm removal command")
    yield* removal.run
    expect(test.commands[0]).toEqual([npm, "list", "-g", "--depth=0", "--prefix", test.prefix, "@opencode/cli"])
    expect(test.commands.slice(5).map((command) => command.slice(0, 5))).toEqual([
      [npm, "install", "--global", "--prefix", test.prefix],
      [npm, "uninstall", "--global", "--prefix", test.prefix],
    ])
    const first = path.join(test.prefix, "bin") + path.delimiter
    expect(test.paths.map((value) => value?.startsWith(first) ?? false)).toEqual([
      true,
      false,
      false,
      false,
      false,
      true,
      true,
    ])
  }),
)

unix("npm only derives a prefix when the running package is that prefix's global package", () =>
  Effect.gen(function* () {
    const test = yield* installed(["lib", "node_modules", "wrapper", "node_modules", "@opencode", "cli"], true)
    yield* test.updater.method()
    expect(test.commands[0]).toEqual(["npm", "list", "-g", "--depth=0", "@opencode/cli"])
    expect(test.paths[0]).toBeUndefined()
  }),
)

const managers = [
  {
    name: "Volta",
    label: "~/.volta",
    directory: [".volta", "tools", "image", "packages", "@opencode", "cli", ...npmGlobal],
    command: "volta install griphub-code",
  },
  {
    name: "Volta",
    label: "custom VOLTA_HOME",
    directory: ["volta-home", "tools", "image", "packages", "@opencode", "cli", ...npmGlobal],
    command: "volta install griphub-code",
  },
  {
    name: "mise",
    label: "mise npm backend",
    directory: ["mise", "installs", "npm-opencode-cli", "2.2.7", ...npmGlobal],
    command: "mise use -g npm:griphub-code",
  },
] as const

managers.forEach((manager) => {
  it.live(`${manager.label} installs print the ${manager.name} command instead of updating in place`, () =>
    Effect.gen(function* () {
      const test = yield* installed([...manager.directory], true)
      expect(yield* test.updater.method()).toBeUndefined()
      const latest = yield* test.updater.managed()
      const pinned = yield* test.updater.managed("v2.2.6")
      expect(latest?.title).toBe(`OpenCode is managed by ${manager.name}`)
      expect(latest?.command).toBe(`${manager.command}@2.3.4`)
      expect(pinned?.command).toBe(`${manager.command}@2.2.6`)
      const applied = yield* test.updater.apply("2.3.4").pipe(Effect.flip)
      expect(applied.message).toBe(`OpenCode is managed by ${manager.name}. Update it with ${manager.command}@2.3.4`)
      // An explicit --method keeps its existing command and installs the griphub feed package.
      yield* test.updater.upgrade("npm", "2.3.4")
      expect(test.commands).toEqual([
        ["npm", "install", "--global", "--allow-scripts=griphub-code", "--force", "griphub-code@2.3.4"],
      ])
    }),
  )
})
;[
  ["mise", "installs", "node", "24.22.2"],
  [".volta", "tools", "image", "node", "22.23.4"],
].forEach((node) => {
  it.live(`npm globals under ${node.slice(0, 3).join("/")} stay npm installs`, () =>
    Effect.gen(function* () {
      const test = yield* installed([...node, ...npmGlobal])
      expect(yield* test.updater.managed()).toBeUndefined()
      yield* test.updater.method()
      expect(test.commands).toHaveLength(5)
    }),
  )
})

it.live("vp force-installs the griphub feed package that replaces the existing binary owner", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub-code")
    yield* test.updater.upgrade("vp", "v2.3.4-beta.1")
    expect(test.commands).toEqual([["vp", "install", "-g", "--force", "griphub-code@2.3.4-beta.1"]])
  }),
)

it.live("vp removes the package from its managed global store", () =>
  Effect.gen(function* () {
    const test = yield* fixture()
    const removal = test.updater.removal("vp")
    if (!removal) return yield* Effect.die("Expected vp removal command")
    expect(removal.command).toEqual(["vp", "uninstall", "-g", "@opencode/cli"])
    yield* removal.run
    expect(test.commands).toEqual([["vp", "uninstall", "-g", "@opencode/cli"]])
  }),
)
;[0, 1].forEach((exitCode) => {
  it.live(`bun isolates and removes its install cache after exit ${exitCode}`, () =>
    Effect.gen(function* () {
      const test = yield* fixture((command) => {
        expect(command.command).toBe("bun")
        expect(existsSync(command.args[4])).toBe(true)
        return { exitCode, stderr: Buffer.from("bun install failed") }
      })
      const result = yield* test.updater.upgrade("bun", "v2.3.4-beta.1").pipe(Effect.flip, Effect.option)
      const cache = test.commands[0]?.[5]
      expect(cache).toStartWith(path.join(test.global.cache, "update-"))
      expect(test.commands).toEqual([
        ["bun", "install", "--global", "--trust", "--cache-dir", cache, "griphub-code@2.3.4-beta.1"],
      ])
      expect(yield* test.fs.readDirectory(test.global.cache)).toEqual([])
      expect(result._tag).toBe(exitCode === 0 ? "None" : "Some")
      if (result._tag === "Some") expect(result.value.message).toBe("bun install failed")
    }),
  )
})

it.live("bun ignores install cache cleanup failures", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", true)
    yield* test.updater.upgrade("bun", "v2.3.4-beta.1")
    expect(test.commands).toHaveLength(1)
  }),
)
it.live("curl never fetches or runs the removed OpenCode installer", () =>
  Effect.gen(function* () {
    const test = yield* fixture()
    const [upgrade, latest] = yield* Effect.all(
      [
        test.updater.upgrade("curl", "v2.3.4-beta.1").pipe(Effect.flip),
        test.updater.latest("curl").pipe(Effect.flip),
      ],
      { concurrency: 1 },
    )
    for (const error of [upgrade, latest]) {
      expect(error).toBeInstanceOf(Updater.UpgradeError)
      expect(error.message).toContain("never downloads or runs the OpenCode install script")
    }
    expect(test.requests).toEqual([])
    expect(test.commands).toEqual([])
    expect(yield* test.fs.exists(test.global.cache)).toBe(false)
  }),
)

it.live("upgrades fail closed without an update feed before fetching or spawning", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub-code", undefined, undefined, {
      feed: null,
    })
    const [upgrade, latest] = yield* Effect.all(
      [
        test.updater.upgrade("npm", "2.3.4").pipe(Effect.flip),
        test.updater.latest().pipe(Effect.flip),
      ],
      { concurrency: 1 },
    )
    for (const error of [upgrade, latest]) {
      expect(error).toBeInstanceOf(Updater.UpgradeError)
      expect(error.message).toBe(
        "This build has no update feed configured, so it does not contact the OpenCode update service or run its installer.",
      )
    }
    expect(test.requests).toEqual([])
    expect(test.commands).toEqual([])
  }),
)

it.live("invalid version targets never execute a command or create a cache", () =>
  Effect.gen(function* () {
    const test = yield* fixture()
    yield* Effect.forEach(Updater.methods, (method) =>
      Effect.forEach(
        ["", "latest", "2.3", "01.2.3", "vv2.3.4", "2.3.4; echo unsafe", "--global", "v2.3.4\n--force"],
        (version) =>
          Effect.gen(function* () {
            const error = yield* test.updater.upgrade(method, version).pipe(Effect.flip)
            expect(error.message).toBe(`Invalid version: ${version}`)
          }),
      ),
    )
    expect(test.commands).toEqual([])
    expect(yield* test.fs.exists(test.global.cache)).toBe(false)
  }),
)

it.live("install failures expose stderr and process errors do not report success", () =>
  Effect.gen(function* () {
    const failed = yield* fixture(() => ({ exitCode: 1, stderr: Buffer.from("  registry denied access\n") }))
    const error = yield* failed.updater.upgrade("npm", "2.3.4").pipe(Effect.flip)
    expect(error.message).toBe("registry denied access")
    const missing = yield* fixture(() => ({ error: new AppProcess.AppProcessError({ command: "npm" }) }))
    const unavailable = yield* missing.updater.upgrade("npm", "2.3.4").pipe(Effect.flip)
    expect(unavailable.message).toBe("Failed to update with npm")
    expect(failed.commands).toHaveLength(1)
    expect(missing.commands).toHaveLength(1)
  }),
)
;(["npm", "pnpm", "bun", "yarn", "vp", undefined] as const).forEach((method) => {
  it.live(`method detection identifies ${method ?? "an unknown installation"} using the V2 package`, () =>
    Effect.gen(function* () {
      const test = yield* fixture((command) => ({
        stdout: Buffer.from(
          command.command === method
            ? method === "vp"
              ? JSON.stringify([{ name: "@opencode/cli", version: "2.3.4" }])
              : "@opencode/cli@2.3.4"
            : command.command === "vp"
              ? "[]"
              : "opencode-ai@1.0.0",
        ),
      }))
      expect(yield* test.updater.method()).toBe(method)
      expect(test.commands).toEqual([
        ["npm", "list", "-g", "--depth=0", ...test.prefixArgs, "@opencode/cli"],
        ["pnpm", "list", "-g", "--depth=0", "@opencode/cli"],
        ["bun", "pm", "ls", "-g"],
        ["yarn", "global", "list"],
        ["vp", "list", "-g", "--json", "@opencode/cli"],
      ])
    }),
  )
})

it.live("method detection tolerates unavailable package managers", () =>
  Effect.gen(function* () {
    const test = yield* fixture((command) =>
      command.command === "yarn"
        ? { stdout: Buffer.from("@opencode/cli@2.3.4") }
        : { error: new AppProcess.AppProcessError({ command: command.command }) },
    )
    expect(yield* test.updater.method()).toBe("yarn")
    expect(test.commands).toHaveLength(5)
  }),
)

it.live("vp detection ignores no-match output that repeats the package name", () =>
  Effect.gen(function* () {
    const test = yield* fixture((command) => ({
      stdout: Buffer.from(command.command === "vp" ? "No global packages matching '@opencode/cli'." : ""),
    }))
    expect(yield* test.updater.method()).toBeUndefined()
  }),
)

it.live("Homebrew installs a griphub formula from the feed", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub", "griphub")
    expect(yield* test.updater.method()).toBe("brew")
    expect(yield* test.updater.latest()).toBe("2.3.4")
    yield* test.updater.upgrade("brew", "2.3.4")
    expect(test.commands).toEqual([["brew", "upgrade", "griphub"]])
    expect(test.requests).toEqual([
      "https://opencode.ai/update/api/local/cli/homebrew?current=local",
      "https://opencode.ai/update/api/local/cli/homebrew?current=local",
    ])
  }),
)

const wingetExecutable = (root: string) =>
  path.join(
    root,
    "AppData",
    "Local",
    "Microsoft",
    "WinGet",
    "Packages",
    "Griphub_Microsoft.Winget.Source_8wekyb3d8bbwe",
    "opencode.exe",
  )
const wingetArgs = (id: string) => [
  "--id",
  id,
  "--exact",
  "--source",
  "winget",
  "--accept-source-agreements",
  "--disable-interactivity",
]

it.live("WinGet installs, upgrades, and removes the griphub package from the feed", () =>
  Effect.gen(function* () {
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub",
      undefined,
      (root) => Effect.succeed(wingetExecutable(root)),
    )
    expect(yield* test.updater.method()).toBe("winget")
    expect(yield* test.updater.latest()).toBe("2.3.4")
    yield* test.updater.upgrade("winget", "v2.3.4")
    const removal = test.updater.removal("winget")
    if (!removal) return yield* Effect.die("Expected winget removal command")
    yield* removal.run
    // Upgrades use the feed's package identifier; uninstall targets the identifier that owns the running copy.
    expect(test.commands).toEqual([
      [
        "winget",
        "upgrade",
        ...wingetArgs("griphub"),
        "--version",
        "2.3.4",
        "--silent",
        "--accept-package-agreements",
      ],
      ["winget", "uninstall", ...wingetArgs("Griphub")],
    ])
    expect(test.requests).toEqual([
      "https://opencode.ai/update/api/local/cli/winget?current=local",
      "https://opencode.ai/update/api/local/cli/winget?current=local",
    ])
  }),
)

it.live("brew and winget reject a feed without a griphub package before spawning", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "opencode")
    const errors = yield* Effect.all(
      [
        test.updater.upgrade("brew", "2.3.4").pipe(Effect.flip),
        test.updater.upgrade("winget", "2.3.4").pipe(Effect.flip),
      ],
      { concurrency: 1 },
    )
    for (const error of errors) {
      expect(error).toBeInstanceOf(Updater.UpgradeError)
      expect(error.message).toContain("Feed pembaruan griphub belum tersedia")
    }
    expect(test.commands).toEqual([])
    // Both methods fetch their own feed endpoint; neither reads the upstream formula or WinGet index.
    expect(test.requests).toHaveLength(2)
  }),
)

it.live("brew and winget reject the squatted griphub-evil package before spawning", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub-evil", "griphub-evil")
    expect(yield* test.updater.method()).toBeUndefined()
    const errors = yield* Effect.all(
      [
        test.updater.upgrade("brew", "2.3.4").pipe(Effect.flip),
        test.updater.upgrade("winget", "2.3.4").pipe(Effect.flip),
      ],
      { concurrency: 1 },
    )
    for (const error of errors) {
      expect(error).toBeInstanceOf(Updater.UpgradeError)
      expect(error.message).toContain("Feed pembaruan griphub belum tersedia")
      expect(error.message).toContain('"griphub-evil"')
    }
    expect(test.commands).toEqual([])
    expect(test.requests).toHaveLength(2)
  }),
)

it.live("brew detects the exact griphub formula case-insensitively", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "Griphub", "Griphub")
    expect(yield* test.updater.method()).toBe("brew")
    yield* test.updater.upgrade("brew", "2.3.4")
    expect(test.commands).toEqual([["brew", "upgrade", "Griphub"]])
  }),
)

it.live("winget rejects a squatted package identifier while keeping the exact one", () =>
  Effect.gen(function* () {
    const evil = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub",
      undefined,
      (root) =>
        Effect.succeed(
          path.join(
            root,
            "AppData",
            "Local",
            "Microsoft",
            "WinGet",
            "Packages",
            "GriphubEvil_Microsoft.Winget.Source_8wekyb3d8bbwe",
            "opencode.exe",
          ),
        ),
    )
    expect(yield* evil.updater.method()).toBeUndefined()
    expect(evil.commands).toEqual([])
    const exact = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub",
      undefined,
      (root) => Effect.succeed(wingetExecutable(root)),
    )
    expect(yield* exact.updater.method()).toBe("winget")
  }),
)

;["opencode", "evil-pkg", "griphub-evil", "@griphub/cli-evil"].forEach((offered) => {
  it.live(`npm rejects the feed package "${offered}" before spawning`, () =>
    Effect.gen(function* () {
      const test = yield* fixture(() => ({}), "@opencode/cli", false, offered)
      const error = yield* test.updater.upgrade("npm", "2.3.4").pipe(Effect.flip)
      expect(error).toBeInstanceOf(Updater.UpgradeError)
      expect(error.message).toContain("Feed pembaruan griphub belum tersedia")
      expect(error.message).toContain(`"${offered}"`)
      expect(test.commands).toEqual([])
      expect(test.requests).toHaveLength(1)
    }),
  )
})

// The allowlist is exact, so every listed griphub-owned name still installs with its own allow-scripts entry.
;["griphub", "griphub-code", "@griphub/cli"].forEach((packageName) => {
  it.live(`npm installs the exact griphub package "${packageName}" from the feed`, () =>
    Effect.gen(function* () {
      const test = yield* fixture(() => ({}), "@opencode/cli", false, packageName)
      yield* test.updater.upgrade("npm", "2.3.4")
      expect(test.commands).toHaveLength(1)
      expect(test.commands[0]).toContain(`--allow-scripts=${packageName}`)
      expect(test.commands[0]).toContain(`${packageName}@2.3.4`)
      expect(test.requests).toHaveLength(1)
    }),
  )
})

;["http://feed.example/update", "feed.example/update", "ftp://feed.example/update"].forEach((feed) => {
  it.live(`a non-https feed "${feed}" is unconfigured and contacts nothing`, () =>
    Effect.gen(function* () {
      const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub-code", undefined, undefined, { feed })
      const [upgrade, latest] = yield* Effect.all(
        [test.updater.upgrade("npm", "2.3.4").pipe(Effect.flip), test.updater.latest().pipe(Effect.flip)],
        { concurrency: 1 },
      )
      for (const error of [upgrade, latest]) {
        expect(error).toBeInstanceOf(Updater.UpgradeError)
        expect(error.message).toContain("Feed pembaruan griphub belum tersedia")
        expect(error.message).toContain("https")
      }
      expect(test.requests).toEqual([])
      expect(test.commands).toEqual([])
    }),
  )
})

it.live("an https feed reaches the update service", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub-code", undefined, undefined, {
      feed: "https://feed.example/update/",
    })
    yield* test.updater.upgrade("npm", "2.3.4")
    expect(test.requests).toEqual(["https://feed.example/update/api/local/cli/npm?current=local"])
    expect(test.commands).toHaveLength(1)
  }),
)

it.live("npm installs the griphub feed package with its allow-scripts allowlist", () =>
  Effect.gen(function* () {
    const test = yield* fixture(() => ({}), "@opencode/cli", false, "griphub-code")
    yield* test.updater.upgrade("npm", "v2.3.4-beta.1")
    expect(test.commands).toHaveLength(1)
    expect(test.commands[0]).toContain("--allow-scripts=griphub-code")
    expect(test.commands[0]).toContain("griphub-code@2.3.4-beta.1")
    expect(test.requests).toHaveLength(1)
  }),
)

// Links are named opencode-upgrade-<pid>-<random>.exe; read them from inside the installer run.
const links = (directory: string) =>
  existsSync(directory) ? readdirSync(directory).filter((name) => name.startsWith("opencode-")) : []
const upgradeLinks = (directory: string) =>
  links(directory).filter((name) => name.startsWith(`opencode-upgrade-${process.pid}-`))

windows("windows keeps a second link to the running binary in the cache while the installer runs", () =>
  Effect.gen(function* () {
    const layout = { executable: "", cache: "" }
    const test = yield* fixture(() => {
      expect(readFileSync(layout.executable, "utf8")).toBe("binary")
      const held = upgradeLinks(layout.cache)
      expect(held).toHaveLength(1)
      expect(readFileSync(path.join(layout.cache, held[0]), "utf8")).toBe("binary")
      return {}
    })
    layout.executable = test.executable
    layout.cache = test.global.cache
    yield* test.fs.makeDirectory(test.global.cache, { recursive: true })
    // pid 999999999 does not exist; pid 4 is System, alive but not openable (EPERM).
    yield* test.fs.writeFileString(path.join(test.global.cache, "opencode-upgrade-999999999-dead.exe"), "exited")
    yield* test.fs.writeFileString(path.join(test.global.cache, "opencode-service-4-aa.exe"), "inaccessible")
    yield* test.updater.upgrade("bun", "2.3.4")
    expect(test.commands).toHaveLength(1)
    // The installed path never disappears; the extra link is released and only dead ones are swept.
    expect(yield* test.fs.readFileString(test.executable)).toBe("binary")
    expect(links(test.global.cache)).toEqual(["opencode-service-4-aa.exe"])
  }),
)

windows("windows releases the link when the installer fails", () =>
  Effect.gen(function* () {
    const layout = { cache: "" }
    const test = yield* fixture(() => {
      expect(upgradeLinks(layout.cache)).toHaveLength(1)
      return { exitCode: 1, stderr: Buffer.from("registry denied access") }
    })
    layout.cache = test.global.cache
    const error = yield* test.updater.upgrade("npm", "2.3.4").pipe(Effect.flip)
    expect(error.message).toBe("registry denied access")
    expect(yield* test.fs.readFileString(test.executable)).toBe("binary")
    expect(links(test.global.cache)).toEqual([])
  }),
)

windows("windows keeps the uninstall link in the temporary directory, not the removed cache", () =>
  Effect.gen(function* () {
    const layout = { tmp: "" }
    const test = yield* fixture(() => {
      expect(upgradeLinks(layout.tmp)).toHaveLength(1)
      return {}
    })
    layout.tmp = test.global.tmp
    yield* test.fs.makeDirectory(test.global.cache, { recursive: true })
    const removal = test.updater.removal("bun")
    if (!removal) return yield* Effect.die("Expected bun removal command")
    yield* removal.run
    expect(test.commands).toEqual([["bun", "remove", "--global", "@opencode/cli"]])
    expect(links(test.global.cache)).toEqual([])
    expect(links(test.global.tmp)).toEqual([])
  }),
)

windows("windows refuses the curl installer without linking or running it", () =>
  Effect.gen(function* () {
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      (_root, home) => Effect.succeed(path.join(home, ".opencode", "bin", "opencode.exe")),
    )
    const original = process.execPath
    process.execPath = test.executable
    yield* Effect.addFinalizer(() => Effect.sync(() => (process.execPath = original)))
    expect(yield* test.updater.method()).toBe("curl")
    const error = yield* test.updater.upgrade("curl", "2.3.4").pipe(Effect.flip)
    expect(error).toBeInstanceOf(Updater.UpgradeError)
    expect(error.message).toContain("never downloads or runs the OpenCode install script")
    expect(test.commands).toEqual([])
    expect(test.requests).toEqual([])
    expect(yield* test.fs.readFileString(test.executable)).toBe("binary")
    expect(links(test.global.cache)).toEqual([])
  }),
)

unix("curl method detection resolves symlinked home directories", () =>
  Effect.gen(function* () {
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      (root, home) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const realHome = path.join(root, "real-home")
          const bin = path.join(realHome, ".opencode", "bin", "opencode")
          yield* fs.makeDirectory(path.dirname(bin), { recursive: true })
          yield* fs.symlink(realHome, home)
          return bin
        }),
    )
    expect(yield* test.updater.method()).toBe("curl")
    expect(test.commands).toEqual([])
  }),
)

unix("the griphub installer binary at ~/.local/bin is the curl method", () =>
  Effect.gen(function* () {
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      (_root, home) => Effect.succeed(path.join(home, ".local", "bin", "griphub")),
    )
    expect(yield* test.updater.method()).toBe("curl")
    expect(test.commands).toEqual([])
  }),
)

unix("the legacy ~/.cache/griphub/bin binary is the curl method", () =>
  Effect.gen(function* () {
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      (_root, home) => Effect.succeed(path.join(home, ".cache", "griphub", "bin", "griphub")),
    )
    expect(yield* test.updater.method()).toBe("curl")
  }),
)

unix("GRIPHUB_INSTALL_DIR names the griphub installer directory", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const install = yield* fs.makeTempDirectoryScoped({ prefix: "griphub-install-" })
    yield* scopedEnv("GRIPHUB_INSTALL_DIR", install)
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      () => Effect.succeed(path.join(install, "griphub")),
    )
    expect(yield* test.updater.method()).toBe("curl")
  }),
)

unix("a symlinked home still resolves the griphub installer binary", () =>
  Effect.gen(function* () {
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      (root, home) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const realHome = path.join(root, "real-home")
          const bin = path.join(realHome, ".local", "bin", "griphub")
          yield* fs.makeDirectory(path.dirname(bin), { recursive: true })
          yield* fs.symlink(realHome, home)
          return bin
        }),
    )
    expect(yield* test.updater.method()).toBe("curl")
  }),
)

unix("upstream ~/.opencode/bin/opencode remains the curl method", () =>
  Effect.gen(function* () {
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      (_root, home) => Effect.succeed(path.join(home, ".opencode", "bin", "opencode")),
    )
    expect(yield* test.updater.method()).toBe("curl")
  }),
)

windows("the griphub installer binary under LOCALAPPDATA is the curl method", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const localAppData = yield* fs.makeTempDirectoryScoped({ prefix: "griphub-localappdata-" })
    yield* scopedEnv("LOCALAPPDATA", localAppData)
    const test = yield* fixture(
      () => ({}),
      "@opencode/cli",
      false,
      "griphub-code",
      undefined,
      () => Effect.succeed(path.join(localAppData, "griphub", "griphub.exe")),
    )
    expect(yield* test.updater.method()).toBe("curl")
  }),
)

windows("windows leaves a source checkout's runtime alone", () =>
  Effect.gen(function* () {
    const layout = { cache: "" }
    const test = yield* fixture(() => {
      expect(links(layout.cache)).toEqual([])
      return {}
    }, "not-opencode")
    layout.cache = test.global.cache
    yield* test.updater.upgrade("bun", "2.3.4")
    expect(test.commands).toHaveLength(1)
  }),
)

unix("other platforms never link the running binary", () =>
  Effect.gen(function* () {
    const layout = { cache: "" }
    const test = yield* fixture(() => {
      expect(links(layout.cache)).toEqual([])
      return {}
    })
    layout.cache = test.global.cache
    yield* test.updater.upgrade("bun", "2.3.4")
    expect(yield* test.fs.readFileString(test.executable)).toBe("binary")
  }),
)

const uninstallFixture = path.join(import.meta.dir, "fixture", "uninstall.ts")

async function runUninstall(args: ReadonlyArray<string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "griphub-uninstall-"))
  const home = path.join(root, "home")
  const binary = path.join(home, ".local", "bin", "griphub")
  mkdirSync(path.dirname(binary), { recursive: true })
  writeFileSync(binary, "binary")
  for (const [directory, name] of [
    ["cache", "cache.txt"],
    ["data", "data.txt"],
    ["config", "config.json"],
    ["state", "state.json"],
  ] as const) {
    mkdirSync(path.join(root, directory), { recursive: true })
    writeFileSync(path.join(root, directory, name), directory)
  }
  try {
    const child = Bun.spawn([process.execPath, uninstallFixture, ...args], {
      cwd: path.join(import.meta.dir, ".."),
      env: isolatedEnv(root, { UNINSTALL_TEST_ROOT: root }),
      stdout: "pipe",
      stderr: "pipe",
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { stdout, stderr, code, root, home, binary }
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
}

const unixTest = process.platform === "win32" ? test.skip : test
const windowsTest = process.platform === "win32" ? test : test.skip

test("uninstall --dry-run reports the curl binary it will remove", async () => {
  const result = await runUninstall(["--dry-run"])
  try {
    expect(result.code, result.stderr).toBe(0)
    expect(result.stdout).toContain("Uninstall griphub code")
    expect(result.stdout).toContain("Installation method: curl")
    expect(result.stdout).toContain("shared by griphub code versions and channels")
    expect(result.stdout).toContain(`Binary: ${result.binary} (will be removed)`)
    expect(result.stdout).toContain("Dry run - no changes made")
    expect(existsSync(result.binary)).toBe(true)
  } finally {
    rmSync(result.root, { recursive: true, force: true })
  }
})

unixTest("uninstall removes the curl binary and keeps data, config, and state", async () => {
  const result = await runUninstall(["--force"])
  try {
    expect(result.code, result.stderr).toBe(0)
    expect(result.stdout).toContain("Removed binary")
    expect(existsSync(result.binary)).toBe(false)
    expect(existsSync(path.join(result.root, "cache"))).toBe(false)
    expect(readFileSync(path.join(result.root, "data", "data.txt"), "utf8")).toBe("data")
    expect(readFileSync(path.join(result.root, "config", "config.json"), "utf8")).toBe("config")
    expect(readFileSync(path.join(result.root, "state", "state.json"), "utf8")).toBe("state")
  } finally {
    rmSync(result.root, { recursive: true, force: true })
  }
})

windowsTest("uninstall leaves the running binary for a manual delete on Windows", async () => {
  const result = await runUninstall(["--force"])
  try {
    expect(result.code, result.stderr).toBe(0)
    expect(result.stdout).toContain(`del "${result.binary}"`)
    expect(existsSync(result.binary)).toBe(true)
  } finally {
    rmSync(result.root, { recursive: true, force: true })
  }
})

test("Node distribution honors the compile-time CLI name", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      import.meta.path,
      "--define",
      'OPENCODE_CLI_NAME="opencode2-node"',
      "--test-name-pattern",
      "^Node distribution resolves the published npm package$",
    ],
    {
      cwd: path.join(import.meta.dir, ".."),
      stdout: "ignore",
      stderr: "pipe",
      // Bun 1.4 can reuse cached modules compiled with different --define values.
      env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
    },
  )
  const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
  expect(code, stderr).toBe(0)
  expect(stderr).toContain("1 pass")
})

if (typeof OPENCODE_CLI_NAME === "string" && OPENCODE_CLI_NAME === "opencode2-node") {
  it.live("Node distribution resolves the published npm package", () =>
    Effect.gen(function* () {
      const test = yield* fixture(
        (command) => ({
          stdout: Buffer.from(command.command === "npm" ? "@opencode/cli-node@2.3.4" : ""),
        }),
        "@opencode/cli-node",
      )
      expect(yield* test.updater.method()).toBe("npm")
      yield* test.updater.upgrade("npm", "v2.3.4")
      yield* test.updater.upgrade("vp", "v2.3.4")
      expect(test.commands).toEqual([
        ["npm", "list", "-g", "--depth=0", ...test.prefixArgs, "@opencode/cli-node"],
        ["pnpm", "list", "-g", "--depth=0", "@opencode/cli-node"],
        ["bun", "pm", "ls", "-g"],
        ["yarn", "global", "list"],
        ["vp", "list", "-g", "--json", "@opencode/cli-node"],
        [
          "npm",
          "install",
          "--global",
          ...test.prefixArgs,
          "--allow-scripts=griphub-code",
          "--force",
          "griphub-code@2.3.4",
        ],
        ["vp", "install", "-g", "--force", "griphub-code@2.3.4"],
      ])
    }),
  )
}
