const DEFAULT_USD_IDR = 16_500

/**
 * The exchange rate the provider plugin used to turn credits into USD: `GRIPHUB_USD_IDR`, or Rp16.500 per USD.
 * A missing, unparsable, zero, or negative value falls back to the default so costs never turn negative.
 */
export function usdIDR(env: Record<string, string | undefined> = process.env) {
  const value = Number(env.GRIPHUB_USD_IDR)
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_USD_IDR
}
