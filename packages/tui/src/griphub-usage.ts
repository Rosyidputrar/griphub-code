import { createSignal, onCleanup, onMount } from "solid-js"
import path from "node:path"
import { Global } from "@opencode/util/global"

export type Model = {
  readonly id: string
  readonly healthy: boolean
  readonly creditsPerMillion: number | null
  readonly floorCredits: number | null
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
}

const FILE = "usage.json"
/** Credits are priced in rupiah at Rp300 each. */
export const CREDIT_RUPIAH = 300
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

/** Reads the written snapshot leniently: a malformed file is absent data, not a crash. */
export function parse(input: unknown): Snapshot | undefined {
  if (!isRecord(input) || typeof input.updatedAt !== "string" || !Array.isArray(input.models)) return undefined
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
