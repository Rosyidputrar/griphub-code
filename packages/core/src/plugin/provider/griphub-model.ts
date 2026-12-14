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
