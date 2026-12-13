export * as GriphubBudget from "./griphub-budget.js"

// A portal usage report. Reasoning is already part of output, and the cache counters are reported separately from input.
export type Tokens = {
  readonly input: number
  readonly output: number
  readonly cache: { readonly read: number; readonly write: number }
}

// The portal's rate for one model. A request is billed at the floor when volume pricing is lower.
export type Rate = {
  readonly creditsPerMillion: number | undefined
  readonly floorCredits: number | undefined
}

/** The portal refuses requests below this many credits. */
export const minimumCredits = 0.5

const six = (value: number) => Math.round(value * 1e6) / 1e6

/** Portal input tokens already include cache reads and writes; OpenCode reports those counters separately. */
export const billedTokens = (tokens: Tokens) =>
  tokens.input + tokens.cache.read + tokens.cache.write + tokens.output

/**
 * Mirrors the portal's invoice: `max(floorCredits, tokens * creditsPerMillion / 1_000_000)`, rounded to six decimals.
 * `reasoning` is not added because it is a subset of `output`.
 */
export function cost(tokens: Tokens, rate: Rate) {
  const volume = (billedTokens(tokens) * (rate.creditsPerMillion ?? 0)) / 1_000_000
  return six(Math.max(rate.floorCredits ?? 0, volume))
}

/** Fail open: an unknown balance never blocks a request. */
export function allows(remaining: number | null | undefined) {
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) return true
  return remaining >= minimumCredits
}

/** Per-session credit totals for the lifetime of the plugin. */
export type Ledger = ReadonlyMap<string, number>

export const createLedger = (): Map<string, number> => new Map()

export function add(ledger: Map<string, number>, sessionID: string, credits: number) {
  ledger.set(sessionID, six((ledger.get(sessionID) ?? 0) + credits))
  return ledger.get(sessionID) ?? 0
}

export const spent = (ledger: ReadonlyMap<string, number>, sessionID: string) => ledger.get(sessionID) ?? 0
