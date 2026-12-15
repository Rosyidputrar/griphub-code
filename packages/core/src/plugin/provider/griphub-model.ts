/**
 * Pure catalog rules shared by the GripHub provider plugin and the catalog sync script.
 *
 * This module must stay free of Effect and other runtime services: `script/griphub/catalog.ts` imports it directly.
 */

import { Money } from "@opencode/schema/money"
import type { Model } from "../../model.js"

// 1 credit is Rp300. OpenCode prices in USD per million tokens, so credits per million become USD per million.
const idrPerCredit = 300
const defaultUSDIDR = 16_500
const healthySuccessRate = 90

/**
 * Health is judged field by field and every field the portal omits fails open. The status and stock endpoints change
 * shape independently, so one missing counter must never reroute all traffic away from a working model.
 */
export function modelHealthy(
  state:
    | {
        readonly state?: string | null
        readonly successRate?: number | null
        readonly recentSuccessRate?: number | null
      }
    | undefined,
  rate: { readonly stockStatus?: string | null } | undefined,
) {
  if (state?.state != null && state.state !== "up" && state.state !== "degraded") return false
  const success = state?.recentSuccessRate ?? state?.successRate
  if (typeof success === "number" && Number.isFinite(success) && success < healthySuccessRate) return false
  return rate?.stockStatus == null || rate.stockStatus === "available"
}

function usdIDR() {
  const value = Number(process.env.GRIPHUB_USD_IDR)
  return Number.isFinite(value) && value > 0 ? value : defaultUSDIDR
}

// One credits-per-million rate as an estimated USD-per-million price. Rounding drops the float noise of the conversion.
export function price(credits: number | null | undefined): Model.Info["cost"][number] | undefined {
  if (typeof credits !== "number" || credits < 0) return undefined
  const usd = Money.USDPerMillionTokens.make(Math.round((credits * idrPerCredit * 1e6) / usdIDR()) / 1e6)
  // The portal bills every reported counter (input, output, reasoning, cache read, cache write) at this same rate.
  // Pricing cache at zero would make the footer estimate far below the portal invoice.
  return {
    input: usd,
    output: usd,
    cache: {
      read: usd,
      write: usd,
    },
  }
}

/** The catalog fields a retry decision needs; the provider's discovered model fits this shape. */
export type RetryModel = { readonly creditsPerMillion?: number | null }

/** The account fields a retry decision needs. `balanceAt` is 0 when the balance was never read live. */
export type RetryUsage = { readonly balance?: number | null; readonly balanceAt?: number }

/** How many times one key may schedule a retry, and how long to wait before each. */
export const RETRY_DELAYS_MS = [5_000, 20_000] as const

export type CatalogRetryState = {
  /** Retries already scheduled for this key. */
  readonly attempts: number
  /** A scheduled retry has not run yet, so no second one may be added. */
  readonly pending: boolean
}

export type CatalogRetryPlan =
  | { readonly type: "skip" }
  | { readonly type: "schedule"; readonly delay: number; readonly attempts: number }

/**
 * A key that was just connected can reach the model list before the portal has priced it, so the cold catalog arrives
 * as the unpriced model-status fallback and the balance is still null. This is a transient state worth a short retry.
 * A mostly priced catalog with a live balance is healthy and must not schedule anything. Without a key there is
 * nothing to load, and without a catalog the caller has not discovered anything to improve.
 */
export function catalogNeedsRetry(
  models: readonly RetryModel[] | undefined,
  usage: RetryUsage | undefined,
  hasKey = true,
): boolean {
  if (!hasKey || !models || models.length === 0) return false
  const unpriced = models.filter(
    (model) => typeof model.creditsPerMillion !== "number" || !Number.isFinite(model.creditsPerMillion),
  ).length
  // A single free or exotic model is normal; a catalog where most entries carry no rate is the fallback answer.
  if (unpriced > 0 && unpriced * 2 >= models.length) return true
  if (!usage) return true
  if (typeof usage.balance !== "number" || !Number.isFinite(usage.balance)) return true
  // A restored balance may display, but until the portal answers live the account is not fully loaded.
  return typeof usage.balanceAt !== "number" || usage.balanceAt <= 0
}

/**
 * Decides whether to schedule the next retry for one key. The caller stores `attempts`/`pending` per key hash and
 * sets `pending` to false when the retry runs, which bounds a poor portal to the two delays above.
 */
export function catalogRetryPlan(input: {
  readonly needsRetry: boolean
  readonly state: CatalogRetryState | undefined
}): CatalogRetryPlan {
  const attempts = input.state?.attempts ?? 0
  if (!input.needsRetry || input.state?.pending || attempts >= RETRY_DELAYS_MS.length) return { type: "skip" }
  return { type: "schedule", delay: RETRY_DELAYS_MS[attempts]!, attempts: attempts + 1 }
}
