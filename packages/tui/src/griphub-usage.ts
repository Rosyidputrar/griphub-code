import { createSignal, onCleanup, onMount } from "solid-js"
import path from "node:path"
import { Global } from "@opencode/util/global"

export type Model = {
  readonly id: string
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
}

const FILE = "usage.json"
/** Credits are priced in rupiah at Rp300 each. */
export const CREDIT_RUPIAH = 300
/** The snapshot carries at most this many requests and sessions; the newest entries win. */
export const BILLING_LIMIT = 20
const POLL_INTERVAL = 5_000

/** Past this age a balance is a last-known value instead of a live one. */
export const BALANCE_MAX_AGE_MS = 10 * 60_000
const rupiah = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 })
const creditFormat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 })

const isRecord = (input: unknown): input is Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input)

const numberOrNull = (input: unknown) =>
  typeof input === "number" && Number.isFinite(input) ? input : null

const stringOrNull = (input: unknown) => (typeof input === "string" ? input : null)

function model(input: unknown): Model | undefined {
  if (!isRecord(input) || typeof input.id !== "string" || typeof input.healthy !== "boolean") return undefined
  return {
    id: input.id,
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

/** Reads the written snapshot leniently: a malformed file is absent data, not a crash. */
export function parse(input: unknown): Snapshot | undefined {
  if (!isRecord(input) || typeof input.updatedAt !== "string" || !Array.isArray(input.models)) return undefined
  const parsedBilling = billing(input.billing)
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
    // Keep the key absent when the file has no billing, so an older snapshot shape stays unchanged.
    ...(parsedBilling ? { billing: parsedBilling } : {}),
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
export function health(models: readonly Pick<Model, "id" | "healthy">[], modelID?: string): "up" | "down" {
  const selected = modelID === undefined ? undefined : models.find((item) => item.id === modelID)
  if (selected) return selected.healthy ? "up" : "down"
  return models.some((item) => item.healthy) ? "up" : "down"
}

/** Milliseconds since the balance was last read live; null when the snapshot does not know. */
export function balanceAge(snapshot: Pick<Snapshot, "balanceAt">, now: number): number | null {
  if (!snapshot.balanceAt) return null
  const at = Date.parse(snapshot.balanceAt)
  if (!Number.isFinite(at)) return null
  // Clock skew can put a portal read slightly in the future; treat it as just read.
  return Math.max(0, now - at)
}

/** A missing or older-than-ten-minutes balance must never be shown as a live one. */
export function isBalanceStale(snapshot: Pick<Snapshot, "balanceAt">, now: number) {
  const age = balanceAge(snapshot, now)
  return age === null || age >= BALANCE_MAX_AGE_MS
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
