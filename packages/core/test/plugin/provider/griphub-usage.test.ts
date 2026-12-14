import { describe, expect } from "bun:test"
import { NodeFileSystem } from "@effect/platform-node"
import { Deferred, Effect, Fiber, FileSystem, Option } from "effect"
import fs from "node:fs/promises"
import path from "node:path"
import { GriphubUsage } from "@opencode/core/plugin/provider/griphub-usage"
import { SharedCache } from "@opencode/core/shared-cache"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { it } from "../../lib/effect"

const usage = { balance: 47.95, discountRate: 0, creditExpiresAt: "2027-01-10T17:42:32.930Z" }
const keyHash = SharedCache.fingerprint("sk-live-123")
const balanceAt = Date.parse("2026-12-14T02:30:00.000Z")

const models = [
  { id: "glm-5.4", healthy: true, creditsPerMillion: 4, floorCredits: 0.1 },
  { id: "glm-5.3-flash", healthy: false, creditsPerMillion: undefined, floorCredits: undefined },
]

describe("griphub usage snapshot", () => {
  it.effect("serializes the catalog and account state", () =>
    Effect.sync(() => {
      expect(
        GriphubUsage.snapshot({ now: Date.parse("2026-12-14T03:00:00.000Z"), keyHash, balanceAt, usage, models }),
      ).toEqual({
        updatedAt: "2026-12-14T03:00:00.000Z",
        balanceAt: "2026-12-14T02:30:00.000Z",
        keyHash,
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

  it.effect("keeps the API key out of the snapshot even when the caller carries it", () =>
    Effect.sync(() => {
      const leaked = { ...usage, apiKey: "sk-live-123", key: "sk-other-456" } as GriphubUsage.Usage
      const snapshot = GriphubUsage.snapshot({ now: Date.now(), keyHash, balanceAt, usage: leaked, models })
      const text = JSON.stringify(snapshot)
      expect(text).not.toContain("sk-")
      expect(text).not.toContain("apiKey")
      expect(snapshot.keyHash).toBe(keyHash)
    }),
  )

  it.effect("writes a valid 0600 snapshot in a temporary directory", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-usage-")).path
      const directory = path.join(root, "griphub")
      const snapshot = GriphubUsage.snapshot({
        now: Date.parse("2026-12-14T03:00:00.000Z"),
        keyHash,
        balanceAt,
        usage,
        models,
      })

      yield* GriphubUsage.write(files, { directory, snapshot })

      const target = path.join(directory, "usage.json")
      const text = yield* Effect.promise(() => Bun.file(target).text())
      expect(JSON.parse(text)).toEqual(snapshot)
      const info = yield* Effect.promise(() => fs.stat(target))
      expect(info.mode & 0o777).toBe(0o600)
      expect(yield* GriphubUsage.restore(files, directory, keyHash)).toEqual({
        ...usage,
        balanceAt: "2026-12-14T02:30:00.000Z",
      })
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("deletes a snapshot written for another key", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-usage-")).path
      const directory = path.join(root, "griphub")
      const target = path.join(directory, "usage.json")
      yield* GriphubUsage.write(files, {
        directory,
        snapshot: GriphubUsage.snapshot({ now: Date.now(), keyHash, balanceAt, usage, models }),
      })

      expect(yield* GriphubUsage.restore(files, directory, "0000000000000000")).toBeUndefined()
      expect(yield* Effect.promise(() => Bun.file(target).exists())).toBe(false)
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("restores an older file without balanceAt as unknown", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-usage-")).path
      const directory = path.join(root, "griphub")
      yield* files.makeDirectory(directory, { recursive: true })
      yield* Effect.promise(() =>
        Bun.write(path.join(directory, "usage.json"), JSON.stringify({ keyHash, ...usage })),
      )

      expect(yield* GriphubUsage.restore(files, directory, keyHash)).toEqual({ ...usage, balanceAt: null })
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("keeps a restored balance time across a later publish and advances it on a live read", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-usage-")).path
      const directory = path.join(root, "griphub")
      yield* GriphubUsage.write(files, {
        directory,
        snapshot: GriphubUsage.snapshot({
          now: Date.parse("2026-12-14T03:00:00.000Z"),
          keyHash,
          balanceAt,
          usage,
          models,
        }),
      })

      const restored = yield* GriphubUsage.restore(files, directory, keyHash)
      expect(restored).not.toBeUndefined()
      if (!restored) return
      expect(restored.balanceAt).toBe("2026-12-14T02:30:00.000Z")

      // Publishing a restored snapshot later must keep the portal reading time, not reuse updatedAt as its age.
      const republished = GriphubUsage.snapshot({
        now: Date.parse("2026-12-14T04:00:00.000Z"),
        keyHash,
        balanceAt: restored.balanceAt === null ? 0 : Date.parse(restored.balanceAt),
        usage: restored,
        models,
      })
      expect(republished.updatedAt).toBe("2026-12-14T04:00:00.000Z")
      expect(republished.balanceAt).toBe("2026-12-14T02:30:00.000Z")

      // A successful live portal read stamps the new time.
      const liveAt = Date.parse("2026-12-14T05:00:00.000Z")
      expect(GriphubUsage.snapshot({ now: liveAt, keyHash, balanceAt: liveAt, usage, models }).balanceAt).toBe(
        "2026-12-14T05:00:00.000Z",
      )
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("keeps a live low balance blocking while its portal read is recent", () =>
    Effect.sync(() => {
      const now = Date.now()
      const low = { balance: 0.005, discountRate: 0, creditExpiresAt: null }
      const reading = GriphubUsage.failed(low, { live: true, liveAt: now - 1_000 }, now)
      expect(GriphubUsage.blocks(reading)).toBe(true)
    }),
  )

  it.effect("stops blocking once the last live read is older than five minutes", () =>
    Effect.sync(() => {
      const now = Date.now()
      const low = { balance: 0.005, discountRate: 0, creditExpiresAt: null }
      const reading = GriphubUsage.failed(low, { live: true, liveAt: now - GriphubUsage.LIVE_MAX_AGE_MS - 1 }, now)
      expect(GriphubUsage.blocks(reading)).toBe(false)
    }),
  )

  it.effect("never blocks on a restored balance after a failed refresh", () =>
    Effect.sync(() => {
      const now = Date.now()
      const restored = { balance: 0.005, discountRate: 0, creditExpiresAt: null }
      expect(GriphubUsage.blocks(GriphubUsage.failed(restored, { live: false, liveAt: 0 }, now))).toBe(false)
    }),
  )

  it.effect("blocks a request on a live balance below the cheapest model floor", () =>
    Effect.sync(() => {
      expect(GriphubUsage.blocks({ balance: 0.005, live: true })).toBe(true)
      expect(GriphubUsage.blocks({ balance: 0.05, live: true })).toBe(false)
      expect(GriphubUsage.blocks({ balance: null, live: true })).toBe(false)
    }),
  )

  it.effect("gates on the floor of the requested model", () =>
    Effect.sync(() => {
      expect(GriphubUsage.blocks({ balance: 0.05, live: true }, 0.1)).toBe(true)
      expect(GriphubUsage.blocks({ balance: 0.05, live: true }, 0.01)).toBe(false)
    }),
  )

  it.effect("never blocks a restore or a failed read even when the requested floor is higher", () =>
    Effect.sync(() => {
      const now = Date.now()
      const low = { balance: 0.05, discountRate: 0, creditExpiresAt: null }
      expect(GriphubUsage.blocks(GriphubUsage.failed(low, { live: false, liveAt: 0 }, now), 0.1)).toBe(false)
      expect(GriphubUsage.blocks({ balance: 0.05, live: false }, 0.1)).toBe(false)
    }),
  )

  it.effect("uses a warm cache only while it belongs to the active key", () =>
    Effect.sync(() => {
      const now = Date.now()
      expect(GriphubUsage.cacheValid({ at: now - 1_000, now, keyHash, currentKeyHash: keyHash })).toBe(true)
      expect(
        GriphubUsage.cacheValid({ at: now - 1_000, now, keyHash, currentKeyHash: "0000000000000000" }),
      ).toBe(false)
    }),
  )

  it.effect("rejects an unset or stale cache even for the same account", () =>
    Effect.sync(() => {
      const now = Date.now()
      expect(GriphubUsage.cacheValid({ at: 0, now, keyHash, currentKeyHash: keyHash })).toBe(false)
      expect(GriphubUsage.cacheValid({ at: now - 30_000, now, keyHash, currentKeyHash: keyHash })).toBe(false)
      expect(GriphubUsage.cacheValid({ at: now - 1_000, now, keyHash: undefined, currentKeyHash: keyHash })).toBe(
        false,
      )
    }),
  )

  it.effect("refuses to move a snapshot's updatedAt backwards", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-usage-")).path
      const directory = path.join(root, "griphub")
      const target = path.join(directory, "usage.json")
      const at = (now: string, balance: number) =>
        GriphubUsage.snapshot({ now: Date.parse(now), keyHash, balanceAt, usage: { ...usage, balance }, models })
      const stored = () => Effect.promise(() => Bun.file(target).json())

      yield* GriphubUsage.write(files, { directory, snapshot: at("2026-12-14T04:00:00.000Z", 40) })
      // A slower process finishing an older write must not overwrite the newer snapshot.
      yield* GriphubUsage.write(files, { directory, snapshot: at("2026-12-14T03:00:00.000Z", 30) })
      expect(yield* stored()).toMatchObject({ updatedAt: "2026-12-14T04:00:00.000Z", balance: 40 })

      // Equal timestamps are also ignored so a duplicate publish cannot replace newer account fields.
      yield* GriphubUsage.write(files, { directory, snapshot: at("2026-12-14T04:00:00.000Z", 25) })
      expect(yield* stored()).toMatchObject({ updatedAt: "2026-12-14T04:00:00.000Z", balance: 40 })

      yield* GriphubUsage.write(files, { directory, snapshot: at("2026-12-14T05:00:00.000Z", 50) })
      expect(yield* stored()).toMatchObject({ updatedAt: "2026-12-14T05:00:00.000Z", balance: 50 })
      expect(yield* GriphubUsage.restore(files, directory, keyHash)).toMatchObject({ balance: 50 })
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("throttles a snapshot publish triggered by a balance decrement", () =>
    Effect.sync(() => {
      expect(GriphubUsage.publishDue(0, 123)).toBe(true)
      expect(GriphubUsage.publishDue(1_000, 1_000 + GriphubUsage.PUBLISH_INTERVAL_MS - 1)).toBe(false)
      expect(GriphubUsage.publishDue(1_000, 1_000 + GriphubUsage.PUBLISH_INTERVAL_MS)).toBe(true)
    }),
  )

  it.effect("runs only one portal read while another is in flight", () =>
    Effect.gen(function* () {
      const gate = GriphubUsage.fetchGate()
      const release = yield* Deferred.make<void>()
      const started = yield* Deferred.make<void>()
      let gets = 0
      const first = yield* gate
        .now(
          Effect.gen(function* () {
            gets++
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return 1
          }),
        )
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.await(started)

      // A second caller must not start a GET while the first one holds the permit.
      const second = yield* gate.now(
        Effect.sync(() => {
          gets++
          return 2
        }),
      )
      expect(Option.isNone(second)).toBe(true)

      yield* Deferred.succeed(release, undefined)
      expect(Option.getOrUndefined(yield* Fiber.join(first))).toBe(1)
      expect(gets).toBe(1)
    }),
  )
})
