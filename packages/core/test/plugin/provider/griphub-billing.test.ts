import { describe, expect } from "bun:test"
import { NodeFileSystem } from "@effect/platform-node"
import { Effect, FileSystem } from "effect"
import path from "node:path"
import { GriphubUsage } from "@opencode/core/plugin/provider/griphub-usage"
import { SharedCache } from "@opencode/core/shared-cache"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { it } from "../../lib/effect"

const usage = { balance: 47.95, discountRate: 0, creditExpiresAt: "2027-01-10T17:42:32.930Z" }
const keyHash = SharedCache.fingerprint("sk-live-123")
const balanceAt = Date.parse("2026-12-14T02:30:00.000Z")
const model = "glm-5.3-flash"
const models = [{ id: model, healthy: true, creditsPerMillion: 4, floorCredits: 0.1 }]
const base = Date.parse("2026-12-15T06:12:45.000Z")
const at = (milliseconds: number) => base + milliseconds
const iso = (milliseconds: number) => new Date(milliseconds).toISOString()

const tokens = (input = 5_712, output = 128, reasoning = 90, cache = 384) => ({ input, output, reasoning, cache })

const request = (input: Partial<GriphubUsage.BillingRequest> & { id: number }): GriphubUsage.BillingRequest => {
  const creditsCharged = input.creditsCharged ?? 0.1
  const floorMinimum = input.floorMinimum ?? 0.1
  return {
    model,
    timestamp: iso(at(3_000)),
    status: "success",
    creditsCharged,
    floorMinimum,
    tokenCredits: 0.004088,
    inputTokens: 5_712,
    outputTokens: 128,
    reasoningTokens: 90,
    cacheTokens: 384,
    atFloor: floorMinimum !== null && creditsCharged === floorMinimum,
    ...input,
  }
}

const step = (input: Partial<GriphubUsage.Pending> = {}): GriphubUsage.Pending => ({
  stepID: "step-1",
  sessionID: "ses_1",
  model,
  started: at(0),
  credentialID: "cred_1",
  keyHash,
  ...input,
})

const session = (credits: number, exact: boolean, updatedAt = iso(at(0))) => ({ credits, exact, updatedAt })

describe("griphub billing snapshot", () => {
  it.effect("round-trips billing through the atomic snapshot and keeps old files valid", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-billing-")).path
      const directory = path.join(root, "griphub")
      const target = path.join(directory, "usage.json")
      const first = request({ id: 10218966 })
      const billing = {
        updatedAt: "2026-12-15T06:12:50.000Z",
        polledAt: "2026-12-15T06:12:55.000Z",
        requests: [first],
        sessions: {
          ses_1: { credits: 0.1, exact: true, updatedAt: "2026-12-15T06:12:50.000Z", last: first },
        },
      }
      const snapshot = GriphubUsage.snapshot({
        now: Date.parse("2026-12-15T06:13:00.000Z"),
        keyHash,
        balanceAt,
        usage,
        models,
        billing,
      })

      expect(snapshot.billing).toEqual(billing)
      expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot)
      yield* GriphubUsage.write(files, { directory, snapshot })
      expect(yield* Effect.promise(() => Bun.file(target).json())).toEqual(snapshot)
      expect(yield* GriphubUsage.restore(files, directory, keyHash)).toEqual({
        ...usage,
        balanceAt: "2026-12-14T02:30:00.000Z",
        billing,
      })

      // A file written before billing existed must still restore; no billing key is invented.
      const legacy = path.join(root, "legacy")
      yield* files.makeDirectory(legacy, { recursive: true })
      yield* Effect.promise(() => Bun.write(path.join(legacy, "usage.json"), JSON.stringify({ keyHash, ...usage })))
      expect(yield* GriphubUsage.restore(files, legacy, keyHash)).toEqual({ ...usage, balanceAt: null })
      expect(
        GriphubUsage.snapshot({ now: Date.now(), keyHash, balanceAt, usage, models }),
      ).not.toHaveProperty("billing")
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("restores an older billing file without atFloor or polledAt", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-billing-legacy-")).path
      const directory = path.join(root, "griphub")
      yield* files.makeDirectory(directory, { recursive: true })
      const first = request({ id: 1 })
      const legacyRequest = { ...first } as Record<string, unknown>
      delete legacyRequest.atFloor
      yield* Effect.promise(() =>
        Bun.write(
          path.join(directory, "usage.json"),
          JSON.stringify({
            keyHash,
            ...usage,
            billing: { updatedAt: iso(at(1_000)), requests: [legacyRequest], sessions: {} },
          }),
        ),
      )

      const restored = yield* GriphubUsage.restore(files, directory, keyHash)
      expect(restored?.billing?.requests[0]?.atFloor).toBe(true)
      expect(restored?.billing?.polledAt).toBeUndefined()
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("keeps request billing fields and drops account or key fields", () =>
    Effect.sync(() => {
      const leaked = { ...request({ id: 1 }), keyName: "Soret Putra" }
      const snapshot = GriphubUsage.snapshot({
        now: Date.now(),
        keyHash,
        balanceAt,
        usage,
        models,
        billing: {
          updatedAt: new Date().toISOString(),
          requests: [leaked],
          sessions: {},
        },
      })
      const text = JSON.stringify(snapshot)
      expect(text).not.toContain("Soret Putra")
      expect(snapshot.billing?.requests[0]).toEqual(request({ id: 1 }))
    }),
  )
})

describe("griphub billing request rows", () => {
  it.effect("reduces the live portal sample, drops key fields and computes the floor flag", () =>
    Effect.sync(() => {
      const parsed = GriphubUsage.billingRequests([
        {
          id: 10218966,
          model,
          endpoint: "/v1/chat/completions",
          type: "chat",
          status: "success",
          errorMessage: null,
          timestamp: "2026-12-15T06:12:49.804Z",
          inputTokens: 5_712,
          cacheTokens: 384,
          cacheCreationTokens: 0,
          outputTokens: 128,
          reasoningTokens: 90,
          latency: 3402,
          creditsCharged: 0.1,
          floor: { minimum: 0.1, tokenCredits: 0.004088 },
          configuredRoutingMode: null,
          servedTier: null,
          rateMultiplier: null,
          thinkingEffort: null,
          keyName: "Soret Putra",
        },
        { id: "not-a-request" },
      ])

      expect(parsed).toEqual([request({ id: 10218966, timestamp: "2026-12-15T06:12:49.804Z" })])
      expect(parsed[0]!.atFloor).toBe(true)
      expect(JSON.stringify(parsed)).not.toContain("Soret Putra")
      expect(JSON.stringify(parsed)).not.toContain("keyName")
    }),
  )

  it.effect("marks a token-priced request as not at the floor", () =>
    Effect.sync(() => {
      expect(GriphubUsage.atFloor(request({ id: 1, creditsCharged: 0.1, floorMinimum: 0.1 }))).toBe(true)
      expect(GriphubUsage.atFloor(request({ id: 2, creditsCharged: 0.25, floorMinimum: 0.1 }))).toBe(false)
      expect(GriphubUsage.atFloor(request({ id: 3, creditsCharged: 0.1, floorMinimum: null }))).toBe(false)
    }),
  )

  it.effect("keeps the floor flag on the session's last matched request", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })
      const first = request({ id: 4, creditsCharged: 0.1, floorMinimum: 0.1, timestamp: iso(at(2_000)) })
      state = GriphubUsage.ingest(state, [first], at(3_000))
      expect(state.sessions.ses_1!.last?.atFloor).toBe(true)
      expect(state.sessions.ses_1!.last?.model).toBe(model)
    }),
  )
})

describe("griphub billing history", () => {
  it.effect("merges by id, dedupes and keeps the newest twenty requests", () =>
    Effect.sync(() => {
      const timestamp = (minute: number) => `2026-12-15T06:${String(minute).padStart(2, "0")}:00.000Z`
      const existing = Array.from({ length: 15 }, (_, index) =>
        request({ id: index + 1, timestamp: timestamp(index + 1) }),
      )
      const incoming = Array.from({ length: 21 }, (_, index) =>
        request({ id: index + 10, timestamp: timestamp(index + 10) }),
      )

      const merged = GriphubUsage.mergeRequests(existing, incoming)

      expect(merged).toHaveLength(GriphubUsage.REQUEST_LIMIT)
      expect(new Set(merged.map((item) => item.id)).size).toBe(merged.length)
      expect(merged.map((item) => item.id)).toEqual(Array.from({ length: 20 }, (_, index) => 30 - index))
      expect(merged[0]!.timestamp).toBe(timestamp(30))
    }),
  )

  it.effect("keeps only the twenty most recently updated sessions", () =>
    Effect.sync(() => {
      const sessions = Object.fromEntries(
        Array.from({ length: 25 }, (_, index) => [
          `ses_${index}`,
          session(index + 0.5, false, `2026-12-15T06:${String(index).padStart(2, "0")}:00.000Z`),
        ]),
      )
      const pruned = GriphubUsage.pruneSessions(sessions)
      expect(Object.keys(pruned)).toHaveLength(GriphubUsage.SESSION_LIMIT)
      expect(Object.hasOwn(pruned, "ses_24")).toBe(true)
      expect(Object.hasOwn(pruned, "ses_4")).toBe(false)
    }),
  )
})

describe("griphub billing engine", () => {
  it.effect("creates the pending when the step starts and lets a fast request claim it", () =>
    Effect.sync(() => {
      const started = GriphubUsage.startStep(GriphubUsage.initial, step())
      expect(started.pending).toEqual([step()])

      const first = request({ id: 1, creditsCharged: 0.2, timestamp: iso(at(3_000)) })
      const matched = GriphubUsage.ingest(started, [first], at(4_000))
      expect(matched.sessions.ses_1).toEqual({
        credits: 0.2,
        exact: true,
        updatedAt: iso(at(4_000)),
        last: first,
      })
      expect(matched.pending).toEqual([])

      // The ended event must not add a second, estimated charge after the request already claimed the step.
      const ended = GriphubUsage.endStep(matched, {
        stepID: "step-1",
        credits: 0.1,
        tokens: tokens(),
        now: at(5_000),
      })
      expect(ended.sessions.ses_1!.credits).toBe(0.2)
      expect(ended.pending).toEqual([])
      expect(GriphubUsage.dropStep(GriphubUsage.startStep(GriphubUsage.initial, step()), "step-1").pending).toEqual(
        [],
      )
    }),
  )

  it.effect("replaces an ended estimate with the portal invoice and keeps the last floor flag", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })
      expect(state.sessions.ses_1).toMatchObject({ credits: 0.1, exact: false })

      const first = request({ id: 2, creditsCharged: 0.25, floorMinimum: 0.1, timestamp: iso(at(2_000)) })
      state = GriphubUsage.ingest(state, [first], at(3_000))
      expect(state.sessions.ses_1).toMatchObject({ credits: 0.25, exact: true, last: { id: 2, atFloor: false } })
      expect(state.pending).toEqual([])
    }),
  )

  it.effect("requires a two-way time window and the same model", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })

      const tooLate = request({ id: 3, timestamp: iso(at(GriphubUsage.MATCH_WINDOW_MS + 1_000)) })
      const otherModel = request({ id: 4, model: "glm-5.4", timestamp: iso(at(2_000)) })
      for (const incoming of [[tooLate], [otherModel]]) {
        const next = GriphubUsage.ingest(state, incoming, at(2_000))
        expect(next.sessions.ses_1).toEqual(state.sessions.ses_1)
        expect(next.sessions.ses_1!.exact).toBe(false)
        expect(next.pending).toHaveLength(1)
      }
    }),
  )

  it.effect("attributes an id delta instead of ignoring a request already seen", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })

      const queued = request({ id: 5, status: "pending", creditsCharged: 0, timestamp: iso(at(2_000)) })
      state = GriphubUsage.ingest(state, [queued], at(3_000))
      expect(state.sessions.ses_1).toMatchObject({ credits: 0, exact: false, last: { status: "pending" } })

      const final = request({ id: 5, status: "success", creditsCharged: 0.25, timestamp: iso(at(2_000)) })
      state = GriphubUsage.ingest(state, [final], at(4_000))
      expect(state.sessions.ses_1).toMatchObject({ credits: 0.25, exact: true, last: { id: 5, status: "success" } })

      const raised = request({ id: 5, status: "success", creditsCharged: 0.3, timestamp: iso(at(2_000)) })
      state = GriphubUsage.ingest(state, [raised], at(5_000))
      expect(state.sessions.ses_1).toMatchObject({ credits: 0.3, exact: true, last: { creditsCharged: 0.3 } })
    }),
  )

  it.effect("keeps an unattributed request and claims it once the step exists", () =>
    Effect.sync(() => {
      const first = request({ id: 6, timestamp: iso(at(3_000)) })
      const observed = GriphubUsage.ingest(GriphubUsage.initial, [first], at(4_000))
      expect(observed.sessions).toEqual({})
      expect(observed.requests).toHaveLength(1)
      expect(observed.candidates).toHaveLength(1)

      const started = GriphubUsage.startStep(observed, step({ started: at(0) }))
      const ended = GriphubUsage.endStep(started, {
        stepID: "step-1",
        credits: 0.1,
        tokens: tokens(),
        now: at(4_500),
      })
      const matched = GriphubUsage.ingest(ended, [first], at(5_000))
      expect(matched.sessions.ses_1).toMatchObject({ credits: 0.1, exact: true, last: { id: 6 } })
    }),
  )

  it.effect("never attributes a request from another device that has no matching step", () =>
    Effect.sync(() => {
      const other = request({ id: 7, model: "glm-5.4", timestamp: iso(at(3_000)) })
      const result = GriphubUsage.ingest(GriphubUsage.initial, [other], at(4_000))
      expect(result.sessions).toEqual({})
      expect(result.pending).toEqual([])
      expect(result.requests).toHaveLength(1)
    }),
  )

  it.effect("uses token counters as a tiebreaker between steps of the same model", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step({ stepID: "step-a", sessionID: "ses_a" }))
      state = GriphubUsage.startStep(state, step({ stepID: "step-b", sessionID: "ses_b", started: at(1_000) }))
      state = GriphubUsage.endStep(state, {
        stepID: "step-a",
        credits: 0.1,
        tokens: tokens(100, 10, 0, 0),
        now: at(2_000),
      })
      state = GriphubUsage.endStep(state, {
        stepID: "step-b",
        credits: 0.1,
        tokens: tokens(5_000, 200, 20, 300),
        now: at(2_000),
      })

      const first = request({ id: 8, timestamp: iso(at(3_000)), inputTokens: 5_000, outputTokens: 200 })
      state = GriphubUsage.ingest(state, [first], at(4_000))
      expect(state.sessions.ses_b).toMatchObject({ credits: 0.1, exact: true, last: { id: 8 } })
      expect(state.sessions.ses_a).toMatchObject({ credits: 0.1, exact: false })
      expect(state.pending.map((item) => item.stepID)).toEqual(["step-a"])
    }),
  )

  it.effect("refuses to attribute two requests when two pending of the same model are equally plausible", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step({ stepID: "step-a", sessionID: "ses_a" }))
      state = GriphubUsage.startStep(state, step({ stepID: "step-b", sessionID: "ses_b", started: at(1_000) }))
      // The portal reports identical token counts for both steps, so token distance cannot choose between them.
      state = GriphubUsage.endStep(state, {
        stepID: "step-a",
        credits: 0.1,
        tokens: tokens(),
        now: at(2_000),
      })
      state = GriphubUsage.endStep(state, {
        stepID: "step-b",
        credits: 0.1,
        tokens: tokens(),
        now: at(2_000),
      })

      const first = request({ id: 20, timestamp: iso(at(3_000)) })
      const second = request({ id: 21, timestamp: iso(at(3_500)) })
      state = GriphubUsage.ingest(state, [first, second], at(4_000))
      // Neither swap is acceptable: both requests stay candidates and both steps stay pending and inexact.
      expect(state.attributions).toEqual([])
      expect(state.pending.map((item) => item.stepID).sort()).toEqual(["step-a", "step-b"])
      expect(state.candidates.map((item) => item.request.id).sort()).toEqual([20, 21])
      expect(state.sessions.ses_a).toMatchObject({ credits: 0.1, exact: false })
      expect(state.sessions.ses_b).toMatchObject({ credits: 0.1, exact: false })
      expect(state.sessions.ses_a!.last).toBeUndefined()

      // Unknown token counts on both sides are just as ambiguous.
      let unknown = GriphubUsage.startStep(GriphubUsage.initial, step({ stepID: "step-c", sessionID: "ses_c" }))
      unknown = GriphubUsage.startStep(unknown, step({ stepID: "step-d", sessionID: "ses_d", started: at(1_000) }))
      unknown = GriphubUsage.ingest(unknown, [request({ id: 22, timestamp: iso(at(3_000)) })], at(4_000))
      expect(unknown.attributions).toEqual([])
      expect(unknown.pending).toHaveLength(2)
      expect(unknown.candidates).toHaveLength(1)
    }),
  )

  it.effect("attributes a lone pending with a clear token distance", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })
      const first = request({ id: 23, creditsCharged: 0.25, timestamp: iso(at(2_000)) })
      state = GriphubUsage.ingest(state, [first], at(3_000))
      expect(state.sessions.ses_1).toMatchObject({ credits: 0.25, exact: true, last: { id: 23 } })
      expect(state.pending).toEqual([])
      expect(state.candidates).toEqual([])
    }),
  )

  it.effect("expires an ended estimate after its grace and retires unattributed candidates", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })

      const late = GriphubUsage.ingest(state, [], at(1_000 + GriphubUsage.PENDING_GRACE_MS + 1))
      expect(late.pending).toEqual([])
      expect(late.missed.ses_1).toBe(1)
      expect(late.sessions.ses_1!.exact).toBe(false)

      const first = request({ id: 9, timestamp: iso(at(3_000)) })
      const seen = GriphubUsage.ingest(GriphubUsage.initial, [first], at(4_000))
      expect(seen.candidates).toHaveLength(1)
      const retired = GriphubUsage.ingest(seen, [], at(4_000 + GriphubUsage.CANDIDATE_RETENTION_MS + 1))
      expect(retired.candidates).toEqual([])
    }),
  )

  it.effect("only changes changedAt for a meaningful billing change", () =>
    Effect.sync(() => {
      const first = request({ id: 10, timestamp: iso(at(3_000)) })
      const observed = GriphubUsage.ingest(GriphubUsage.initial, [first], at(4_000))
      expect(observed.changedAt).toBe(at(4_000))

      const idle = GriphubUsage.ingest(observed, [first], at(9_000))
      expect(idle.changedAt).toBe(at(4_000))

      const updated = request({ id: 10, status: "success", creditsCharged: 0.3, timestamp: iso(at(3_000)) })
      expect(GriphubUsage.ingest(idle, [updated], at(10_000)).changedAt).toBe(at(10_000))
    }),
  )

  it.effect("writes the snapshot only for a change or after the heartbeat", () =>
    Effect.sync(() => {
      expect(
        GriphubUsage.billingPublishDue({ changedAt: 0, publishedChangedAt: 0, publishedAt: 0, now: at(1_000) }),
      ).toBe(true)
      expect(
        GriphubUsage.billingPublishDue({
          changedAt: at(1_000),
          publishedChangedAt: at(1_000),
          publishedAt: at(1_000),
          now: at(6_000),
        }),
      ).toBe(false)
      expect(
        GriphubUsage.billingPublishDue({
          changedAt: at(2_000),
          publishedChangedAt: at(1_000),
          publishedAt: at(1_000),
          now: at(6_000),
        }),
      ).toBe(true)
      expect(
        GriphubUsage.billingPublishDue({
          changedAt: at(1_000),
          publishedChangedAt: at(1_000),
          publishedAt: at(1_000),
          now: at(1_000 + GriphubUsage.BILLING_HEARTBEAT_MS),
        }),
      ).toBe(true)
    }),
  )

  it.effect("forgets a deleted session, its pending and its attributions", () =>
    Effect.sync(() => {
      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })
      state = GriphubUsage.ingest(state, [request({ id: 11, timestamp: iso(at(2_000)) })], at(3_000))
      expect(state.sessions.ses_1).toMatchObject({ exact: true })

      const forgotten = GriphubUsage.forgetSession(state, "ses_1", at(4_000))
      expect(forgotten.sessions).toEqual({})
      expect(forgotten.pending).toEqual([])
      expect(forgotten.attributions).toEqual([])
      expect(forgotten.missed).toEqual({})
    }),
  )

  it.effect("hydrates restored billing without inventing pending work and keeps old estimates inexact", () =>
    Effect.sync(() => {
      const first = request({ id: 12 })
      const billing = {
        updatedAt: iso(at(1_000)),
        polledAt: iso(at(2_000)),
        requests: [first],
        sessions: {
          ses_1: { ...session(0.1, true, iso(at(1_000))), last: first },
          ses_2: session(0.05, false, iso(at(1_000))),
        },
      }
      const state = GriphubUsage.hydrate(billing)
      expect(state.requests).toEqual([first])
      expect(state.sessions).toEqual(billing.sessions)
      expect(state.changedAt).toBe(Date.parse(billing.updatedAt))
      expect(state.pending).toEqual([])
      expect(state.attributions).toHaveLength(1)
      expect(state.attributions[0]).toMatchObject({ requestID: 12, sessionID: "ses_1" })

      // A restored inexact session has no pending row left to reconcile it, so a poll must not call it exact.
      const polled = GriphubUsage.ingest(state, [], at(3_000))
      expect(polled.sessions.ses_2!.exact).toBe(false)
    }),
  )

  it.effect("restores a pending after a restart so its invoice still lands in the session", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-pending-")).path
      const directory = path.join(root, "griphub")
      const target = path.join(directory, "usage.json")
      const invoice = request({ id: 30, creditsCharged: 0.25, timestamp: iso(at(3_000)) })

      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, { stepID: "step-1", credits: 0.1, tokens: tokens(), now: at(1_000) })
      const snapshot = GriphubUsage.snapshot({
        now: at(5_000),
        keyHash,
        balanceAt,
        usage,
        models,
        billing: {
          updatedAt: iso(state.changedAt),
          requests: state.requests,
          sessions: state.sessions,
          pending: GriphubUsage.billingPending(state.pending, at(5_000)),
        },
      })

      // The snapshot stores the unfinished step with ISO times and the key that owns it, never a token guess.
      expect(snapshot.billing?.pending).toEqual([
        {
          stepID: "step-1",
          sessionID: "ses_1",
          model,
          startedAt: iso(at(0)),
          keyHash,
          computedCredits: 0.1,
          endedAt: iso(at(1_000)),
        },
      ])
      yield* GriphubUsage.write(files, { directory, snapshot })
      expect((yield* Effect.promise(() => Bun.file(target).json())).billing.pending).toHaveLength(1)

      const restored = yield* GriphubUsage.restore(files, directory, keyHash)
      expect(restored?.billing?.pending).toHaveLength(1)

      // A restart hydrates the pending and leaves its session inexact through the pending, not through a permanent miss.
      const hydrated = GriphubUsage.hydrate(restored!.billing!, { keyHash, now: at(10_000) })
      expect(hydrated.pending).toHaveLength(1)
      expect(hydrated.missed).toEqual({})
      expect(hydrated.sessions.ses_1).toMatchObject({ credits: 0.1, exact: false })

      // The invoice that arrives after the restart replaces the restored estimate instead of being ignored.
      const applied = GriphubUsage.ingest(hydrated, [invoice], at(11_000))
      expect(applied.sessions.ses_1).toMatchObject({ credits: 0.25, exact: true, last: { id: 30 } })
      expect(applied.pending).toEqual([])
      expect(applied.missed).toEqual({})

      // A pending from another key or one older than the step TTL is never restored.
      expect(
        GriphubUsage.hydrate(restored!.billing!, { keyHash: "0000000000000000", now: at(10_000) }).pending,
      ).toEqual([])
      const expired = GriphubUsage.hydrate(restored!.billing!, {
        keyHash,
        now: at(GriphubUsage.STEP_MAX_AGE_MS + 1),
      })
      expect(expired.pending).toEqual([])
      expect(expired.missed.ses_1).toBe(1)
      expect(expired.sessions.ses_1!.exact).toBe(false)
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )

  it.effect("keeps only the newest twenty unfinished steps in the snapshot", () =>
    Effect.sync(() => {
      const pending = Array.from({ length: 25 }, (_, index) =>
        step({ stepID: `step-${index}`, sessionID: `ses_${index}`, started: at(index * 1_000) }),
      )
      const view = GriphubUsage.billingPending(pending, at(30_000))
      expect(view).toHaveLength(GriphubUsage.SNAPSHOT_PENDING_LIMIT)
      expect(view[0]!.stepID).toBe("step-24")

      // Stale steps are dropped even when the caller hands the raw view to the snapshot.
      const snapshot = GriphubUsage.snapshot({
        now: at(GriphubUsage.STEP_MAX_AGE_MS + 60_000),
        keyHash,
        balanceAt,
        usage,
        models,
        billing: {
          updatedAt: iso(at(1_000)),
          requests: [],
          sessions: {},
          pending: GriphubUsage.billingPending(pending, at(30_000)),
        },
      })
      expect(snapshot.billing?.pending).toBeUndefined()
    }),
  )

  it.effect("applies an invoice that arrives after the in-process grace when a restart restored its pending", () =>
    Effect.sync(() => {
      const billing: GriphubUsage.Billing = {
        updatedAt: iso(at(1_000)),
        requests: [],
        sessions: { ses_1: session(0.1, false, iso(at(1_000))) },
        pending: [
          {
            stepID: "step-1",
            sessionID: "ses_1",
            model,
            startedAt: iso(at(0)),
            keyHash,
            computedCredits: 0.1,
            endedAt: iso(at(1_000)),
          },
        ],
      }
      // Two minutes after the estimate ended: past the 60s in-process grace, still inside the 10m pending TTL.
      const late = at(GriphubUsage.PENDING_GRACE_MS + 120_000)
      const hydrated = GriphubUsage.hydrate(billing, { keyHash, now: late })
      expect(hydrated.pending).toHaveLength(1)

      // The first poll after the restart sees the invoice; it must be applied before the restored pending expires.
      const invoice = request({ id: 31, creditsCharged: 0.25, timestamp: iso(at(3_000)) })
      const applied = GriphubUsage.ingest(hydrated, [invoice], late + 1_000)
      expect(applied.sessions.ses_1).toMatchObject({ credits: 0.25, exact: true, last: { id: 31 } })
      expect(applied.missed).toEqual({})
    }),
  )

  it.effect("prunes the in-memory sessions, misses, attributions and pending on ingest", () =>
    Effect.sync(() => {
      const now = at(400_000)
      const sessions = Object.fromEntries(
        Array.from({ length: 300 }, (_, index) => [
          `ses_${index}`,
          session(index + 0.5, false, iso(at(index * 1_000))),
        ]),
      )
      const missed = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`ses_${index}`, 1]))
      const old = request({ id: 40, timestamp: iso(at(1_000)) })
      const state: GriphubUsage.BillingState = {
        ...GriphubUsage.initial,
        sessions,
        missed,
        attributions: [{ requestID: 40, stepID: "step-old", sessionID: "ses_0", request: old, at: now - 1_000 }],
        pending: [
          {
            stepID: "step-pending",
            sessionID: "ses_0",
            model,
            started: at(0),
            computedCredits: 0.1,
            endedAt: now - 1_000,
          },
        ],
      }

      const pruned = GriphubUsage.ingest(state, [], now)
      expect(Object.keys(pruned.sessions)).toHaveLength(GriphubUsage.MEMORY_SESSION_LIMIT)
      expect(Object.hasOwn(pruned.sessions, "ses_299")).toBe(true)
      expect(Object.hasOwn(pruned.sessions, "ses_0")).toBe(false)
      expect(Object.keys(pruned.missed).length).toBeLessThanOrEqual(GriphubUsage.MEMORY_SESSION_LIMIT)
      expect(Object.hasOwn(pruned.missed, "ses_0")).toBe(false)
      expect(pruned.attributions).toEqual([])
      expect(pruned.pending).toEqual([])
    }),
  )

  it.effect("classifies final and non-final request statuses", () =>
    Effect.sync(() => {
      expect(GriphubUsage.requestFinal("success")).toBe(true)
      expect(GriphubUsage.requestFinal("error")).toBe(true)
      expect(GriphubUsage.requestFinal("pending")).toBe(false)
      expect(GriphubUsage.requestFinal("running")).toBe(false)
      expect(GriphubUsage.requestFinal("")).toBe(false)
    }),
  )
})

describe("griphub billing snapshot pipeline", () => {
  it.effect("writes requests and exact per-session credits into usage.json", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const root = (yield* tmpdirScoped("griphub-billing-pipeline-")).path
      const directory = path.join(root, "griphub")
      const now = at(30_000)
      const first = request({ id: 10218966, timestamp: iso(at(4_804)), creditsCharged: 0.25 })

      let state = GriphubUsage.startStep(GriphubUsage.initial, step())
      state = GriphubUsage.endStep(state, {
        stepID: "step-1",
        credits: 0.1,
        tokens: tokens(),
        now: at(5_000),
      })
      state = GriphubUsage.ingest(state, [first], now)
      const snapshot = GriphubUsage.snapshot({
        now,
        keyHash,
        balanceAt,
        usage,
        models,
        billing: {
          updatedAt: iso(state.changedAt),
          polledAt: iso(now),
          requests: state.requests,
          sessions: GriphubUsage.pruneSessions(state.sessions),
        },
      })
      yield* GriphubUsage.write(files, { directory, snapshot })

      const stored = yield* Effect.promise(() => Bun.file(path.join(directory, "usage.json")).json())
      expect(stored.billing.requests).toHaveLength(1)
      expect(stored.billing.requests[0]).toMatchObject({
        id: 10218966,
        model,
        creditsCharged: 0.25,
        atFloor: false,
      })
      expect(stored.billing.sessions.ses_1).toMatchObject({
        credits: 0.25,
        exact: true,
        last: { id: 10218966, creditsCharged: 0.25, atFloor: false },
      })
      expect(stored.billing.polledAt).toBe(iso(now))
      expect(stored.balance).toBe(47.95)
      expect(JSON.stringify(stored.billing)).not.toContain("keyName")
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  )
})
