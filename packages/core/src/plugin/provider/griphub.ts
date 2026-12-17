import { define } from "@opencode/plugin/effect/plugin"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Clock, Duration, Effect, Option, Result, Schema, Semaphore, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { App } from "../../app.js"
import { Integration } from "../../integration.js"
import { IntegrationConnection } from "../../integration/connection.js"
import { Model } from "../../model.js"
import { Provider } from "../../provider.js"
import { SharedCache } from "../../shared-cache.js"
import { Variant } from "../../variant.js"
import type { PluginInternal } from "../internal.js"
import { GriphubBudget } from "./griphub-budget.js"
import { GriphubChain } from "./griphub-chain.js"
import {
  catalogIncomplete,
  catalogRetryPlan,
  chooseCatalog,
  modelHealthy,
  price,
} from "./griphub-model.js"
import { GriphubUsage } from "./griphub-usage.js"
import { ProviderRefresh } from "./refresh.js"

const providerID = Provider.ID.make("griphub")
const integrationID = Integration.ID.make("griphub")
const modelPackage = "@opencode/ai/providers/openai-compatible"
const cloud = "https://griphubrouter.web.id"
const keyEnv = "GRIPHUB_API_KEY"
// Billing is live: the request history arrives every five seconds, the balance every thirty. The file is only rewritten
// for a real change (or a slow heartbeat), never on every idle poll.
const billingInterval = Duration.seconds(5)
const balanceInterval = "30 seconds"

const Count = Schema.optional(Schema.NullOr(Schema.Number))
const Bool = Schema.optional(Schema.NullOr(Schema.Boolean))
const Listed = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  capabilities: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        tools: Bool,
        vision: Bool,
        reasoning: Bool,
        imageOutput: Bool,
        contextWindow: Count,
        maxOutput: Count,
      }),
    ),
  ),
  context_length: Count,
  max_completion_tokens: Count,
  pricing: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        unit: Schema.optional(Schema.NullOr(Schema.String)),
        credits: Count,
      }),
    ),
  ),
})
const decodeListed = Schema.decodeUnknownOption(Listed)
const List = Schema.Struct({ data: Schema.Array(Schema.Unknown) })
const Status = Schema.Struct({ models: Schema.Array(Schema.Unknown) })
const StatusItem = Schema.Struct({
  model: Schema.NonEmptyString,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  state: Schema.optional(Schema.NullOr(Schema.String)),
  successRate: Count,
  recentSuccessRate: Count,
})
const decodeStatus = Schema.decodeUnknownOption(StatusItem)
const Usage = Schema.Struct({
  quota: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        remaining: Count,
      }),
    ),
  ),
  pricing: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        rates: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
      }),
    ),
  ),
  loyalty: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        discountRate: Count,
      }),
    ),
  ),
  account: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        creditExpiresAt: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
})
const Rate = Schema.Struct({
  target: Schema.NonEmptyString,
  creditsPerMillion: Count,
  floorCredits: Count,
  stockStatus: Schema.optional(Schema.NullOr(Schema.String)),
})
const decodeRate = Schema.decodeUnknownOption(Rate)
const BillingList = Schema.Struct({ items: Schema.Array(Schema.Unknown) })

type Discovered = {
  readonly id: string
  readonly name: string
  readonly context: number | undefined
  readonly output: number | undefined
  readonly tools: boolean
  readonly vision: boolean
  readonly reasoning: boolean
  readonly image: boolean
  readonly healthy: boolean
  readonly cost: Model.Info["cost"][number] | undefined
  readonly creditsPerMillion: number | undefined
  readonly floorCredits: number | undefined
}

type Catalog = {
  readonly key: string
  readonly baseURL: string
  // The endpoint the current models came from. A status fallback stays provisional until a list load replaces it.
  readonly catalog: "list" | "status"
  readonly models: readonly Discovered[]
}

export const GriphubPlugin = define({
  id: "griphub.provider.router",
  effect: Effect.fn(function* (ctx) {
    const cache = yield* SharedCache.Service
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)

    // A key can also be saved through /connect; the env method keeps a plain environment setup working.
    yield* ctx.integration.transform((editor) => {
      editor.update(integrationID, (integration) => {
        integration.name = "GripHub"
      })
      editor.method.update({
        integrationID,
        method: { type: "key", label: "GripHub API key" },
      })
      editor.method.update({ integrationID, method: { type: "env", names: [keyEnv] } })
    })

    const discovered = { value: undefined as Catalog | undefined }
    const active = Effect.fnUntraced(function* () {
      const connection = yield* ctx.integration.connection.active(integrationID)
      const credential = connection
        ? yield* ctx.integration.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
        : undefined
      return { connection, apiKey: credential?.type === "key" ? credential.key : process.env[keyEnv] }
    })
    // The cold seed, the background enrichment, and the interval refresh must agree on this key so a loaded catalog
    // is recognized as the same source instead of being discarded as a previous account.
    const catalogKey = (
      connection: Parameters<typeof IntegrationConnection.key>[0],
      apiKey: string,
    ) =>
      `griphub:${IntegrationConnection.key(connection) ?? "settings"}:${SharedCache.fingerprint(apiKey)}:${cloud}`

    const scope = yield* Effect.scope
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    // Writes and removals share this permit so a key switch cannot be undone by an older in-flight write.
    const snapshots = Semaphore.makeUnsafe(1)
    const removeSnapshot = () =>
      GriphubUsage.remove(fs, global.data).pipe(snapshots.withPermit)
    // One portal read at a time. The slower background refresh waits here, while the request gate only takes the
    // permit when it is free; a gate that loses keeps its cached reading instead of waiting for the refresh.
    const fetches = GriphubUsage.fetchGate()

    // Credit balance goes stale quickly, so it is cached briefly instead of fetched on every step. `live` records
    // whether the value came from the portal in this process: a restored or failed read must never gate a request.
    const usage = {
      value: undefined as GriphubUsage.Usage | undefined,
      live: false,
      liveAt: 0,
      // When the portal last read this balance live (ms); 0 means a restored or otherwise unknown reading.
      balanceAt: 0,
      keyHash: undefined as string | undefined,
      at: 0,
      // The last portal outcome, kept with the account so a switch never shows the previous key's error.
      status: undefined as GriphubUsage.Status | undefined,
    }
    // Billing lives in a pure state object until a publish copies it into the snapshot. Pollers bind to the key they
    // adopted, so a switch drops the previous account's history before reading the next one.
    let billing = GriphubUsage.initial
    let billingKey: string | undefined
    let billingStatus: GriphubUsage.Status | undefined
    let billingPolledAt = 0
    let billingPublishedAt = 0
    let billingPublishedChangedAt = 0
    const resetBilling = () => {
      billing = GriphubUsage.initial
      billingStatus = undefined
      billingPolledAt = 0
      billingPublishedAt = 0
      billingPublishedChangedAt = 0
    }
    // A scheduled retry belongs to the key that scheduled it. A switch or logout clears the map, so the next account
    // starts with its own two attempts instead of inheriting the previous account's budget.
    const retries = new Map<string, { attempts: number; pending: boolean }>()
    // Each request promises its model floor for its session before the balance is read. A parallel request only sees
    // the floors of the other sessions, so ten subagents cannot all pass the same live balance. Only the floor is
    // reserved: a long output can still cost more than the gate saw, so this narrows the parallel overspend window
    // rather than closing it. The reservation starts in `http.request`, before the step exists; `session.step.started`
    // only attaches the step ID so its end event can release exactly that promise.
    const reservations = GriphubUsage.reservationBook()
    const resetUsage = () => {
      usage.value = undefined
      usage.live = false
      usage.liveAt = 0
      usage.balanceAt = 0
      usage.keyHash = undefined
      usage.at = 0
      usage.status = undefined
      retries.clear()
      reservations.clear()
      resetBilling()
      billingKey = undefined
    }
    // Return whether the category changed: a repeated auth failure updates `at` without forcing a snapshot write.
    const setStatus = (status: GriphubUsage.Status) => {
      const changed = usage.status?.state !== status.state
      usage.status = status
      return changed
    }
    // The request history has its own status; a billing failure must never turn a healthy balance into an auth error.
    const setBillingStatus = (status: GriphubUsage.Status) => {
      const changed = billingStatus?.state !== status.state
      billingStatus = status
      return changed
    }
    const billingView = (now: number): GriphubUsage.Billing => ({
      // A state nobody touched yet is as fresh as this write; after that it carries the last real change.
      updatedAt: new Date(billing.changedAt > 0 ? billing.changedAt : now).toISOString(),
      ...(billingPolledAt > 0 ? { polledAt: new Date(billingPolledAt).toISOString() } : {}),
      requests: billing.requests,
      sessions: GriphubUsage.pruneSessions(billing.sessions),
      // Unfinished steps let the next run reconcile an invoice that arrives after a restart.
      ...(billing.pending.length > 0 ? { pending: GriphubUsage.billingPending(billing.pending, now) } : {}),
    })
    // The local snapshot is a best-effort mirror for clients that cannot reach the plugin protocol: a write failure
    // never fails a refresh, and unknown account fields stay null. It is bound to the current key by its fingerprint.
    const publish = Effect.fnUntraced(function* () {
      yield* snapshots.withPermit(
        Effect.gen(function* () {
          const catalog = discovered.value
          const keyHash = usage.keyHash
          if (!catalog || catalog.models.length === 0 || !keyHash) return
          // Capture the account state before the clock yield so a key switch cannot pair it with another hash.
          const value = usage.value ?? { balance: null, discountRate: null, creditExpiresAt: null }
          const balanceAt = usage.balanceAt
          const status = usage.status
          const billingStatusAt = billingStatus
          const reserved = reservations.total()
          const models = catalog.models
          const now = yield* Clock.currentTimeMillis
          // A switch may have deleted the file while this fiber waited; never resurrect the previous account's snapshot.
          if (usage.keyHash !== keyHash) return
          billingPublishedAt = now
          billingPublishedChangedAt = billing.changedAt
          yield* GriphubUsage.write(fs, {
            directory: global.data,
            snapshot: GriphubUsage.snapshot({
              now,
              keyHash,
              balanceAt,
              usage: value,
              models,
              billing: billingView(now),
              ...(status ? { status } : {}),
              ...(billingStatusAt ? { billingStatus: billingStatusAt } : {}),
              ...(reserved > 0 ? { reserved } : {}),
            }),
          }).pipe(Effect.ignore)
        }),
      )
    })
    // Activation must not wait on the write; the fiber stays inside the plugin scope, so shutdown cannot leak it.
    // Every publish stamps the clock so per-step decrements can throttle themselves against the last write.
    let publishedAt = 0
    const publishSoon = () =>
      Effect.gen(function* () {
        publishedAt = yield* Clock.currentTimeMillis
        yield* publish().pipe(Effect.forkIn(scope, { startImmediately: true }), Effect.asVoid)
      })
    // Reserving or releasing a floor moves `reserved`/`available`; publish it on its own short throttle so the file
    // does not keep a stale promise until the next balance interval, without resetting the per-step billing throttle.
    let reservationPublishedAt = 0
    const publishReservation = Effect.fnUntraced(function* (now: number) {
      if (!GriphubUsage.publishDue(reservationPublishedAt, now)) return
      reservationPublishedAt = now
      yield* publish().pipe(Effect.forkIn(scope, { startImmediately: true }), Effect.asVoid)
    })
    const readUsage = Effect.fnUntraced(function* () {
      const now = yield* Clock.currentTimeMillis
      const { apiKey } = yield* active()
      if (!apiKey)
        return GriphubUsage.failed(usage.value, { live: false, liveAt: 0 }, now) satisfies GriphubUsage.Reading
      const keyHash = SharedCache.fingerprint(apiKey)
      // A cached balance is only usable for the account that produced it; a switch must not ride out the interval.
      if (GriphubUsage.cacheValid({ at: usage.at, now, keyHash: usage.keyHash, currentKeyHash: keyHash })) {
        // Serving the cache still respects the five-minute limit on a previously live balance.
        usage.live = GriphubUsage.stillLive({ live: usage.live, liveAt: usage.liveAt }, now)
        return { balance: usage.value?.balance, live: usage.live } satisfies GriphubUsage.Reading
      }
      const read = yield* fetches.now(
        Effect.gen(function* () {
          // A refresh may have landed while this request waited; serve its fresh cache instead of a second GET.
          const started = yield* Clock.currentTimeMillis
          if (GriphubUsage.cacheValid({ at: usage.at, now: started, keyHash: usage.keyHash, currentKeyHash: keyHash })) {
            usage.live = GriphubUsage.stillLive({ live: usage.live, liveAt: usage.liveAt }, started)
            return { balance: usage.value?.balance, live: usage.live } satisfies GriphubUsage.Reading
          }
          // A balance from another account is never a live reading, even before the refresh notices the switch.
          if (!GriphubUsage.sameAccount(usage.keyHash, keyHash)) {
            resetUsage()
            yield* removeSnapshot()
          }
          // Back off to the next interval even when the portal is down.
          const bound = usage.keyHash
          usage.at = started
          const read = yield* Effect.result(
            get(http, `${cloud}/api/user-usage`, apiKey, ctx.app).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(Usage)),
              Effect.map(usageFrom),
              Effect.timeout("4 seconds"),
            ),
          )
          const body = Result.isSuccess(read) ? read.success : undefined
          // A switch during the read makes this response belong to another account; never apply it or its status.
          const readAt = yield* Clock.currentTimeMillis
          if (usage.keyHash !== bound) {
            // Keep a recently live balance gating for up to five minutes; a restored or expired one fails open.
            const reading = GriphubUsage.failed(usage.value, { live: usage.live, liveAt: usage.liveAt }, readAt)
            usage.live = reading.live
            return reading
          }
          if (!body) {
            if (Result.isFailure(read)) {
              const changed = setStatus(GriphubUsage.statusFromError(read.failure, readAt, usage.status))
              if (changed) yield* publishSoon()
            }
            // Keep a recently live balance gating for up to five minutes; a restored or expired one fails open.
            const reading = GriphubUsage.failed(usage.value, { live: usage.live, liveAt: usage.liveAt }, readAt)
            usage.live = reading.live
            return reading
          }
          usage.value = body
          usage.live = true
          usage.liveAt = readAt
          usage.balanceAt = readAt
          usage.keyHash = keyHash
          setStatus(GriphubUsage.statusOk(readAt))
          yield* publishSoon()
          return { balance: body.balance, live: true } satisfies GriphubUsage.Reading
        }),
      )
      // A refresh holds the permit: keep the cached reading and let its five-minute staleness / fail-open rule decide.
      if (Option.isNone(read))
        return GriphubUsage.failed(usage.value, { live: usage.live, liveAt: usage.liveAt }, now)
      return read.value
    })
    // Fills the local snapshot in the background. The quota gate keeps its own short read, so this slower call never
    // delays a request and can wait longer for the portal.
    const refreshSnapshot = Effect.fnUntraced(function* () {
      yield* fetches.wait(
        Effect.gen(function* () {
          const { apiKey } = yield* active()
          if (!apiKey) return
          const keyHash = SharedCache.fingerprint(apiKey)
          if (usage.keyHash !== undefined && usage.keyHash !== keyHash) {
            resetUsage()
            yield* removeSnapshot()
          }
          const bound = usage.keyHash
          const read = yield* Effect.result(
            get(http, `${cloud}/api/user-usage`, apiKey, ctx.app).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(Usage)),
              Effect.timeout("10 seconds"),
            ),
          )
          const body = Result.isSuccess(read) ? read.success : undefined
          const readAt = yield* Clock.currentTimeMillis
          if (usage.keyHash !== bound) {
            // A failed background refresh keeps a recent live balance gating; after five minutes it fails open.
            usage.live = GriphubUsage.stillLive({ live: usage.live, liveAt: usage.liveAt }, readAt)
            return
          }
          if (!body) {
            if (Result.isFailure(read)) {
              const changed = setStatus(GriphubUsage.statusFromError(read.failure, readAt, usage.status))
              if (changed) yield* publishSoon()
            }
            // A failed background refresh keeps a recent live balance gating; after five minutes it fails open.
            usage.live = GriphubUsage.stillLive({ live: usage.live, liveAt: usage.liveAt }, readAt)
            return
          }
          usage.value = usageFrom(body)
          usage.live = true
          usage.liveAt = readAt
          usage.balanceAt = readAt
          usage.keyHash = keyHash
          usage.at = readAt
          setStatus(GriphubUsage.statusOk(readAt))
          yield* publishSoon()
        }),
      )
    })

    // The request history has its own endpoint and timer. The loop awaits each GET before sleeping, so a slow portal
    // cannot stack polls; the balance refresh stays on the existing `refreshSnapshot` path behind the fetch gate.
    const readBilling = Effect.fnUntraced(function* (apiKey: string) {
      const read = yield* Effect.result(
        get(http, `${cloud}/api/user-usage/requests?limit=50`, apiKey, ctx.app).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(BillingList)),
          Effect.timeout("4 seconds"),
        ),
      )
      if (Result.isFailure(read)) return { error: read.failure }
      return { requests: GriphubUsage.billingRequests(read.success.items) }
    })
    // Replaces local estimates with the portal's invoice and applies delta updates for a changed request id.
    const applyBilling = (incoming: readonly GriphubUsage.BillingRequest[], now: number) => {
      billing = GriphubUsage.ingest(billing, incoming, now)
      billingPolledAt = now
    }
    // The account the pollers are reading. Leaving one clears its history; the first bind only adopts the key, so a
    // restored snapshot or a pending created during activation is not wiped by the first poll.
    const syncBillingKey = (keyHash: string | undefined) => {
      if (billingKey === keyHash) return
      const previous = billingKey
      billingKey = keyHash
      if (previous !== undefined || keyHash === undefined) resetBilling()
    }
    const pollBilling = Effect.fnUntraced(function* () {
      while (true) {
        const { apiKey } = yield* active()
        const keyHash = apiKey ? SharedCache.fingerprint(apiKey) : undefined
        syncBillingKey(keyHash)
        if (apiKey && keyHash) {
          const read = yield* readBilling(apiKey)
          const now = yield* Clock.currentTimeMillis
          // A switch while the GET was in flight belongs to another account; never apply its answer. Comparing against
          // both the read's key and the poller's binding closes the window where a balance tick adopts a new key first.
          const current = yield* active()
          const stillCurrent =
            current.apiKey !== undefined &&
            SharedCache.fingerprint(current.apiKey) === keyHash &&
            billingKey === keyHash &&
            usage.keyHash === keyHash
          if (stillCurrent) {
            const changed = "error" in read
              ? setBillingStatus(GriphubUsage.statusFromError(read.error, now, billingStatus))
              : setBillingStatus(GriphubUsage.statusOk(now))
            if (changed) yield* publishSoon()
          }
          const requests = "requests" in read ? read.requests : undefined
          if (requests && stillCurrent) {
            applyBilling(requests, now)
            if (
              GriphubUsage.billingPublishDue({
                changedAt: billing.changedAt,
                publishedChangedAt: billingPublishedChangedAt,
                publishedAt: billingPublishedAt,
                now,
              })
            )
              yield* publish()
          }
        }
        yield* Effect.sleep(
          Duration.millis(GriphubUsage.pollDelay(Duration.toMillis(billingInterval), billingStatus)),
        )
      }
    })
    const pollBalance = Effect.fnUntraced(function* () {
      while (true) {
        // The activation path already refreshed the balance; waiting first avoids a duplicate cold-read.
        yield* Effect.sleep(balanceInterval)
        const now = yield* Clock.currentTimeMillis
        const { apiKey } = yield* active()
        const keyHash = apiKey ? SharedCache.fingerprint(apiKey) : undefined
        syncBillingKey(keyHash)
        if (!apiKey || !keyHash) continue
        // A recent live read is already fresh; otherwise take the same serialized path as every other snapshot fill.
        if (GriphubUsage.cacheValid({ at: usage.at, now, keyHash: usage.keyHash, currentKeyHash: keyHash })) continue
        yield* refreshSnapshot().pipe(Effect.ignore)
      }
    })

    // The catalog is refreshed here rather than through the interval: a key saved by /connect can be visible before the
    // portal has priced it, and waiting ten minutes would leave a fallback catalog (wrong context) and a null balance
    // on screen. The holder is assigned once ProviderRefresh has started, so a retry always has a catalog load to run.
    let retryCatalog: Effect.Effect<void> = Effect.void
    const scheduleCatalogRetry = Effect.fnUntraced(function* (): Effect.fn.Return<void> {
      const { apiKey } = yield* active()
      const keyHash = apiKey ? SharedCache.fingerprint(apiKey) : undefined
      const plan = catalogRetryPlan({
        needsRetry: catalogIncomplete(
          discovered.value?.catalog,
          discovered.value?.models,
          usage.value ? { balance: usage.value.balance, balanceAt: usage.balanceAt } : undefined,
          apiKey !== undefined,
        ),
        state: keyHash ? retries.get(keyHash) : undefined,
      })
      if (plan.type === "skip" || !keyHash) return
      const token = { attempts: plan.attempts, pending: true }
      retries.set(keyHash, token)
      yield* Effect.sleep(plan.delay).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            // A switch, logout or a successful load replaces/removes the token while this fiber sleeps; only the
            // scheduling that still owns the map entry may run.
            if (retries.get(keyHash) !== token) return
            token.pending = false
            // Re-resolve at retry time: the credential may have changed, and only the key that scheduled this may run.
            const current = yield* active()
            if (!current.apiKey || SharedCache.fingerprint(current.apiKey) !== keyHash) return
            yield* retryCatalog
            yield* scheduleCatalogRetry()
          }),
        ),
        Effect.forkIn(scope, { startImmediately: true }),
        Effect.asVoid,
      )
    })

    yield* ctx.session.hook(
      "http.request",
      (event) =>
        Effect.gen(function* () {
          // Promise this session's floor before reading the balance. The gate used to wait for `session.step.started`,
          // which runs after the first token, so a burst of parallel requests all passed against the same balance.
          const required = floorFor(discovered.value?.models ?? [], event.model.id)
          const started = yield* Clock.currentTimeMillis
          const added = reservations.ensure(event.sessionID, required, started)
          // A new promise changes `reserved`; mirror it now (throttled) instead of waiting for the balance interval.
          if (added) yield* publishReservation(started)
          // Gate on what this request actually costs to start: the floor of the requested model. Another session's
          // in-flight request has already promised its own floor, so only this session's reservation is excluded.
          const reserved = reservations.total(event.sessionID)
          const reading = yield* readUsage()
          if (!GriphubUsage.blocks(reading, required, reserved)) return
          // Release only the promise this gate just made; a step that attached in the meantime owns it.
          if (added) {
            reservations.release(event.sessionID)
            yield* publishReservation(yield* Clock.currentTimeMillis)
          }
          // A 402 is what opencode maps to a quota error, so a step fails as an exhausted balance rather than auth.
          event.response = new Response(
            JSON.stringify({ error: { message: "Saldo kredit GripHub tidak mencukupi untuk melanjutkan." } }),
            { status: 402, headers: { "content-type": "application/json" } },
          )
        }),
      { providerID },
    )

    // A model the catalog reports as down is replaced with the first healthy fallback, keeping the request on GripHub.
    // Unknown health fails open: an incomplete catalog always leaves the selection alone.
    yield* ctx.session.hook(
      "experimental.model.resolve",
      (evt) =>
        Effect.sync(() => {
          const state = discovered.value
          if (!state) return
          const next = GriphubChain.resolve(evt.model.id, evt.kind, state.models)
          if (next === evt.model.id) return
          // Drop the variant: the fallback model may not support the source model's effort or speed.
          evt.model = Model.Ref.make({ providerID: evt.model.providerID, id: Model.ID.make(next) })
        }),
      { providerID },
    )

    // Each step's invoice. OpenCode reports reasoning and the cache counters separately from input/output, while the
    // portal bills all of them. The billing pending keeps the dispatch time for matching.
    const steps = new Map<string, { readonly sessionID: string; readonly model: Model.Ref }>()
    yield* ctx.event
      .subscribe({
        types: ["session.step.started", "session.step.ended", "session.step.failed", "session.deleted"],
      })
      .pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event.type === "session.deleted") {
              for (const [id, step] of steps) {
                if (step.sessionID === event.data.sessionID) steps.delete(id)
              }
              reservations.forget(event.data.sessionID)
              billing = GriphubUsage.forgetSession(
                billing,
                event.data.sessionID,
                yield* Clock.currentTimeMillis,
              )
              return
            }
            if (event.type === "session.step.started") {
              if (event.data.model.providerID === providerID) {
                steps.set(event.data.assistantMessageID, {
                  sessionID: event.data.sessionID,
                  model: event.data.model,
                })
                // Attach the step that the gated request became. The promise was made by `http.request` before the
                // balance read; a step never creates a new reservation, so a missing gate stays fail-open.
                reservations.attachStep(event.data.sessionID, event.data.assistantMessageID)
                // The pending exists before the step ends, so a fast request row can claim it immediately.
                billing = GriphubUsage.startStep(billing, {
                  stepID: event.data.assistantMessageID,
                  sessionID: event.data.sessionID,
                  model: event.data.model.id,
                  started: event.data.started,
                  credentialID: event.data.credentialID,
                  keyHash: usage.keyHash,
                })
              }
              return
            }
            const step = steps.get(event.data.assistantMessageID)
            steps.delete(event.data.assistantMessageID)
            if (step && reservations.end(step.sessionID, event.data.assistantMessageID))
              yield* publishReservation(yield* Clock.currentTimeMillis)
            if (!step || step.model.providerID !== providerID) return
            // A failed step is still billed when the provider reported the tokens it consumed.
            const tokens = event.data.tokens
            if (!tokens) {
              billing = GriphubUsage.dropStep(billing, event.data.assistantMessageID)
              return
            }
            const rate = discovered.value?.models.find((item) => item.id === step.model.id)
            const credits = GriphubBudget.cost(
              tokens,
              {
                creditsPerMillion: rate?.creditsPerMillion,
                floorCredits: rate?.floorCredits,
              },
              usage.value?.discountRate,
            )
            // The session total is optimistic until the portal request history reconciles it.
            const now = yield* Clock.currentTimeMillis
            billing = GriphubUsage.endStep(billing, {
              stepID: event.data.assistantMessageID,
              credits,
              tokens: {
                input: tokens.input,
                output: tokens.output,
                reasoning: tokens.reasoning,
                cache: tokens.cache.read + tokens.cache.write,
              },
              now,
            })
            // Keep the short-lived balance honest between portal reads; `credits` is already the discounted invoice.
            if (usage.value?.balance != null)
              usage.value = { ...usage.value, balance: Math.max(0, usage.value.balance - credits) }
            // Writing per step would race the background refresh and rewrite the file constantly. Throttle the
            // mirrored balance and billing; publish itself ignores write failures, so a failed mirror never fails the step.
            if (!GriphubUsage.publishDue(publishedAt, now)) return
            yield* publishSoon()
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

    // The catalog has to be ready while the plugin activates: a cold client reads it immediately after. Fetch it here
    // with a tight budget rather than through SharedCache, whose retries can outlast that read.
    const initial = yield* Effect.gen(function* () {
      const { connection, apiKey } = yield* active()
      if (!apiKey) {
        // Logout must not leave the previous account's balance on disk.
        resetUsage()
        yield* removeSnapshot()
        return undefined
      }
      const keyHash = SharedCache.fingerprint(apiKey)
      if (usage.keyHash !== undefined && usage.keyHash !== keyHash) resetUsage()
      // A previous run's snapshot seeds the displayed balance, but never as a live reading the gate may enforce.
      const restored = yield* GriphubUsage.restore(fs, global.data, keyHash)
      if (restored) {
        const balanceAt = restored.balanceAt === null ? 0 : Date.parse(restored.balanceAt)
        usage.value = restored
        // Display only: the gate stays closed for a restored balance, but keep the time it was actually read.
        usage.balanceAt = Number.isFinite(balanceAt) ? balanceAt : 0
        usage.live = false
        usage.liveAt = 0
        // Restore the previous run's history instead of losing every session total on restart.
        if (restored.billing) {
          billing = GriphubUsage.hydrate(restored.billing, { keyHash, now: yield* Clock.currentTimeMillis })
          billingKey = keyHash
          billingPolledAt = restored.billing.polledAt ? Date.parse(restored.billing.polledAt) : 0
          billingPublishedAt = Date.parse(restored.billing.updatedAt) || 0
          billingPublishedChangedAt = billing.changedAt
        }
      }
      usage.keyHash = keyHash
      // Only /v1/models and model-status block activation. /api/user-usage is the slowest endpoint (seconds), so it is
      // left to the periodic ProviderRefresh background; until then prices fall back to the credits in /v1/models and
      // unknown stock fails open as healthy.
      const fetched = yield* fetchModels(http, cloud, apiKey, ctx.app, undefined).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      if (!fetched) return undefined
      const value = {
        key: catalogKey(connection, apiKey),
        baseURL: `${cloud}/v1`,
        catalog: fetched.catalog,
        models: fetched.models,
      }
      discovered.value = value
      // Mirror the cold catalog without waiting for the write.
      yield* publishSoon()
      return value
    })
    discovered.value = initial
    yield* refreshSnapshot().pipe(Effect.forkScoped({ startImmediately: true }))
    // Live billing for as long as the plugin is active; both fibers stop with the plugin scope.
    yield* pollBilling().pipe(Effect.forkScoped({ startImmediately: true }))
    yield* pollBalance().pipe(Effect.forkScoped({ startImmediately: true }))

    // ProviderRefresh's own warm-up returns the seed above; its interval refresh then reads fresh prices and stock.
    const skipWarmup = { pending: true }
    const load = Effect.fn("GriphubPlugin.load")(function* (
      current: Catalog | undefined,
      options: ProviderRefresh.Options,
    ) {
      const connection = yield* ctx.integration.connection.active(integrationID)
      if (skipWarmup.pending) {
        skipWarmup.pending = false
        return { connection, value: current, poll: true }
      }
      const { apiKey } = yield* active()
      if (!apiKey) {
        discovered.value = undefined
        resetUsage()
        yield* removeSnapshot()
        return { connection, value: undefined, poll: false }
      }
      const keyHash = SharedCache.fingerprint(apiKey)
      if (usage.keyHash !== undefined && usage.keyHash !== keyHash) {
        resetUsage()
        yield* removeSnapshot()
      }
      // Bind the snapshot to this key even before its usage arrives, so a failed balance read never blocks a write.
      usage.keyHash = keyHash
      const key = catalogKey(connection, apiKey)
      const previous = current?.key === key ? current : undefined
      const loaded = yield* cache
        .get({ key, ...options, load: fetchModels(http, cloud, apiKey, ctx.app, "4 seconds") })
        .pipe(Effect.orElseSucceed(() => undefined))
      // A status fallback keeps the previous priced catalog instead of replacing its context, floor and rates. A partial
      // list is merged per model, so a missing rate never downgrades a model that already had one.
      const models = loaded ? chooseCatalog(previous?.models, loaded.models, loaded.catalog) : previous?.models
      const catalog = loaded?.catalog ?? previous?.catalog
      if (!models || !catalog) return { connection, value: previous, poll: true }
      // A usage value served from the shared cache can be minutes old: it may display and gate only while its portal
      // read is within the five-minute staleness window, and never replaces a newer live reading.
      if (loaded?.usage && loaded.usageAt !== undefined && loaded.usageAt >= usage.liveAt) {
        usage.value = loaded.usage
        usage.keyHash = keyHash
        usage.at = loaded.usageAt
        // The shared cache records when its portal read happened; never move that time backwards.
        usage.balanceAt = Math.max(usage.balanceAt, loaded.usageAt)
        usage.live = GriphubUsage.stillLive({ live: true, liveAt: loaded.usageAt }, yield* Clock.currentTimeMillis)
        if (usage.live) usage.liveAt = loaded.usageAt
      }
      // A successful load with a priced list and a live balance clears the retry budget instead of leaving the key
      // marked as transiently incomplete until the next account switch. A status fallback stays provisional.
      if (
        usage.live &&
        !catalogIncomplete(
          catalog,
          models,
          usage.value ? { balance: usage.value.balance, balanceAt: usage.balanceAt } : undefined,
        )
      )
        retries.delete(keyHash)
      const value = { key, baseURL: `${cloud}/v1`, catalog, models }
      discovered.value = value
      yield* publishSoon()
      // A load can land the cold fallback too (for example right after /connect), so the same bounded retry applies.
      yield* scheduleCatalogRetry()
      return { connection, value, poll: true }
    })

    yield* ProviderRefresh.start({
      integrationID,
      initial: discovered.value,
      active: ctx.integration.connection.active(integrationID),
      reload: ctx.provider.reload(),
      load,
    })

    // Force the catalog past SharedCache: the retry exists because the first answer was incomplete, so serving that
    // answer from its ten-minute cache would defeat it. Then reload the provider config the fallback was derived into.
    retryCatalog = Effect.gen(function* () {
      yield* load(discovered.value, { force: true }).pipe(Effect.ignore)
      yield* ctx.provider.reload().pipe(Effect.ignore)
      yield* refreshSnapshot().pipe(Effect.ignore)
    })
    // The activation seed bypasses ProviderRefresh's warm-up, so check it here as well as after every load.
    yield* scheduleCatalogRetry()

    yield* ctx.provider.transform((editor) => {
      const state = discovered.value
      if (!state || state.models.length === 0) return
      editor.update(providerID, (provider) => {
        provider.name = "GripHub"
        provider.integrationID = integrationID
        provider.package = modelPackage
        // Discovery succeeded, so the provider works without a stored key too, as with a key in its environment.
        provider.activation = "enabled"
        provider.settings = { ...provider.settings, baseURL: state.baseURL, provider: providerID }
      })
      for (const item of state.models) {
        editor.models.update(providerID, item.id, (model) => {
          model.modelID = Model.ID.make(item.id)
          model.name = item.name
          model.status = "active"
          // Always keep catalog models enabled: availability filtering would hide an unhealthy model before the
          // resolve hook can reroute it, so health is carried separately and only the chain reads it.
          model.enabled = true
          if (item.image) model.type = "image"
          model.capabilities = {
            tools: item.tools,
            input: ["text", ...(item.vision ? ["image"] : [])],
            output: [item.image ? "image" : "text"],
          }
          if (item.context) model.limit.context = item.context
          if (item.output) model.limit.output = item.output
          if (item.cost) model.cost = [item.cost]
          if (item.reasoning)
            model.variants = [
              ...Variant.resolve(
                { ...model, package: modelPackage },
                Variant.supports({ supported: true, effort: ["low", "auto", "high"] }),
              ),
            ]
        })
      }
    })
  }),
} satisfies PluginInternal.InternalPlugin)

function get(http: HttpClient.HttpClient, url: string, apiKey: string, app: App.Info) {
  return http.execute(
    HttpClientRequest.get(url).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bearerToken(apiKey),
      HttpClientRequest.setHeader("User-Agent", App.useragent(app)),
    ),
  )
}

/** The floor a request must have before it starts, from the requested model or the cheapest known one. */
function floorFor(catalog: readonly Discovered[], modelID: string) {
  const floors = catalog.flatMap((item) =>
    typeof item.floorCredits === "number" && Number.isFinite(item.floorCredits) ? [item.floorCredits] : [],
  )
  const requested = catalog.find((item) => item.id === modelID)?.floorCredits
  return requested ?? (floors.length > 0 ? Math.min(...floors) : GriphubBudget.minimumCredits)
}

const usageFrom = (body: typeof Usage.Type): GriphubUsage.Usage => ({
  balance: body.quota?.remaining ?? null,
  discountRate: body.loyalty?.discountRate ?? null,
  creditExpiresAt: body.account?.creditExpiresAt ?? null,
})

// The health and price endpoints are best effort: a 401/500 there leaves every model listed, while only a failure of
// the model list itself keeps the previous catalog. SharedCache holds that catalog until the next successful load.
function fetchModels(
  http: HttpClient.HttpClient,
  root: string,
  apiKey: string,
  app: App.Info,
  usageTimeout: Duration.Input | undefined,
) {
  return Effect.gen(function* () {
    const [listed, status, portal] = yield* Effect.all(
      [
        get(http, `${root}/v1/models`, apiKey, app).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(List)),
          Effect.map((response) => response.data),
          Effect.timeout("2 seconds"),
          // A slow or failing catalog still leaves the model names the status endpoint reports, so the provider is not
          // blank on a cold or degraded portal.
          Effect.result,
        ),
        get(http, `${root}/api/portal/model-status?window=24h`, apiKey, app).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(Status)),
          Effect.timeout("2 seconds"),
          Effect.orElseSucceed(() => ({ models: [] as readonly unknown[] })),
        ),
        usageTimeout === undefined
          ? Effect.succeed(undefined)
          : get(http, `${root}/api/user-usage`, apiKey, app).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(Usage)),
              Effect.timeout(usageTimeout),
              Effect.orElseSucceed(() => undefined),
            ),
      ],
      { concurrency: "unbounded" },
    )
    const usageAt = portal ? yield* Clock.currentTimeMillis : undefined
    const health = new Map(
      status.models.flatMap((raw) => {
        const item = Option.getOrUndefined(decodeStatus(raw))
        return item ? [[item.model, item] as const] : []
      }),
    )
    const rates = new Map(
      (portal?.pricing?.rates ?? []).flatMap((raw) => {
        const item = Option.getOrUndefined(decodeRate(raw))
        return item ? [[item.target, item] as const] : []
      }),
    )
    const listedItems: readonly (typeof Listed.Type)[] = Result.isSuccess(listed)
      ? listed.success.flatMap((raw) => Option.toArray(decodeListed(raw)))
      : []
    const items: readonly (typeof Listed.Type)[] =
      listedItems.length > 0
        ? listedItems
        : status.models.flatMap((raw) => {
            const item = Option.getOrUndefined(decodeStatus(raw))
            return item ? [{ id: item.model, name: item.name ?? item.model }] : []
          })
    const catalog: "list" | "status" = listedItems.length > 0 ? "list" : "status"
    return {
      catalog,
      models: items.flatMap((item): readonly Discovered[] => {
        const capabilities = item.capabilities ?? {}
        const rate = rates.get(item.id)
        const image = capabilities.imageOutput === true || item.pricing?.unit === "credits_per_image"
        const state = health.get(item.id)
        const healthy = modelHealthy(state, rate)
        return [
          {
            id: item.id,
            name: item.name ?? item.id,
            context: capabilities.contextWindow ?? item.context_length ?? undefined,
            output: capabilities.maxOutput ?? item.max_completion_tokens ?? undefined,
            tools: capabilities.tools !== false,
            vision: capabilities.vision === true,
            reasoning: capabilities.reasoning === true,
            image,
            healthy,
            cost: image ? undefined : price(rate?.creditsPerMillion ?? item.pricing?.credits),
            creditsPerMillion: rate?.creditsPerMillion ?? item.pricing?.credits ?? undefined,
            floorCredits: rate?.floorCredits ?? undefined,
          },
        ]
      }),
      usage: portal
        ? usageFrom(portal)
        : undefined,
      usageAt,
    }
  })
}

// Re-exported for the provider's existing consumers and tests; the rules live in griphub-model.ts.
export { modelHealthy, price } from "./griphub-model.js"
