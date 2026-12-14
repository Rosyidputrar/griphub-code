import { describe, expect } from "bun:test"
import { NodeFileSystem } from "@effect/platform-node"
import { Effect, FileSystem } from "effect"
import fs from "node:fs/promises"
import path from "node:path"
import { GriphubUsage } from "@opencode/core/plugin/provider/griphub-usage"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { it } from "../../lib/effect"

const usage = { balance: 47.95, discountRate: 0, creditExpiresAt: "2027-01-10T17:42:32.930Z" }

const models = [
  { id: "glm-5.4", healthy: true, creditsPerMillion: 4, floorCredits: 0.1 },
  { id: "glm-5.3-flash", healthy: false, creditsPerMillion: undefined, floorCredits: undefined },
]

describe("griphub usage snapshot", () => {
  it.effect("serializes the catalog and account state", () =>
    Effect.sync(() => {
      expect(
        GriphubUsage.snapshot({ now: Date.parse("2026-12-14T03:00:00.000Z"), usage, models }),
      ).toEqual({
        updatedAt: "2026-12-14T03:00:00.000Z",
        balance: 47.95,
        discountRate: 0,
        creditExpiresAt: "2027-01-10T17:42:32.930Z",
        models: [
          { id: "glm-5.4", healthy: true, creditsPerMillion: 4, floorCredits: 0.1 },
          { id: "glm-5.3-flash", healthy: false, creditsPerMillion: null, floorCredits: null },
        ],
      })
    }),
  )

  it.effect("keeps credentials out of the file even when the caller carries them", () =>
    Effect.sync(() => {
      const leaked = { ...usage, apiKey: "sk-live-123", key: "sk-other-456" } as GriphubUsage.Usage
      const text = JSON.stringify(GriphubUsage.snapshot({ now: Date.now(), usage: leaked, models }))
      expect(text).not.toContain("sk-")
      expect(text).not.toContain("apiKey")
    }),
  )

  it.effect("writes a valid 0600 snapshot in a temporary directory", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-usage-")).path
      const directory = path.join(root, "griphub")
      const snapshot = GriphubUsage.snapshot({ now: Date.parse("2026-12-14T03:00:00.000Z"), usage, models })

      yield* GriphubUsage.write(files, { directory, snapshot })

      const target = path.join(directory, "usage.json")
      const text = yield* Effect.promise(() => Bun.file(target).text())
      expect(JSON.parse(text)).toEqual(snapshot)
      const info = yield* Effect.promise(() => fs.stat(target))
      expect(info.mode & 0o777).toBe(0o600)
      expect(yield* GriphubUsage.restore(files, directory)).toEqual(usage)
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )
})
