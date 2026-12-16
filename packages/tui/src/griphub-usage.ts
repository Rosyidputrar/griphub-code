import { createSignal, onCleanup, onMount } from "solid-js"
import path from "node:path"
import { Global } from "@opencode/util/global"

export type Model = {
  readonly id: string
  /** The provider the catalog entry belongs to; older snapshots omit it because every entry was GripHub's. */
  readonly providerID?: string
  readonly healthy: boolean
  readonly creditsPerMillion: number | null
  readonly floorCredits: number | null
}

/** One portal request, reduced to the fields the TUI reads; `keyName` and other account fields never reach this side. */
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
export type SessionBilling = {
  readonly credits: number
  readonly exact: boolean
  readonly updatedAt: string
  /** The last request attached to this session; its floor is not the session total. */
  readonly last?: BillingRequest
}

export type Billing = {
  /** When billing last changed (a request, session or pending), not when the snapshot was written. */
  readonly updatedAt: string
  /** When the portal request history was last polled successfully, or null when unknown. */
  readonly polledAt: string | null
  readonly requests: readonly BillingRequest[]
  readonly sessions: Readonly<Record<string, SessionBilling>>
}

/** The portal outcome categories the TUI can show without reading an API body. */
export type StatusState = "ok" | "auth" | "network" | "cloudflare" | "timeout" | "unknown"

/** The last portal outcome, reduced to a category and times; it never carries an API body or key. */
export type Status = {
  readonly state: StatusState
  readonly at: string
  /** The last successful portal read, kept across later failures so the UI can say how old it is. */
  readonly lastSuccessAt?: string
  /** How long the portal asked the poller to wait, when it said. */
  readonly retryAfterMs?: number
}

export type Snapshot = {
  /** When this snapshot was written; it is not the age of the balance. */
  readonly updatedAt: string
  /** When the portal last read the balance live, or null when unknown. */
  readonly balanceAt: string | null
  readonly balance: number | null
  readonly discountRate: number | null
  readonly creditExpiresAt: string | null
  readonly models: readonly Model[]
  /** Live request billing; absent in files written before the field existed. */
  readonly billing?: Billing
  /** The last portal outcome; absent in files written before the field existed. */
  readonly status?: Status
  /** Credits promised to in-flight steps; absent when nothing was reserved. */
  readonly reserved?: number
  /** The balance left after `reserved`; absent when the balance is unknown. */
  readonly available?: number
}

const FILE = "usage.json"
/** Credits are priced in rupiah at Rp300 each. */
export const CREDIT_RUPIAH = 300
/** The snapshot carries at most this many requests and sessions; the newest entries win. */
export const BILLING_LIMIT = 20
const POLL_INTERVAL = 5_000

/** Past this age a balance is a last-known value instead of a live one. */
export const BALANCE_MAX_AGE_MS = 10 * 60_000
/** Home warns about expiring credits only this far ahead. */
export const EXPIRY_WARN_MS = 7 * 24 * 60 * 60_000
const DAY_MS = 24 * 60 * 60_000
const STATUS_STATES: readonly StatusState[] = ["ok", "auth", "network", "cloudflare", "timeout", "unknown"]
const rupiah = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 })
const creditFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 })
const expiryFormat = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short" })
const expiryShortFormat = new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "2-digit" })

const isRecord = (input: unknown): input is Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input)

const numberOrNull = (input: unknown) =>
  typeof input === "number" && Number.isFinite(input) ? input : null

const stringOrNull = (input: unknown) => (typeof input === "string" ? input : null)

function model(input: unknown): Model | undefined {
  if (!isRecord(input) || typeof input.id !== "string" || typeof input.healthy !== "boolean") return undefined
  const providerID = typeof input.providerID === "string" ? input.providerID : undefined
  return {
    id: input.id,
    ...(providerID ? { providerID } : {}),
    healthy: input.healthy,
    creditsPerMillion: numberOrNull(input.creditsPerMillion),
    floorCredits: numberOrNull(input.floorCredits),
  }
}

function billingRequest(input: unknown): BillingRequest | undefined {
  if (!isRecord(input) || typeof input.id !== "number" || typeof input.model !== "string") return undefined
  if (typeof input.timestamp !== "string") return undefined
  const creditsCharged = numberOrNull(input.creditsCharged)
  if (creditsCharged === null) return undefined
  const floorMinimum = numberOrNull(input.floorMinimum)
  return {
    id: input.id,
    model: input.model,
    timestamp: input.timestamp,
    status: typeof input.status === "string" ? input.status : "",
    creditsCharged,
    floorMinimum,
    tokenCredits: numberOrNull(input.tokenCredits),
    inputTokens: numberOrNull(input.inputTokens) ?? 0,
    outputTokens: numberOrNull(input.outputTokens) ?? 0,
    reasoningTokens: numberOrNull(input.reasoningTokens) ?? 0,
    cacheTokens: numberOrNull(input.cacheTokens) ?? 0,
    // A file written before the field existed still identifies a floor from the invoice it recorded.
    atFloor:
      typeof input.atFloor === "boolean"
        ? input.atFloor
        : floorMinimum !== null && creditsCharged === floorMinimum,
  }
}

function billingSession(input: unknown): SessionBilling | undefined {
  if (!isRecord(input) || typeof input.exact !== "boolean" || typeof input.updatedAt !== "string") return undefined
  const credits = numberOrNull(input.credits)
  if (credits === null) return undefined
  const last = billingRequest(input.last)
  return { credits, exact: input.exact, updatedAt: input.updatedAt, ...(last ? { last } : {}) }
}

/** Billing is decoded on the same lenient terms as the rest of the file: a broken entry is absent data, not a crash. */
function billing(input: unknown): Billing | undefined {
  if (!isRecord(input) || typeof input.updatedAt !== "string") return undefined
  const requests = Array.isArray(input.requests) ? input.requests : []
  const sessions = isRecord(input.sessions) ? input.sessions : {}
  return {
    updatedAt: input.updatedAt,
    polledAt: stringOrNull(input.polledAt),
    requests: requests
      .flatMap((item) => {
        const entry = billingRequest(item)
        return entry ? [entry] : []
      })
      .slice(0, BILLING_LIMIT),
    sessions: Object.fromEntries(
      Object.entries(sessions)
        .flatMap(([id, item]) => {
          const entry = billingSession(item)
          return entry ? [[id, entry] as const] : []
        })
        .slice(0, BILLING_LIMIT),
    ),
  }
}

/** The last portal outcome is optional: an unknown category or a missing time is absent data. */
function status(input: unknown): Status | undefined {
  if (!isRecord(input) || typeof input.at !== "string") return undefined
  const state = STATUS_STATES.find((item) => item === input.state)
  if (!state) return undefined
  const lastSuccessAt = stringOrNull(input.lastSuccessAt)
  const retryAfterMs = numberOrNull(input.retryAfterMs)
  return {
    state,
    at: input.at,
    ...(lastSuccessAt === null ? {} : { lastSuccessAt }),
    ...(retryAfterMs === null ? {} : { retryAfterMs }),
  }
}

/** Reads the written snapshot leniently: a malformed file is absent data, not a crash. */
export function parse(input: unknown): Snapshot | undefined {
  if (!isRecord(input) || typeof input.updatedAt !== "string" || !Array.isArray(input.models)) return undefined
  const parsedBilling = billing(input.billing)
  const parsedStatus = status(input.status)
  const reserved = numberOrNull(input.reserved)
  const available = numberOrNull(input.available)
  return {
    updatedAt: input.updatedAt,
    // Files written before the field existed report an unknown balance time, not the snapshot write time.
    balanceAt: stringOrNull(input.balanceAt),
    balance: numberOrNull(input.balance),
    discountRate: numberOrNull(input.discountRate),
    creditExpiresAt: stringOrNull(input.creditExpiresAt),
    models: input.models.flatMap((item) => {
      const entry = model(item)
      return entry ? [entry] : []
    }),
    // Keep each key absent when the file does not have it, so an older snapshot shape stays unchanged.
    ...(parsedBilling ? { billing: parsedBilling } : {}),
    ...(parsedStatus ? { status: parsedStatus } : {}),
    ...(reserved === null ? {} : { reserved }),
    ...(available === null ? {} : { available }),
  }
}

export async function read(target = Global.Path.data): Promise<Snapshot | undefined> {
  const file = target.endsWith(".json") ? target : path.join(target, FILE)
  return parse(await Bun.file(file).json().catch(() => undefined))
}

/** The same as credits, in the rupiah the portal invoices. */
export function formatRupiah(credits: number) {
  return `Rp${rupiah.format(credits * CREDIT_RUPIAH)}`
}

/** The portal's own unit, e.g. `46,04 kr`; two decimals keeps tiny balances readable. */
export function formatCredits(value: number, withUnit = true) {
  return `${creditFormat.format(value)}${withUnit ? " kr" : ""}`
}

/** One request's charge, tagged when the portal billed the model floor instead of the token volume. */
export function formatRequestCharge(request: Pick<BillingRequest, "creditsCharged" | "atFloor">) {
  return `${formatCredits(request.creditsCharged)}${request.atFloor ? " (floor)" : ""}`
}

/** Health of the selected model when the snapshot knows it, otherwise whether any model is healthy. */
export function health(
  models: readonly Pick<Model, "id" | "providerID" | "healthy">[],
  modelID?: string,
  providerID?: string,
): "up" | "down" {
  const selected =
    modelID === undefined
      ? undefined
      : models.find(
          (item) =>
            item.id === modelID &&
            (providerID === undefined || (item.providerID ?? "griphub") === providerID),
        )
  if (selected) return selected.healthy ? "up" : "down"
  return models.some((item) => item.healthy) ? "up" : "down"
}

/** The catalog entry for one provider/model pair; a snapshot without provider IDs still belongs to GripHub. */
export function findModel(
  models: readonly Model[],
  modelID: string | undefined,
  providerID: string | undefined,
): Model | undefined {
  if (modelID === undefined) return undefined
  return models.find(
    (item) => item.id === modelID && (providerID === undefined || (item.providerID ?? "griphub") === providerID),
  )
}

/** The balance left to spend: the portal's net figure, or the gross balance minus promised floors. */
export function availableCredits(
  snapshot: Pick<Snapshot, "available" | "balance" | "reserved">,
): number | null {
  if (snapshot.available !== undefined) return snapshot.available
  if (snapshot.balance === null) return null
  return snapshot.balance - (snapshot.reserved ?? 0)
}

/** Milliseconds since the balance was last read live; null when the snapshot does not know. */
export function balanceAge(snapshot: Pick<Snapshot, "balanceAt">, now: number): number | null {
  if (!snapshot.balanceAt) return null
  const at = Date.parse(snapshot.balanceAt)
  if (!Number.isFinite(at)) return null
  // Clock skew can put a portal read slightly in the future; treat it as just read.
  return Math.max(0, now - at)
}

/** A missing or older-than-ten-minutes balance must never be shown as a live one; a failed portal read is last-known too. */
export function isBalanceStale(snapshot: Pick<Snapshot, "balanceAt" | "status">, now: number) {
  if (snapshot.status && snapshot.status.state !== "ok") return true
  const age = balanceAge(snapshot, now)
  return age === null || age >= BALANCE_MAX_AGE_MS
}

/** A compact age, e.g. `8 dtk` or `2 mnt`; callers append `lalu` when they want a sentence. */
export function formatAge(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1_000))
  if (seconds < 60) return `${seconds} dtk`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? `${minutes} mnt` : `${Math.floor(minutes / 60)} jam`
}

/**
 * The age of the balance reading while it is still live, e.g. `8 dtk lalu`. A stale or untimed balance returns
 * nothing so Home keeps the `saldo terakhir` wording instead of implying a fresh refresh.
 */
export function balanceAgeLabel(snapshot: { readonly balanceAt: string | null; readonly status?: Status }, now: number) {
  // A failed portal read means the balance is last-known, not a fresh refresh.
  if (snapshot.status && snapshot.status.state !== "ok") return undefined
  // A failure time is not a balance time; only a successful outcome may fall back to `status.at`.
  const at =
    snapshot.balanceAt ??
    snapshot.status?.lastSuccessAt ??
    (snapshot.status?.state === "ok" ? snapshot.status.at : undefined)
  if (!at) return undefined
  const parsed = Date.parse(at)
  if (!Number.isFinite(parsed)) return undefined
  const age = Math.max(0, now - parsed)
  return age >= BALANCE_MAX_AGE_MS ? undefined : `${formatAge(age)} lalu`
}

/** `/usage` says when the reading happened even after it aged out of the live window. */
export function balanceUpdatedLabel(snapshot: { readonly balanceAt: string | null; readonly status?: Status }, now: number) {
  // Reporting a refresh age during an auth/network failure would make a last-known balance look live.
  if (snapshot.status && snapshot.status.state !== "ok") return undefined
  const at =
    snapshot.balanceAt ??
    snapshot.status?.lastSuccessAt ??
    (snapshot.status?.state === "ok" ? snapshot.status.at : undefined)
  if (!at) return undefined
  const parsed = Date.parse(at)
  if (!Number.isFinite(parsed)) return undefined
  return `diperbarui ${formatAge(Math.max(0, now - parsed))} lalu`
}

/** The age of a last-known reading, without implying it is still live; failures omit it rather than fake freshness. */
export function balanceLastAgeLabel(
  snapshot: { readonly balanceAt: string | null; readonly status?: Status },
  now: number,
) {
  if (snapshot.status && snapshot.status.state !== "ok") return undefined
  const at = snapshot.balanceAt ?? snapshot.status?.lastSuccessAt
  if (!at) return undefined
  const parsed = Date.parse(at)
  if (!Number.isFinite(parsed)) return undefined
  return `${formatAge(Math.max(0, now - parsed))} lalu`
}

/** The portal failure Home and `/usage` name; `undefined` when the last outcome is usable. */
export function portalError(status: Status | undefined) {
  if (!status || status.state === "ok") return undefined
  if (status.state === "auth") return "key ditolak — /connect"
  if (status.state === "network" && status.retryAfterMs !== undefined) return "mencoba lagi…"
  if (status.state === "cloudflare") return "portal memblokir permintaan"
  return "portal tidak terjangkau"
}

export type ExpiryNotice = {
  /** `week` is the first warning at seven days; `soon` is the urgent one at three; `expired` is the credit already gone. */
  readonly stage: "week" | "soon" | "expired"
  readonly expiresAt: string
  readonly days: number
}

/** Credits expiring within a week, as a stage the UI and toast can act on; nothing when the date is absent or far. */
export function expiryNotice(snapshot: Pick<Snapshot, "creditExpiresAt">, now: number): ExpiryNotice | undefined {
  if (!snapshot.creditExpiresAt) return undefined
  const at = Date.parse(snapshot.creditExpiresAt)
  if (!Number.isFinite(at)) return undefined
  const days = Math.ceil((at - now) / DAY_MS)
  if (days > EXPIRY_WARN_MS / DAY_MS) return undefined
  const stage = days <= 0 ? "expired" : days <= 3 ? "soon" : "week"
  return { stage, expiresAt: snapshot.creditExpiresAt, days }
}

/** Home shows `hangus 12 Jan (3 hari)` and drops the countdown when a narrow line cannot fit it. */
export function expiryLabel(
  snapshot: Pick<Snapshot, "creditExpiresAt">,
  now: number,
  compact = false,
) {
  const notice = expiryNotice(snapshot, now)
  if (!notice) return undefined
  const at = Date.parse(notice.expiresAt)
  if (compact) {
    // An expired credit keeps the `(lewat)` marker at 40 columns; the numeric date is what shortens instead.
    if (notice.stage === "expired") {
      return `${expiryShortFormat.format(at)} (lewat)`
    }
    return `hangus ${expiryFormat.format(at)}`
  }
  const date = expiryFormat.format(at)
  if (notice.stage === "expired") return `hangus ${date} (lewat)`
  if (notice.days === 1) return `hangus ${date} (besok)`
  return `hangus ${date} (${notice.days} hari)`
}

/** The portal discount on credits, when it offers one. */
export function discountLabel(snapshot: Pick<Snapshot, "discountRate">) {
  const rate = snapshot.discountRate
  return rate !== null && rate > 0 ? `diskon ${Math.round(rate * 100)}%` : undefined
}

export type ExpiryNoticeState = {
  /** The last day a toast fired, so neither stage stacks twice in one day. */
  readonly day: string
  /** The credit date the stages belong to; a new expiry date starts the warnings over. */
  readonly expiresAt: string
  readonly stages: readonly string[]
}

/**
 * Whether the expiry toast still owes a notification. Each stage fires once per expiry date, and the day keeps a
 * relaunch on the same day from repeating it; the three-day stage still follows the seven-day one.
 */
export function expiryNoticeDue(
  state: ExpiryNoticeState | undefined,
  notice: ExpiryNotice | undefined,
  day: string,
) {
  if (!notice) return false
  if (state?.expiresAt !== notice.expiresAt) return true
  if (state.stages.includes(notice.stage)) return false
  return state.day !== day
}

/** The accepted snapshot and the `updatedAt` watermark used to keep polling monotonic. */
export type UsageState = {
  readonly usage: Snapshot | undefined
  /** Milliseconds of the newest accepted `updatedAt`; undefined after the file disappears. */
  readonly updatedAt: number | undefined
}

export const initial: UsageState = { usage: undefined, updatedAt: undefined }

/**
 * Accepts a snapshot only when it is not older than the last accepted write, so a second process finishing an older
 * write cannot make the status line move backwards. A missing file resets the watermark.
 */
export function accept(state: UsageState, snapshot: Snapshot | undefined): UsageState {
  if (!snapshot) return initial
  const at = Date.parse(snapshot.updatedAt)
  if (state.updatedAt !== undefined && Number.isFinite(at) && at < state.updatedAt) return state
  return { usage: snapshot, updatedAt: Number.isFinite(at) ? at : state.updatedAt }
}

/** Polls the shared snapshot so another process can refresh the balance while Home is open. */
export function createGriphubUsage(target?: string) {
  const [usage, setUsage] = createSignal<Snapshot | undefined>()
  let closed = false
  let timer: ReturnType<typeof setInterval> | undefined
  let busy = false
  let state = initial

  const load = async () => {
    if (busy) return
    busy = true
    const snapshot = await read(target)
    busy = false
    if (closed) return
    state = accept(state, snapshot)
    setUsage(state.usage)
  }

  onMount(() => {
    void load()
    timer = setInterval(() => void load(), POLL_INTERVAL)
  })

  onCleanup(() => {
    closed = true
    if (timer) clearInterval(timer)
  })

  return usage
}
