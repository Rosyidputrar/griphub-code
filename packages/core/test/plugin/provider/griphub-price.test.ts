import { describe, expect, test } from "bun:test"
import { price } from "@opencode/core/plugin/provider/griphub"
import { SessionUsage } from "@opencode/core/session/usage"
import { Money } from "@opencode/schema/money"

const usdIDR = () => {
  const value = Number(process.env.GRIPHUB_USD_IDR)
  return Number.isFinite(value) && value > 0 ? value : 16_500
}

describe("griphub price", () => {
  test("prices input, output, cache reads, and cache writes at the same rate", () => {
    const cost = price(4)
    expect(cost).toBeDefined()
    const usd = Math.round((4 * 300 * 1e6) / usdIDR()) / 1e6
    expect(Number(cost!.input)).toBe(usd)
    expect(Number(cost!.output)).toBe(usd)
    expect(Number(cost!.cache.read)).toBe(usd)
    expect(Number(cost!.cache.write)).toBe(usd)
  })

  test("prices a free model as zero instead of unknown", () => {
    expect(price(0)).toEqual({
      input: Money.USDPerMillionTokens.make(0),
      output: Money.USDPerMillionTokens.make(0),
      cache: {
        read: Money.USDPerMillionTokens.make(0),
        write: Money.USDPerMillionTokens.make(0),
      },
    })
  })

  test("rejects an unknown or negative rate", () => {
    expect(price(null)).toBeUndefined()
    expect(price(undefined)).toBeUndefined()
    expect(price(-1)).toBeUndefined()
  })

  test("charges cached tokens so the footer matches the portal invoice", () => {
    const cost = price(4)
    expect(cost).toBeDefined()
    const usd = SessionUsage.calculateCost([cost!], {
      input: 2_000,
      output: 1_000,
      reasoning: 0,
      cache: { read: 150_000, write: 0 },
    })
    // The portal invoices 153,000 billed tokens at 4 credits/million: 0.612 credits, or about Rp184.
    expect(Math.round(Number(usd) * usdIDR())).toBe(184)
  })

  test("honors GRIPHUB_USD_IDR", () => {
    const previous = process.env.GRIPHUB_USD_IDR
    process.env.GRIPHUB_USD_IDR = "20000"
    try {
      expect(Number(price(4)!.input)).toBe(0.06)
    } finally {
      if (previous === undefined) delete process.env.GRIPHUB_USD_IDR
      else process.env.GRIPHUB_USD_IDR = previous
    }
  })
})
