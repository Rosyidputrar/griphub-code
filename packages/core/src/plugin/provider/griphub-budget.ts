export * as GriphubBudget from "./griphub-budget.js"

// OpenCode reports reasoning and the cache counters separately from input/output, while the portal bills all of them.
export type Tokens = {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: { readonly read: number; readonly write: number }
}

// The portal's rate for one model. A request is billed at the floor when volume pricing is lower.
export type Rate = {
  readonly creditsPerMillion: number | undefined
  readonly floorCredits: number | undefined
}

/**
 * The cheapest request any catalog model can cost. The portal itself refuses a request only below the floor of the model
 * being requested, so the client keeps only this conservative bound: it must never lock an account that can still pay.
 */
export const minimumCredits = 0.01

const six = (value: number) => Math.round(value * 1e6) / 1e6
const fraction = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0

/** The portal bills every reported counter, including reasoning which OpenCode excludes from `output`. */
export const billedTokens = (tokens: Tokens) =>
  tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write

/**
 * Mirrors the portal's invoice: `max(floorCredits, tokens * creditsPerMillion / 1_000_000)`, rounded to six decimals.
 * The loyalty `discountRate` is a fraction (0.03 is 3%) and applies to the volume only; the floor still has to be paid.
 */
export function cost(tokens: Tokens, rate: Rate, discountRate?: number | null) {
  const volume = (billedTokens(tokens) * (rate.creditsPerMillion ?? 0)) / 1_000_000
  return six(Math.max(rate.floorCredits ?? 0, volume * (1 - fraction(discountRate))))
}

/**
 * Fail open: an unknown balance never blocks a request. `required` is the floor of the requested model when the catalog
 * knows it; a balance below that floor is the only thing the client can rule out.
 */
export function allows(remaining: number | null | undefined, required = minimumCredits) {
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) return true
  return remaining >= required
}

/** Per-session credit totals for the lifetime of the plugin. */
export type Ledger = ReadonlyMap<string, number>

export const createLedger = (): Map<string, number> => new Map()

export function add(ledger: Map<string, number>, sessionID: string, credits: number) {
  ledger.set(sessionID, six((ledger.get(sessionID) ?? 0) + credits))
  return ledger.get(sessionID) ?? 0
}

export const spent = (ledger: ReadonlyMap<string, number>, sessionID: string) => ledger.get(sessionID) ?? 0
