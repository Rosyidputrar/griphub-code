import { expect, test } from "bun:test"
import { usdIDR } from "../../src/util/griphub-rate"

test("a missing or unusable rate falls back to Rp16.500 per USD", () => {
  for (const value of [undefined, "", "abc", "-5", "0"]) expect(usdIDR({ GRIPHUB_USD_IDR: value })).toBe(16_500)
})

test("a positive rate is used as given", () => {
  expect(usdIDR({ GRIPHUB_USD_IDR: "20000" })).toBe(20_000)
  expect(usdIDR({ GRIPHUB_USD_IDR: "16500" })).toBe(16_500)
})
