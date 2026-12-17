export * as GriphubUsage from "./griphub-usage.js"

import path from "path"
import { Cause, Effect, FileSystem, Option, Schema, Semaphore } from "effect"
import { HttpClientError } from "effect/http"
import { GriphubBudget } from "./griphub-budget.js"

/** The account usage the portal reports, reduced to what the local snapshot carries. */
export type Usage = {
  readonly balance: number | null
  readonly discountRate: number | null
  readonly creditExpiresAt: string | null
}

/** One balance reading: `live` is true only when the portal answered in this process. */
export type Reading = {
  readonly balance: number | null | undefined
  readonly live: boolean
}

/**
 * Refuse a request only on a portal reading; a restored or failed read must fail open. `required` is the floor of the
 * requested model, so a balance below the shared minimum but above the model floor still proceeds. `reserved` is the
 * floor already promised to other in-flight steps, which is deducted before the comparison.
 */
export const blocks = (reading: Reading, required?: number, reserved = 0) => {
  if (!reading.live) return false
  const available =
    typeof reading.balance === "number" && Number.isFinite(reading.balance)
      ? reading.balance - reserved
      : reading.balance
  return !GriphubBudget.allows(available, required)
}

/**
 * One session's promise to pay at least a model floor; the request still pays whatever the tokens cost. `stepID` is
 * attached later by `session.step.started`, because the request gate promises the floor before the step exists.
 */
export type Reservation = {
  readonly sessionID: string
  readonly floorCredits: number
  /** When the gate created this promise; a missing end event is cleaned up by `RESERVATION_TTL_MS`. */
  readonly startedAt: number
  readonly stepID?: string
}

/** The sum of the floors reserved by other sessions; `excludeSessionID` skips the caller's own reservation. */
export function reservationTotal(
  reservations: ReadonlyMap<string, Reservation> | ReadonlyArray<Reservation>,
  excludeSessionID?: string,
) {
  const entries = Array.isArray(reservations)
    ? reservations
    : Array.from((reservations as ReadonlyMap<string, Reservation>).values())
  return entries.reduce(
    (sum, reservation) => (reservation.sessionID === excludeSessionID ? sum : sum + reservation.floorCredits),
    0,
  )
}

/** The balance a request may still spend after other sessions' floors; unknown balances fail open as `null`. */
export function availableAfterReservations(
  balance: number | null | undefined,
  reservations: ReadonlyMap<string, Reservation> | ReadonlyArray<Reservation>,
  excludeSessionID?: string,
) {
  if (typeof balance !== "number" || !Number.isFinite(balance)) return null
  return balance - reservationTotal(reservations, excludeSessionID)
}

/** A reservation with no end event is dropped this long after the gate created it. */
export const RESERVATION_TTL_MS = 10 * 60_000

/**
 * Reservation state carried by the plugin. Only the floor is reserved: a long output can cost more than the gate saw,
 * so this narrows the parallel overspend window rather than guaranteeing a full invoice. The key is the session, and
 * the gate creates the promise before it reads the balance, so two parallel sessions cannot both see the full amount.
 */
export function reservationBook(now: () => number = Date.now) {
  const entries = new Map<string, Reservation>()
  const prune = () => {
    const at = now()
    for (const [sessionID, reservation] of entries) {
      if (at - reservation.startedAt >= RESERVATION_TTL_MS) entries.delete(sessionID)
    }
  }
  return {
    /** Promise the session's floor once; false when it already has an active reservation. */
    ensure(sessionID: string, floorCredits: number, startedAt = now()) {
      prune()
      if (entries.has(sessionID)) return false
      entries.set(sessionID, { sessionID, floorCredits, startedAt })
      return true
    },
    /** Attach the step the request turned into; a step never creates its own reservation. */
    attachStep(sessionID: string, stepID: string) {
      prune()
      const current = entries.get(sessionID)
      if (!current) return false
      entries.set(sessionID, { ...current, stepID })
      return true
    },
    /** Release a gate-owned reservation; a promise already attached to a step belongs to that step. */
    release(sessionID: string) {
      prune()
      const current = entries.get(sessionID)
      if (!current || current.stepID !== undefined) return false
      entries.delete(sessionID)
      return true
    },
    /** Release only the step that owns the session's reservation; a newer step keeps its own. */
    end(sessionID: string, stepID: string) {
      prune()
      const current = entries.get(sessionID)
      if (!current) return false
      if (current.stepID !== undefined && current.stepID !== stepID) return false
      entries.delete(sessionID)
      return true
    },
    forget(sessionID: string) {
      entries.delete(sessionID)
    },
    clear() {
      entries.clear()
    },
    total(excludeSessionID?: string) {
      prune()
      return reservationTotal(entries, excludeSessionID)
    },
    available(balance: number | null | undefined, excludeSessionID?: string) {
      prune()
      return availableAfterReservations(balance, entries, excludeSessionID)
    },
    get size() {
      prune()
      return entries.size
    },
  }
}

export type ReservationBook = ReturnType<typeof reservationBook>

/** Portal error categories the TUI can distinguish without reading an API body. */
export type StatusState = "ok" | "auth" | "network" | "cloudflare" | "timeout" | "unknown"

/**
 * The last portal outcome, reduced to a category and times. It never carries a response body, status text or key.
 */
export type Status = {
  readonly state: StatusState
  readonly at: string
  /** The last successful portal read, kept across later failures so the UI can say "last worked X ago". */
  readonly lastSuccessAt?: string
  readonly retryAfterMs?: number
}

/** The status a successful portal call leaves. */
export const statusOk = (now: number): Status => ({
  state: "ok",
  at: new Date(now).toISOString(),
  lastSuccessAt: new Date(now).toISOString(),
})

/** Maps an HTTP status to a category without retaining the response body. */
export function classifyStatus(status: number): StatusState {
  if (status === 401) return "auth"
  if (status === 403) return "cloudflare"
  if (status === 429 || (status >= 500 && status <= 599)) return "network"
  return "unknown"
}

/** Retry-After is either seconds or an HTTP date; an unusable value stays unknown rather than guessed. */
export function retryAfterMillis(value: string | null | undefined, now: number) {
  if (!value?.trim()) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return seconds >= 0 ? Math.round(seconds * 1000) : undefined
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined
}

/** The status an error leaves, keeping the previous success time and a portal Retry-After when it gave one. */
export function statusFromError(error: unknown, now: number, previous?: Status): Status {
  const lastSuccessAt = previous?.lastSuccessAt ?? (previous?.state === "ok" ? previous.at : undefined)
  const keep = (status: Omit<Status, "lastSuccessAt">): Status =>
    lastSuccessAt === undefined ? status : { ...status, lastSuccessAt }
  if (Cause.isTimeoutError(error)) return keep({ state: "timeout", at: new Date(now).toISOString() })
  if (!HttpClientError.isHttpClientError(error))
    return keep({ state: "unknown", at: new Date(now).toISOString() })
  if (error.reason._tag !== "StatusCodeError")
    return keep({
      state: error.reason._tag === "TransportError" ? "network" : "unknown",
      at: new Date(now).toISOString(),
    })
  const state = classifyStatus(error.reason.response.status)
  const retryAfterMs = state === "network" ? retryAfterMillis(error.reason.response.headers["retry-after"], now) : undefined
  return keep({
    state,
    at: new Date(now).toISOString(),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  })
}

/** A live balance keeps gating this long after its portal read, even while refreshes fail. */
export const LIVE_MAX_AGE_MS = 5 * 60_000

export type LiveState = {
  readonly live: boolean
  readonly liveAt: number
}

/** Whether a previous live reading is recent enough to keep gating after a failed refresh. */
export const stillLive = (live: LiveState, now: number) =>
  live.live && live.liveAt !== 0 && now - live.liveAt < LIVE_MAX_AGE_MS

/** The reading a failed refresh leaves behind: its value may display, and a recent live read may still gate. */
export const failed = (usage: Usage | undefined, live: LiveState, now: number): Reading => ({
  balance: usage?.balance,
  live: stillLive(live, now),
})

/** Whether a cached balance still belongs to the active account. */
export const sameAccount = (cached: string | undefined, current: string) => cached === current

/** A cached balance is usable only for the same account and inside the quota cache interval. */
export const cacheValid = (input: {
  readonly at: number
  readonly now: number
  readonly keyHash: string | undefined
  readonly currentKeyHash: string
}) => input.at !== 0 && input.now - input.at < 30_000 && sameAccount(input.keyHash, input.currentKeyHash)

/**
 * Keeps portal reads from overlapping. Background work waits for the permit; the request gate uses `now`, so it can
 * fall back to its cached reading instead of queuing behind a slow background refresh.
 */
export const fetchGate = () => {
  const permits = Semaphore.makeUnsafe(1)
  return {
    wait: <A, E, R>(self: Effect.Effect<A, E, R>) => permits.withPermit(self),
    now: <A, E, R>(self: Effect.Effect<A, E, R>) => permits.withPermitsIfAvailable(1)(self),
  }
}

/** Minimum interval between best-effort snapshot writes triggered by per-step balance decrements. */
export const PUBLISH_INTERVAL_MS = 20_000

/** A portal Retry-After can ask for minutes; never let one response stall the poller longer than this. */
export const POLL_RETRY_CAP_MS = 5 * 60_000

/**
 * The next poll waits at least the normal interval and at least the portal's Retry-After. Only a network category
 * carries one (429 or 5xx); auth and cloudflare failures keep the normal cadence so a fixed key or edge recovers once.
 */
export function pollDelay(baseMs: number, status?: Status, capMs = POLL_RETRY_CAP_MS) {
  const retry = status?.state === "network" ? status.retryAfterMs : undefined
  if (retry === undefined || !Number.isFinite(retry)) return baseMs
  return Math.min(capMs, Math.max(baseMs, retry))
}

/** Whether the local snapshot may be rewritten yet; `0` means nothing has been published in this process. */
export const publishDue = (lastAt: number, now: number) =>
  lastAt === 0 || now - lastAt >= PUBLISH_INTERVAL_MS

/** The catalog fields the snapshot keeps. Unknown prices stay null so the file shape is stable. */
export type CatalogModel = {
  readonly id: string
  readonly healthy: boolean
  readonly creditsPerMillion: number | null | undefined
  readonly floorCredits: number | null | undefined
}

export type Model = {
  readonly id: string
  readonly healthy: boolean
  readonly creditsPerMillion: number | null
  readonly floorCredits: number | null
}

/** A restored balance plus when the portal last read it live; `null` means an older file did not record it. */
export type Restored = Usage & {
  readonly balanceAt: string | null
  /** Billing from the previous run, when the file recorded it and the key still matches. */
  readonly billing?: Billing
}

/** One portal request, reduced to the fields billing needs; `keyName` and other account fields are dropped. */
export type BillingRequest = {
  readonly id: number
  readonly model: string
  readonly timestamp: string
  readonly status: string
  readonly creditsCharged: number
  readonly floorMinimum: number | null
  readonly tokenCredits: number | null
  readonly inputTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly cacheTokens: number
  /** Whether the invoice is the model floor rather than the token volume. */
  readonly atFloor: boolean
}

/** The local total for one session: exact once every estimate was replaced by a final portal invoice. */
export type BillingSession = {
  readonly credits: number
  readonly exact: boolean
  readonly updatedAt: string
  /** The last request attached to this session; the footer reads its model and floor, not the session total. */
  readonly last?: BillingRequest
}

/**
 * An unfinished step carried into the snapshot so a restart can still reconcile a late invoice. Only the fields a
 * match needs are kept, and no token guess: a restored step cannot claim a row more specifically than the portal says.
 */
export type BillingPending = {
  readonly stepID: string
  readonly sessionID: string
  readonly model: string
  readonly startedAt: string
  readonly keyHash?: string
  readonly computedCredits?: number
  readonly endedAt?: string
}

export type Billing = {
  /** When billing last changed (a request, session or pending), not when the snapshot was written. */
  readonly updatedAt: string
  /** When the portal request history was last polled successfully. */
  readonly polledAt?: string
  readonly requests: readonly BillingRequest[]
  readonly sessions: Readonly<Record<string, BillingSession>>
  /** Unfinished steps that may still be claimed after a restart; absent in files written before this field existed. */
  readonly pending?: readonly BillingPending[]
}

/** The token counters the portal reports for a request; the step's cache is read + write. */
export type StepTokens = {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: number
}

/**
 * A local step waiting for its portal request. It is created when the step starts, so a request that lands before the
 * step ends can still claim it; `computedCredits` is the local estimate filled in when the step ends.
 */
export type Pending = {
  readonly stepID: string
  readonly sessionID: string
  readonly model: string
  readonly started: number
  readonly credentialID?: string
  readonly keyHash?: string
  readonly computedCredits?: number
  readonly endedAt?: number
  readonly tokens?: StepTokens
}

/** A request retained while it has no local step to claim; it may still be claimed after the step ends. */
export type Candidate = {
  readonly request: BillingRequest
  readonly seenAt: number
}

/** A portal request permanently attached to one local step; it stays for a while so a later row can update it. */
export type Attribution = {
  readonly requestID: number
  readonly stepID: string
  readonly sessionID: string
  readonly request: BillingRequest
  readonly at: number
}

export type BillingState = {
  readonly requests: readonly BillingRequest[]
  readonly sessions: Readonly<Record<string, BillingSession>>
  readonly pending: readonly Pending[]
  readonly candidates: readonly Candidate[]
  readonly attributions: readonly Attribution[]
  /** Ended estimates whose grace window closed unmatched; they keep their session inexact. */
  readonly missed: Readonly<Record<string, number>>
  /** Milliseconds of the last meaningful change; `polledAt` lives outside the state in the plugin. */
  readonly changedAt: number
}

export const initial: BillingState = {
  requests: [],
  sessions: {},
  pending: [],
  candidates: [],
  attributions: [],
  missed: {},
  changedAt: 0,
}

/** The bridge the TUI reads: balances, model health and billing, never credentials. */
export type Snapshot = {
  /** When this snapshot was written; it is not the age of the balance. */
  readonly updatedAt: string
  /** When the portal last read the balance live, or null when unknown. */
  readonly balanceAt: string | null
  /** A fingerprint of the API key that produced this account state. */
  readonly keyHash: string
  readonly balance: number | null
  readonly discountRate: number | null
  readonly creditExpiresAt: string | null
  readonly models: readonly Model[]
  /** Live request history and per-session totals; absent in files written before this field existed. */
  readonly billing?: Billing
  /** The last portal outcome; absent in files written before this field existed. */
  readonly status?: Status
  /** The last request-history outcome, kept apart from the balance status; absent when billing was never polled. */
  readonly billingStatus?: Status
  /** Credits promised to in-flight steps at write time; absent when nothing was reserved. */
  readonly reserved?: number
  /** The balance left after `reserved`; absent when the balance is unknown. */
  readonly available?: number
}

const FILE = "usage.json"
const encoder = new TextEncoder()

// Account fields are read back leniently; billing is decoded separately so an older file stays valid.
const Stored = Schema.Struct({
  updatedAt: Schema.optional(Schema.NullOr(Schema.String)),
  keyHash: Schema.optional(Schema.NullOr(Schema.String)),
  balanceAt: Schema.optional(Schema.NullOr(Schema.String)),
  balance: Schema.optional(Schema.NullOr(Schema.Number)),
  discountRate: Schema.optional(Schema.NullOr(Schema.Number)),
  creditExpiresAt: Schema.optional(Schema.NullOr(Schema.String)),
  billing: Schema.optional(Schema.Unknown),
})
const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(Stored))

/** The snapshot's billing shape, decoded from a previous file; extra fields are ignored. */
const StoredBillingRequest = Schema.Struct({
  id: Schema.Number,
  model: Schema.String,
  timestamp: Schema.String,
  status: Schema.String,
  creditsCharged: Schema.Number,
  floorMinimum: Schema.optional(Schema.NullOr(Schema.Number)),
  tokenCredits: Schema.optional(Schema.NullOr(Schema.Number)),
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  reasoningTokens: Schema.Number,
  cacheTokens: Schema.Number,
  atFloor: Schema.optional(Schema.Boolean),
})
const StoredBillingSession = Schema.Struct({
  credits: Schema.Number,
  exact: Schema.Boolean,
  updatedAt: Schema.String,
  last: Schema.optional(StoredBillingRequest),
})
const StoredBillingPending = Schema.Struct({
  stepID: Schema.String,
  sessionID: Schema.String,
  model: Schema.String,
  startedAt: Schema.String,
  keyHash: Schema.optional(Schema.NullOr(Schema.String)),
  computedCredits: Schema.optional(Schema.NullOr(Schema.Number)),
  endedAt: Schema.optional(Schema.NullOr(Schema.String)),
})
const decodeStoredPending = Schema.decodeUnknownOption(StoredBillingPending)
const StoredBilling = Schema.Struct({
  updatedAt: Schema.String,
  polledAt: Schema.optional(Schema.NullOr(Schema.String)),
  requests: Schema.Array(StoredBillingRequest),
  sessions: Schema.Record(Schema.String, StoredBillingSession),
  // Decoded one by one so a malformed pending never hides the rest of the history.
  pending: Schema.optional(Schema.Array(Schema.Unknown)),
})
const decodeStoredBilling = Schema.decodeUnknownOption(StoredBilling)

/** The local snapshot for one catalog and account state. */
export const snapshot = (input: {
  readonly now: number
  readonly keyHash: string
  /** Milliseconds of the last live portal read; 0 or absent when unknown. */
  readonly balanceAt?: number
  readonly usage: Usage
  readonly models: readonly CatalogModel[]
  readonly billing?: Billing
  readonly status?: Status
  /** The request-history outcome; it must never overwrite the balance `status`. */
  readonly billingStatus?: Status
  /** Credits promised to in-flight steps; omit when nothing is reserved so the old shape stays unchanged. */
  readonly reserved?: number
}): Snapshot => ({
  updatedAt: new Date(input.now).toISOString(),
  keyHash: input.keyHash,
  // Only a live portal read advances this; a restore keeps the time the balance was actually read.
  balanceAt: input.balanceAt !== undefined && input.balanceAt > 0 ? new Date(input.balanceAt).toISOString() : null,
  balance: input.usage.balance,
  discountRate: input.usage.discountRate,
  creditExpiresAt: input.usage.creditExpiresAt,
  models: input.models.map((model) => ({
    id: model.id,
    healthy: model.healthy,
    creditsPerMillion: model.creditsPerMillion ?? null,
    floorCredits: model.floorCredits ?? null,
  })),
  // Keep the key absent in the object when there is no billing state, so an older snapshot shape stays unchanged.
  ...(input.billing ? { billing: billingFields(input.billing, input.now) } : {}),
  ...(input.status ? { status: input.status } : {}),
  ...(input.billingStatus ? { billingStatus: input.billingStatus } : {}),
  // Reservation fields are optional so a file written before they existed stays valid and byte-compatible.
  ...(input.reserved === undefined
    ? {}
    : {
        reserved: input.reserved,
        ...(typeof input.usage.balance === "number" && Number.isFinite(input.usage.balance)
          ? { available: input.usage.balance - input.reserved }
          : {}),
      }),
})

/** The only request fields the snapshot may carry; a raw portal row can never leak `keyName` or extra fields. */
function requestFields(request: BillingRequest): BillingRequest {
  return {
    id: request.id,
    model: request.model,
    timestamp: request.timestamp,
    status: request.status,
    creditsCharged: request.creditsCharged,
    floorMinimum: request.floorMinimum,
    tokenCredits: request.tokenCredits,
    inputTokens: request.inputTokens,
    outputTokens: request.outputTokens,
    reasoningTokens: request.reasoningTokens,
    cacheTokens: request.cacheTokens,
    atFloor: request.atFloor,
  }
}

/** Projects billing onto the fields the TUI reads, including each session's last matched request and pending work. */
function billingFields(billing: Billing, now: number): Billing {
  // The snapshot keeps only the newest unfinished steps inside the step TTL, whatever the caller passes in.
  const pending = billing.pending
    ?.filter((item) => now - time(item.startedAt) <= STEP_MAX_AGE_MS)
    .slice(0, SNAPSHOT_PENDING_LIMIT)
  return {
    updatedAt: billing.updatedAt,
    ...(billing.polledAt ? { polledAt: billing.polledAt } : {}),
    requests: billing.requests.map(requestFields),
    sessions: Object.fromEntries(
      Object.entries(billing.sessions).map(([id, session]) => [
        id,
        {
          credits: session.credits,
          exact: session.exact,
          updatedAt: session.updatedAt,
          ...(session.last ? { last: requestFields(session.last) } : {}),
        },
      ]),
    ),
    ...(pending && pending.length > 0 ? { pending } : {}),
  }
}

/** How many requests and sessions the snapshot carries; the oldest entries are dropped. */
export const REQUEST_LIMIT = 20
export const SESSION_LIMIT = 20

/** The snapshot keeps at most this many unfinished steps, enough for a restart to reconcile the latest work. */
export const SNAPSHOT_PENDING_LIMIT = 20

/** The in-memory view keeps more sessions than the snapshot, but still bounded so an unattended process cannot grow. */
export const MEMORY_SESSION_LIMIT = 200

/** The portal may timestamp a request slightly before the step's dispatch time; allow for clock and latency skew. */
export const MATCH_TOLERANCE_MS = 2_000

/** A request more than this long after dispatch belongs to another step or device. */
export const MATCH_WINDOW_MS = 30_000

/** How long an ended estimate waits for a matching row before it is retired as unmatched. */
export const PENDING_GRACE_MS = 60_000

/** A started step that never ends is abandoned after this long so its pending cannot accumulate. */
export const STEP_MAX_AGE_MS = 10 * 60_000

/** An unattributed request is retried this long, covering a row that lands before its step ends. */
export const CANDIDATE_RETENTION_MS = 90_000

/** A matched request stays attributable this long so a `pending` -> `success` row can update its session. */
export const ATTRIBUTION_RETENTION_MS = 10 * 60_000

/** Hard caps keep an unattended process from growing either list without bound. */
export const CANDIDATE_LIMIT = 200
export const ATTRIBUTION_LIMIT = 200

/** An idle billing poll still rewrites the snapshot this often so the TUI knows the poller is alive. */
export const BILLING_HEARTBEAT_MS = 30_000

/** Whether a poll should write the snapshot: a real billing change, the first write, or the slow heartbeat. */
export function billingPublishDue(input: {
  readonly changedAt: number
  readonly publishedChangedAt: number
  readonly publishedAt: number
  readonly now: number
}) {
  return (
    input.changedAt > input.publishedChangedAt ||
    input.publishedAt === 0 ||
    input.now - input.publishedAt >= BILLING_HEARTBEAT_MS
  )
}

const six = (value: number) => Math.round(value * 1e6) / 1e6
const iso = (at: number) => new Date(at).toISOString()

// Keep change timestamps strictly increasing so a change in the same millisecond as the last publish is still new.
const nextChange = (state: BillingState, now: number) => Math.max(now, state.changedAt + 1)

const time = (timestamp: string) => {
  const at = Date.parse(timestamp)
  return Number.isFinite(at) ? at : 0
}

/** True when the portal charged the model floor instead of the token volume. */
export function atFloor(request: Pick<BillingRequest, "creditsCharged" | "floorMinimum">) {
  return request.floorMinimum !== null && request.creditsCharged === request.floorMinimum
}

/** A row with a final outcome may settle a session; a queued or running row must keep it inexact. */
export function requestFinal(status: string) {
  return ["success", "error", "failed", "failure", "cancelled", "canceled", "timeout", "completed"].includes(
    status.trim().toLowerCase(),
  )
}

// The portal's request row, decoded leniently so one malformed entry never hides the rest of the history.
const PortalRequest = Schema.Struct({
  id: Schema.Number,
  model: Schema.NonEmptyString,
  timestamp: Schema.String,
  status: Schema.optional(Schema.NullOr(Schema.String)),
  creditsCharged: Schema.optional(Schema.NullOr(Schema.Number)),
  floor: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        minimum: Schema.optional(Schema.NullOr(Schema.Number)),
        tokenCredits: Schema.optional(Schema.NullOr(Schema.Number)),
      }),
    ),
  ),
  inputTokens: Schema.optional(Schema.NullOr(Schema.Number)),
  outputTokens: Schema.optional(Schema.NullOr(Schema.Number)),
  reasoningTokens: Schema.optional(Schema.NullOr(Schema.Number)),
  cacheTokens: Schema.optional(Schema.NullOr(Schema.Number)),
})
const decodePortalRequest = Schema.decodeUnknownOption(PortalRequest)

/** Reduces the portal's request rows to the billing fields; `keyName` and other account fields are dropped here. */
export function billingRequests(items: readonly unknown[]): readonly BillingRequest[] {
  return items.flatMap((raw): readonly BillingRequest[] => {
    const item = Option.getOrUndefined(decodePortalRequest(raw))
    if (!item) return []
    const request = {
      id: item.id,
      model: item.model,
      timestamp: item.timestamp,
      status: item.status ?? "",
      creditsCharged: item.creditsCharged ?? 0,
      floorMinimum: item.floor?.minimum ?? null,
      tokenCredits: item.floor?.tokenCredits ?? null,
      inputTokens: item.inputTokens ?? 0,
      outputTokens: item.outputTokens ?? 0,
      reasoningTokens: item.reasoningTokens ?? 0,
      cacheTokens: item.cacheTokens ?? 0,
    }
    return [{ ...request, atFloor: atFloor(request) }]
  })
}

function sameRequest(left: BillingRequest, right: BillingRequest) {
  return (
    left.id === right.id &&
    left.model === right.model &&
    left.timestamp === right.timestamp &&
    left.status === right.status &&
    left.creditsCharged === right.creditsCharged &&
    left.floorMinimum === right.floorMinimum &&
    left.tokenCredits === right.tokenCredits &&
    left.inputTokens === right.inputTokens &&
    left.outputTokens === right.outputTokens &&
    left.reasoningTokens === right.reasoningTokens &&
    left.cacheTokens === right.cacheTokens &&
    left.atFloor === right.atFloor
  )
}

function sameRequests(left: readonly BillingRequest[], right: readonly BillingRequest[]) {
  return left.length === right.length && left.every((request, index) => sameRequest(request, right[index]!))
}

/** Merges request history by id, newest first, keeping at most `limit` entries. */
export function mergeRequests(
  current: readonly BillingRequest[],
  incoming: readonly BillingRequest[],
  limit = REQUEST_LIMIT,
): readonly BillingRequest[] {
  const byId = new Map<number, BillingRequest>()
  for (const request of current) byId.set(request.id, request)
  for (const request of incoming) byId.set(request.id, request)
  return [...byId.values()]
    .sort((a, b) => time(b.timestamp) - time(a.timestamp) || b.id - a.id)
    .slice(0, limit)
}

/** Keeps the most recently updated sessions, newest first, so the snapshot cannot grow without bound. */
export function pruneSessions(
  sessions: Readonly<Record<string, BillingSession>>,
  limit = SESSION_LIMIT,
): Record<string, BillingSession> {
  return Object.fromEntries(
    Object.entries(sessions)
      .sort((a, b) => time(b[1].updatedAt) - time(a[1].updatedAt))
      .slice(0, limit),
  )
}

/** Projects unfinished steps onto the snapshot fields: newest first, bounded, and never older than the step TTL. */
export function billingPending(pending: readonly Pending[], now: number): readonly BillingPending[] {
  return pending
    .filter((item) => now - item.started <= STEP_MAX_AGE_MS)
    .sort((a, b) => b.started - a.started)
    .slice(0, SNAPSHOT_PENDING_LIMIT)
    .map((item) => ({
      stepID: item.stepID,
      sessionID: item.sessionID,
      model: item.model,
      startedAt: iso(item.started),
      ...(item.keyHash === undefined ? {} : { keyHash: item.keyHash }),
      ...(item.computedCredits === undefined ? {} : { computedCredits: item.computedCredits }),
      ...(item.endedAt === undefined ? {} : { endedAt: iso(item.endedAt) }),
    }))
}

/** Adds the pending a started step needs; the request may claim it even before the step ends. */
export function startStep(
  state: BillingState,
  step: Omit<Pending, "computedCredits" | "endedAt" | "tokens">,
): BillingState {
  return state.pending.some((item) => item.stepID === step.stepID)
    ? state
    : { ...state, pending: [...state.pending, step] }
}

/** Fills the estimate once the step ends; a step whose request already claimed it adds nothing. */
export function endStep(
  state: BillingState,
  input: {
    readonly stepID: string
    readonly credits: number
    readonly tokens: StepTokens
    readonly now: number
  },
): BillingState {
  const index = state.pending.findIndex((item) => item.stepID === input.stepID)
  if (index === -1) return state
  const step = state.pending[index]!
  const session = state.sessions[step.sessionID] ?? { credits: 0, exact: false, updatedAt: iso(input.now) }
  return {
    ...state,
    pending: state.pending.map((item, at) =>
      at === index
        ? { ...item, computedCredits: input.credits, endedAt: input.now, tokens: input.tokens }
        : item,
    ),
    sessions: {
      ...state.sessions,
      [step.sessionID]: {
        ...session,
        credits: six(session.credits + input.credits),
        exact: false,
        updatedAt: iso(input.now),
      },
    },
    changedAt: nextChange(state, input.now),
  }
}

/** Drops a step that reported no tokens, so a no-op step cannot linger as a pending estimate. */
export function dropStep(state: BillingState, stepID: string): BillingState {
  return state.pending.some((item) => item.stepID === stepID)
    ? { ...state, pending: state.pending.filter((item) => item.stepID !== stepID) }
    : state
}

/** Drops a deleted session, its pending estimates and every attribution it owned. */
export function forgetSession(state: BillingState, sessionID: string, now: number): BillingState {
  const sessions = { ...state.sessions }
  delete sessions[sessionID]
  const missed = { ...state.missed }
  delete missed[sessionID]
  return {
    ...state,
    sessions,
    missed,
    pending: state.pending.filter((item) => item.sessionID !== sessionID),
    attributions: state.attributions.filter((item) => item.sessionID !== sessionID),
    changedAt: nextChange(state, now),
  }
}

function tokenDistance(step: Pending, request: BillingRequest) {
  if (!step.tokens) return Number.POSITIVE_INFINITY
  return (
    Math.abs(step.tokens.input - request.inputTokens) +
    Math.abs(step.tokens.output - request.outputTokens) +
    Math.abs(step.tokens.reasoning - request.reasoningTokens) +
    Math.abs(step.tokens.cache - request.cacheTokens)
  )
}

/** The step a request may claim, or a refusal because two steps are equally plausible. */
export type PendingMatch =
  | { readonly kind: "match"; readonly step: Pending }
  | { readonly kind: "ambiguous" }

/**
 * Picks the pending a request may claim: same model, timestamp inside a two-way window around dispatch, and the
 * smallest token distance when both sides know the counters. Equal distances are not broken by dispatch order: two
 * sessions of the same model can dispatch inside the same window, and picking the first would bill the wrong session.
 * Unknown token counts (`Infinity`) follow the same rule, so one clearly-known step wins but two unknown ones wait.
 */
export function matchPending(pending: readonly Pending[], request: BillingRequest): PendingMatch | undefined {
  const at = time(request.timestamp)
  const ranked = pending
    .filter(
      (item) =>
        item.model === request.model &&
        at >= item.started - MATCH_TOLERANCE_MS &&
        at <= item.started + MATCH_WINDOW_MS,
    )
    .map((step) => ({ step, distance: tokenDistance(step, request) }))
  if (ranked.length === 0) return undefined
  const best = Math.min(...ranked.map((item) => item.distance))
  const winners = ranked.filter((item) => item.distance === best)
  return winners.length > 1 ? { kind: "ambiguous" } : { kind: "match", step: winners[0]!.step }
}

/**
 * Applies one poll's request history. An already attributed id updates its session with the delta instead of being
 * ignored; an unattributed id is retained and retried while its step may still start or end. Exact is recomputed from
 * the pending estimates, retired misses and non-final attributions, so it can never claim more than the portal proved.
 */
export function ingest(state: BillingState, incoming: readonly BillingRequest[], now: number): BillingState {
  let changed = false
  // Normalize the floor flag at the boundary so session.last can never carry a stale guess.
  const rows = incoming.map((request) =>
    request.atFloor === atFloor(request) ? request : { ...request, atFloor: atFloor(request) },
  )
  const requests = mergeRequests(state.requests, rows)
  if (!sameRequests(requests, state.requests)) changed = true

  const sessions = { ...state.sessions }
  const candidates = new Map(state.candidates.map((item) => [item.request.id, item]))
  const attributions = [...state.attributions]
  const byRequest = new Map(attributions.map((item) => [item.requestID, item]))
  const missed = { ...state.missed }
  let pending = [...state.pending]

  // A row that changed after being matched (pending -> success, 0 -> final credits) updates the same session.
  for (const request of rows) {
    const attribution = byRequest.get(request.id)
    if (!attribution) continue
    const session = sessions[attribution.sessionID]
    if (!session) continue
    if (sameRequest(attribution.request, request)) continue
    const next = { ...attribution, request, at: now }
    attributions[attributions.indexOf(attribution)] = next
    byRequest.set(request.id, next)
    sessions[attribution.sessionID] = {
      ...session,
      credits: six(session.credits + request.creditsCharged - attribution.request.creditsCharged),
      updatedAt: iso(now),
      last: request,
    }
    changed = true
  }

  // Retain unattributed rows first so a request seen before its step ended is not lost.
  for (const request of rows) {
    if (byRequest.has(request.id)) {
      candidates.delete(request.id)
      continue
    }
    const existing = candidates.get(request.id)
    candidates.set(request.id, { request, seenAt: existing?.seenAt ?? now })
  }
  const retained = [...candidates.values()]
    .filter((item) => now - item.seenAt <= CANDIDATE_RETENTION_MS)
    .sort((a, b) => b.seenAt - a.seenAt)
    .slice(0, CANDIDATE_LIMIT)
  candidates.clear()
  for (const item of retained) candidates.set(item.request.id, item)

  // Oldest row first: two steps of the same model then keep a stable, FIFO-ish attribution.
  const order = [...candidates.values()].sort(
    (a, b) => time(a.request.timestamp) - time(b.request.timestamp) || a.request.id - b.request.id,
  )
  for (const candidate of order) {
    const request = candidate.request
    if (byRequest.has(request.id)) {
      candidates.delete(request.id)
      continue
    }
    // A request that is equally close to two steps stays a candidate instead of being billed to the wrong session;
    // its step may end or expire before the candidate retention does.
    const match = matchPending(pending, request)
    if (!match) continue
    if (match.kind === "ambiguous") continue
    const step = match.step
    pending.splice(pending.indexOf(step), 1)
    candidates.delete(request.id)
    // A request may claim a started step before it ends, so the session entry does not exist yet.
    const session = sessions[step.sessionID] ?? { credits: 0, exact: false, updatedAt: iso(now) }
    sessions[step.sessionID] = {
      ...session,
      credits: six(session.credits + request.creditsCharged - (step.computedCredits ?? 0)),
      updatedAt: iso(now),
      last: request,
    }
    const attribution: Attribution = {
      requestID: request.id,
      stepID: step.stepID,
      sessionID: step.sessionID,
      request,
      at: now,
    }
    attributions.push(attribution)
    byRequest.set(request.id, attribution)
    changed = true
  }

  // Expire after matching: a restored estimate may be older than the in-process grace yet its invoice can arrive in the
  // first poll after the restart. An unmatched one becomes a permanent miss; a step that never ends is abandoned later.
  pending = pending.filter((item) => {
    if (item.computedCredits !== undefined && item.endedAt !== undefined && now - item.endedAt > PENDING_GRACE_MS) {
      missed[item.sessionID] = (missed[item.sessionID] ?? 0) + 1
      changed = true
      return false
    }
    return item.computedCredits !== undefined || now - item.started <= STEP_MAX_AGE_MS
  })

  // Stale attributions are dropped; a non-final one becomes a permanent miss so an old queued row cannot turn exact.
  const keptAttributions: Attribution[] = []
  for (const [index, attribution] of [...attributions].sort((a, b) => b.at - a.at).entries()) {
    if (now - attribution.at <= ATTRIBUTION_RETENTION_MS && index < ATTRIBUTION_LIMIT) {
      keptAttributions.push(attribution)
      continue
    }
    if (!requestFinal(attribution.request.status)) {
      missed[attribution.sessionID] = (missed[attribution.sessionID] ?? 0) + 1
      changed = true
    }
  }

  const unsettled = new Set(pending.map((item) => item.sessionID))
  for (const [sessionID, count] of Object.entries(missed)) if (count > 0) unsettled.add(sessionID)
  for (const attribution of keptAttributions) {
    if (!requestFinal(attribution.request.status)) unsettled.add(attribution.sessionID)
  }
  for (const sessionID of Object.keys(sessions)) {
    const exact = !unsettled.has(sessionID)
    if (sessions[sessionID]!.exact !== exact) {
      sessions[sessionID] = { ...sessions[sessionID]!, exact, updatedAt: iso(now) }
      changed = true
    }
  }

  // Bound the in-memory view on every ingest, not just when the snapshot is written: a long-lived process would
  // otherwise retain every session it ever saw, plus their misses, attributions and pending estimates.
  const keptSessions = pruneSessions(sessions, MEMORY_SESSION_LIMIT)
  const live = new Set(Object.keys(keptSessions))
  return {
    requests,
    sessions: keptSessions,
    // A pending whose session row was trimmed has already ended and lost its estimate; a started step still has no row.
    pending: pending.filter((item) => item.computedCredits === undefined || live.has(item.sessionID)),
    candidates: [...candidates.values()],
    attributions: keptAttributions.filter((item) => live.has(item.sessionID)),
    missed: Object.fromEntries(Object.entries(missed).filter(([sessionID]) => live.has(sessionID))),
    changedAt: changed ? nextChange(state, now) : state.changedAt,
  }
}

/**
 * Turns a restored snapshot back into engine state. Unfinished steps are restored when they belong to the active key
 * and are still inside the step TTL; a session with a restored pending is left inexact by that pending rather than by
 * a permanent miss, so a matching invoice can still make it exact.
 */
export function hydrate(
  billing: Billing,
  input: { readonly keyHash?: string; readonly now?: number } = {},
): BillingState {
  const now = input.now ?? Date.now()
  const pending = (billing.pending ?? [])
    .flatMap((item): Pending[] => {
      const started = time(item.startedAt)
      if (started === 0 || now - started > STEP_MAX_AGE_MS) return []
      // A pending belongs to the key that started it; another account's key must never claim this step's invoice.
      if (item.keyHash !== undefined && input.keyHash !== undefined && item.keyHash !== input.keyHash) return []
      return [
        {
          stepID: item.stepID,
          sessionID: item.sessionID,
          model: item.model,
          started,
          ...(item.keyHash === undefined ? {} : { keyHash: item.keyHash }),
          ...(item.computedCredits === undefined ? {} : { computedCredits: item.computedCredits }),
          ...(item.endedAt === undefined ? {} : { endedAt: time(item.endedAt) }),
        },
      ]
    })
    .slice(0, SNAPSHOT_PENDING_LIMIT)
  const pendingSessions = new Set(pending.map((item) => item.sessionID))
  const sessions = pruneSessions(
    Object.fromEntries(
      Object.entries(billing.sessions).map(([sessionID, session]) => [
        sessionID,
        pendingSessions.has(sessionID) ? { ...session, exact: false } : session,
      ]),
    ),
    MEMORY_SESSION_LIMIT,
  )
  const live = new Set(Object.keys(sessions))
  return {
    requests: billing.requests,
    sessions,
    pending: pending.filter((item) => item.computedCredits === undefined || live.has(item.sessionID)),
    candidates: [],
    // Keep each session's last request attributable so a row that finalizes after a restart can still update the delta.
    attributions: Object.entries(sessions).flatMap(([sessionID, session]) =>
      session.last
        ? [
            {
              requestID: session.last.id,
              stepID: `restored:${session.last.id}`,
              sessionID,
              request: session.last,
              at: time(session.updatedAt),
            },
          ]
        : [],
    ),
    // An inexact session with no restored pending has no way to reconcile its old estimate, so keep it inexact.
    missed: Object.fromEntries(
      Object.entries(sessions)
        .filter(([sessionID, session]) => !session.exact && !pendingSessions.has(sessionID))
        .map(([sessionID]) => [sessionID, 1]),
    ),
    changedAt: time(billing.updatedAt),
  }
}

/**
 * Writes the snapshot atomically: a private temporary file beside it, then a rename. The caller treats a failure as
 * best effort, so a read-only data directory never fails a refresh.
 */
export const write = (fs: Files, input: { readonly directory: string; readonly snapshot: Snapshot }) =>
  Effect.gen(function* () {
    yield* fs.makeDirectory(input.directory, { recursive: true })
    const target = path.join(input.directory, FILE)
    // Best effort across processes: another process may have written a newer snapshot while this one was preparing
    // its own. Re-reading just before the rename shrinks that window but cannot close it, so a later writer can still
    // win between this check and the rename. Never move `updatedAt` backwards; the write itself stays atomic and 0600.
    const previous = yield* fs.readFileString(target).pipe(Effect.orElseSucceed(() => undefined))
    if (previous !== undefined) {
      const stored = Option.getOrUndefined(decodeStored(previous))
      const before = stored?.updatedAt ? Date.parse(stored.updatedAt) : Number.NaN
      const after = Date.parse(input.snapshot.updatedAt)
      if (Number.isFinite(before) && Number.isFinite(after) && before >= after) return
    }
    const temporary = path.join(input.directory, `.${FILE}-${crypto.randomUUID()}.tmp`)
    yield* Effect.gen(function* () {
      const handle = yield* fs.open(temporary, { flag: "wx", mode: 0o600 })
      yield* handle.writeAll(encoder.encode(JSON.stringify(input.snapshot, null, 2) + "\n"))
      yield* handle.sync
      if (process.platform !== "win32") yield* fs.chmod(temporary, 0o600)
    }).pipe(
      Effect.scoped,
      Effect.andThen(fs.rename(temporary, target)),
      Effect.onError(() => fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
    )
  })

type Files = Pick<
  FileSystem.FileSystem,
  "makeDirectory" | "open" | "chmod" | "rename" | "remove" | "readFileString"
>

/** Deletes the snapshot; logout and key switches must not leave another account's balance behind. */
export const remove = (fs: Files, directory: string) =>
  fs.remove(path.join(directory, FILE), { force: true }).pipe(Effect.ignore)

/** The account fields a previous run left, so a restart keeps showing the balance until the next read lands. */
export const restore = (fs: Files, directory: string, keyHash: string) =>
  Effect.gen(function* () {
    const text = yield* fs
      .readFileString(path.join(directory, FILE))
      .pipe(Effect.orElseSucceed(() => undefined))
    if (text === undefined) return undefined
    const stored = Option.getOrUndefined(decodeStored(text))
    if (!stored) return undefined
    // Another account's balance must never outlive a key change, even before the next portal read.
    if (stored.keyHash !== keyHash) {
      yield* remove(fs, directory)
      return undefined
    }
    const billing = restoreBilling(stored.billing)
    return {
      balance: stored.balance ?? null,
      discountRate: stored.discountRate ?? null,
      creditExpiresAt: stored.creditExpiresAt ?? null,
      // A file written before this field existed reports an unknown balance time rather than guessing from updatedAt.
      balanceAt: stored.balanceAt ?? null,
      ...(billing ? { billing } : {}),
    } satisfies Restored
  })

function restoreRequest(input: typeof StoredBillingRequest.Type): BillingRequest {
  const request = {
    id: input.id,
    model: input.model,
    timestamp: input.timestamp,
    status: input.status,
    creditsCharged: input.creditsCharged,
    floorMinimum: input.floorMinimum ?? null,
    tokenCredits: input.tokenCredits ?? null,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    reasoningTokens: input.reasoningTokens,
    cacheTokens: input.cacheTokens,
  }
  return { ...request, atFloor: input.atFloor ?? atFloor(request) }
}

/** Decodes billing from a previous file; an old snapshot without it, or a malformed one, simply has none. */
function restoreBilling(input: unknown): Billing | undefined {
  if (input === undefined) return undefined
  const parsed = Option.getOrUndefined(decodeStoredBilling(input))
  if (!parsed) return undefined
  const pending = (parsed.pending ?? []).flatMap((raw): BillingPending[] => {
    const item = Option.getOrUndefined(decodeStoredPending(raw))
    if (!item) return []
    return [
      {
        stepID: item.stepID,
        sessionID: item.sessionID,
        model: item.model,
        startedAt: item.startedAt,
        ...(item.keyHash === undefined || item.keyHash === null ? {} : { keyHash: item.keyHash }),
        ...(item.computedCredits === undefined || item.computedCredits === null
          ? {}
          : { computedCredits: item.computedCredits }),
        ...(item.endedAt === undefined || item.endedAt === null ? {} : { endedAt: item.endedAt }),
      },
    ]
  })
  return {
    updatedAt: parsed.updatedAt,
    ...(parsed.polledAt ? { polledAt: parsed.polledAt } : {}),
    requests: mergeRequests([], parsed.requests.map(restoreRequest)),
    sessions: pruneSessions(
      Object.fromEntries(
        Object.entries(parsed.sessions).map(([id, session]) => [
          id,
          {
            credits: session.credits,
            exact: session.exact,
            updatedAt: session.updatedAt,
            ...(session.last ? { last: restoreRequest(session.last) } : {}),
          },
        ]),
      ),
      SESSION_LIMIT,
    ),
    ...(pending.length > 0 ? { pending: pending.slice(0, SNAPSHOT_PENDING_LIMIT) } : {}),
  }
}
