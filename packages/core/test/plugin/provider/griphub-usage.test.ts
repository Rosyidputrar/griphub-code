import { describe, expect } from "bun:test"
import { NodeFileSystem } from "@effect/platform-node"
import { Cause, Deferred, Effect, Fiber, FileSystem, Option } from "effect"
import { HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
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

const httpError = (status: number) => {
  const request = HttpClientRequest.get("https://griphub.test/api")
  return new HttpClientError.HttpClientError({
    reason: new HttpClientError.StatusCodeError({
      request,
      response: HttpClientResponse.fromWeb(request, new Response(null, { status })),
    }),
  })
}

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

  it.effect("restores a file that also carries status and reservation fields", () =>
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
        status: GriphubUsage.statusOk(balanceAt),
        reserved: 0.2,
      })
      yield* GriphubUsage.write(files, { directory, snapshot })

      const stored = yield* Effect.promise(() => Bun.file(path.join(directory, "usage.json")).json())
      expect(stored.status.state).toBe("ok")
      expect(stored.reserved).toBe(0.2)
      expect(stored.available).toBe(47.75)
      // The extra fields do not make an otherwise valid file unreadable.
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

  it.effect("promises a session's floor before reading the balance so a parallel session is blocked", () =>
    Effect.sync(() => {
      const now = Date.parse("2026-12-14T03:00:00.000Z")
      const book = GriphubUsage.reservationBook(() => now)
      // The same order as the http.request hook: floor, ensure, other sessions, read, blocks, roll back on a block.
      const gate = (sessionID: string) => {
        const required = 0.1
        const added = book.ensure(sessionID, required, now)
        const reserved = book.total(sessionID)
        const blocked = GriphubUsage.blocks({ balance: 0.15, live: true }, required, reserved)
        if (blocked && added) book.release(sessionID)
        return { blocked, added }
      }

      // A makes its promise before the portal read, so B sees only 0.05 left and is blocked before its first token.
      expect(gate("ses-a")).toEqual({ blocked: false, added: true })
      expect(book.available(0.15, "ses-b")).toBeCloseTo(0.05)
      expect(gate("ses-b")).toEqual({ blocked: true, added: true })
      // The blocked attempt released its own promise, so A's floor is the only one still held.
      expect(book.total()).toBeCloseTo(0.1)

      // A ended releases its floor, so the waiting session now passes even on the same live balance.
      book.attachStep("ses-a", "step-a")
      book.end("ses-a", "step-a")
      expect(book.available(0.15, "ses-b")).toBe(0.15)
      expect(GriphubUsage.blocks({ balance: 0.15, live: true }, 0.1, book.total("ses-b"))).toBe(false)
    }),
  )

  it.effect("ensures once per session and cleans up a reservation whose end event never arrives", () =>
    Effect.sync(() => {
      let now = Date.parse("2026-12-14T03:00:00.000Z")
      const book = GriphubUsage.reservationBook(() => now)
      const required = 0.1

      // Two gates for the same session must not double its promise.
      expect(book.ensure("ses-a", required, now)).toBe(true)
      expect(book.ensure("ses-a", required, now)).toBe(false)
      expect(book.total()).toBeCloseTo(required)

      // No step ended, so the TTL eventually drops the orphaned promise before it can block a session forever.
      now += GriphubUsage.RESERVATION_TTL_MS - 1
      expect(book.total()).toBeCloseTo(required)
      now += 1
      expect(book.total()).toBe(0)
      expect(book.size).toBe(0)
    }),
  )

  it.effect("releases only the owning step and never a gate-owned or newer reservation", () =>
    Effect.sync(() => {
      const now = Date.parse("2026-12-14T03:00:00.000Z")
      const book = GriphubUsage.reservationBook(() => now)

      // A gate-owned promise can be rolled back, but an attached step owns its promise instead.
      expect(book.ensure("ses-a", 0.1, now)).toBe(true)
      expect(book.release("ses-a")).toBe(true)
      expect(book.ensure("ses-a", 0.1, now)).toBe(true)
      expect(book.attachStep("ses-a", "step-old")).toBe(true)
      expect(book.release("ses-a")).toBe(false)
      expect(book.size).toBe(1)

      // A late end for the replaced step must not release the newer reservation.
      expect(book.attachStep("ses-a", "step-new")).toBe(true)
      expect(book.end("ses-a", "step-old")).toBe(false)
      expect(book.total()).toBeCloseTo(0.1)
      expect(book.end("ses-a", "step-new")).toBe(true)
      expect(book.size).toBe(0)
    }),
  )

  it.effect("fails open on an unknown balance and clears on a key switch or deleted session", () =>
    Effect.sync(() => {
      const now = Date.parse("2026-12-14T03:00:00.000Z")
      const book = GriphubUsage.reservationBook(() => now)
      book.ensure("ses-a", 0.1, now)
      book.ensure("ses-b", 0.1, now)

      // Unknown and restored balances never reserve anything away; the live flag still decides the gate.
      expect(book.available(null, "ses-b")).toBeNull()
      expect(GriphubUsage.blocks({ balance: null, live: true }, 0.1, book.total("ses-b"))).toBe(false)

      // A deleted session drops just its own promise; a key switch clears the whole book.
      book.forget("ses-a")
      expect(book.total("ses-b")).toBe(0)
      expect(book.size).toBe(1)
      book.clear()
      expect(book.size).toBe(0)
    }),
  )

  it.effect("serializes reserved and available without changing the old snapshot shape", () =>
    Effect.sync(() => {
      const at = Date.parse("2026-12-14T03:00:00.000Z")
      const plain = GriphubUsage.snapshot({ now: at, keyHash, balanceAt, usage, models })
      expect("reserved" in plain).toBe(false)
      expect("available" in plain).toBe(false)
      expect("status" in plain).toBe(false)

      const reserved = GriphubUsage.snapshot({ now: at, keyHash, balanceAt, usage, models, reserved: 0.2 })
      expect(reserved.reserved).toBe(0.2)
      expect(reserved.available).toBe(47.75)

      // The status is optional and serializes only the category and times, never an API body.
      const status = GriphubUsage.statusOk(at)
      const withStatus = GriphubUsage.snapshot({ now: at, keyHash, balanceAt, usage, models, status })
      expect(withStatus.status).toEqual(status)
      expect(JSON.stringify(withStatus)).not.toContain("body")
    }),
  )

  it.effect("keeps the balance status and billing status apart in one snapshot", () =>
    Effect.sync(() => {
      const now = Date.parse("2026-12-14T03:00:00.000Z")
      // Balance answers 401 while the request history answers 200: the snapshot still reports auth for the account.
      const balanceFailed = GriphubUsage.statusFromError(httpError(401), now)
      const billingOk = GriphubUsage.statusOk(now + 1_000)
      const auth = GriphubUsage.snapshot({
        now,
        keyHash,
        balanceAt,
        usage,
        models,
        status: balanceFailed,
        billingStatus: billingOk,
      })
      expect(auth.status?.state).toBe("auth")
      expect(auth.billingStatus?.state).toBe("ok")

      // Billing answers 500 while the balance is healthy: `status` stays ok and only `billingStatus` reports network.
      const balanceOk = GriphubUsage.statusOk(now)
      const billingFailed = GriphubUsage.statusFromError(httpError(500), now + 1_000)
      const degraded = GriphubUsage.snapshot({
        now,
        keyHash,
        balanceAt,
        usage,
        models,
        status: balanceOk,
        billingStatus: billingFailed,
      })
      expect(degraded.status?.state).toBe("ok")
      expect(degraded.billingStatus?.state).toBe("network")
      // The old snapshot shape is unchanged when billing was never polled.
      const plain = GriphubUsage.snapshot({ now, keyHash, balanceAt, usage, models, status: balanceOk })
      expect("billingStatus" in plain).toBe(false)
    }),
  )

  it.effect("waits for the portal Retry-After on a 429 or 5xx but keeps the normal cadence otherwise", () =>
    Effect.sync(() => {
      const base = 5_000
      const at = new Date().toISOString()
      expect(GriphubUsage.pollDelay(base)).toBe(base)
      expect(GriphubUsage.pollDelay(base, GriphubUsage.statusOk(Date.now()))).toBe(base)
      expect(GriphubUsage.pollDelay(base, { state: "network", at, retryAfterMs: 12_000 })).toBe(12_000)
      // A short or absent Retry-After never polls faster than the base interval.
      expect(GriphubUsage.pollDelay(base, { state: "network", at, retryAfterMs: 1_000 })).toBe(base)
      expect(GriphubUsage.pollDelay(base, { state: "network", at })).toBe(base)
      // A long portal backoff is capped so the poller still retries within a reasonable time.
      expect(GriphubUsage.pollDelay(base, { state: "network", at, retryAfterMs: 60 * 60_000 })).toBe(
        GriphubUsage.POLL_RETRY_CAP_MS,
      )
      // Auth and cloudflare failures use the normal cadence; only network categories carry a Retry-After.
      expect(GriphubUsage.pollDelay(base, { state: "auth", at, retryAfterMs: 30_000 })).toBe(base)
      expect(GriphubUsage.pollDelay(base, { state: "cloudflare", at, retryAfterMs: 30_000 })).toBe(base)
    }),
  )

  it.effect("classifies portal errors without reading a body and keeps the last success time", () =>
    Effect.sync(() => {
      const now = Date.parse("2026-12-14T03:00:00.000Z")
      expect(GriphubUsage.classifyStatus(401)).toBe("auth")
      expect(GriphubUsage.classifyStatus(403)).toBe("cloudflare")
      expect(GriphubUsage.classifyStatus(429)).toBe("network")
      expect(GriphubUsage.classifyStatus(503)).toBe("network")
      expect(GriphubUsage.classifyStatus(404)).toBe("unknown")
      expect(GriphubUsage.retryAfterMillis("12", now)).toBe(12_000)
      expect(GriphubUsage.retryAfterMillis("2026-12-14T03:00:05.000Z", now)).toBe(5_000)
      expect(GriphubUsage.retryAfterMillis("nonsense", now)).toBeUndefined()

      const ok = GriphubUsage.statusOk(now)
      expect(ok).toEqual({
        state: "ok",
        at: "2026-12-14T03:00:00.000Z",
        lastSuccessAt: "2026-12-14T03:00:00.000Z",
      })
      const failed = GriphubUsage.statusFromError(new Error("offline"), now + 1_000, ok)
      expect(failed.state).toBe("unknown")
      expect(failed.at).toBe("2026-12-14T03:00:01.000Z")
      expect(failed.lastSuccessAt).toBe("2026-12-14T03:00:00.000Z")
      expect(GriphubUsage.statusFromError(new Cause.TimeoutError(), now + 2_000, ok).state).toBe("timeout")
    }),
  )
})
