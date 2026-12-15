import { afterEach, expect, test } from "bun:test"
import { formatFloor, formatModelPrice, formatRupiahPerMillion } from "../src/component/model-options"

// The provider plugin reads GRIPHUB_USD_IDR too, so every test restores whatever was there before.
const previous = process.env.GRIPHUB_USD_IDR
afterEach(() => {
  if (previous === undefined) return delete process.env.GRIPHUB_USD_IDR
  process.env.GRIPHUB_USD_IDR = previous
})

// Only the input price takes part in the footer; output is the same rate for griphub.
const model = (input: number) => ({ cost: [{ input }] })

test("a credit rate becomes rupiah per million tokens", () => {
  expect(formatModelPrice(model(0.06), { creditsPerMillion: 4, floorCredits: null })).toBe("Rp1.200/M")
  expect(formatModelPrice(model(0.06), { creditsPerMillion: 0.3, floorCredits: null })).toBe("Rp90/M")
  expect(formatRupiahPerMillion(1200)).toBe("Rp1.200/M")
})

test("a zero rate reads as free", () => {
  expect(formatModelPrice(model(0), { creditsPerMillion: 0, floorCredits: null })).toBe("Free")
  expect(formatModelPrice(model(0))).toBe("Free")
})

test("a floor is shown only when the snapshot reports one", () => {
  expect(formatFloor(0.01)).toBe("min Rp3")
  expect(formatModelPrice(model(0.06), { creditsPerMillion: 4, floorCredits: 0.01 })).toBe("Rp1.200/M · min Rp3")
  expect(formatModelPrice(model(0.06), { creditsPerMillion: 4, floorCredits: 0 })).toBe("Rp1.200/M")
  expect(formatModelPrice(model(0.06), { creditsPerMillion: 4, floorCredits: null })).toBe("Rp1.200/M")
})

test("an unrecognized model falls back to the USD cost at the configured rate", () => {
  process.env.GRIPHUB_USD_IDR = "16500"
  expect(formatModelPrice(model(0.06))).toBe("Rp990/M")
  process.env.GRIPHUB_USD_IDR = "20000"
  expect(formatModelPrice(model(0.06))).toBe("Rp1.200/M")
  process.env.GRIPHUB_USD_IDR = "not-a-rate"
  expect(formatModelPrice(model(0.06))).toBe("Rp990/M")
})

test("the snapshot credit rate wins over the rounded USD fallback", () => {
  process.env.GRIPHUB_USD_IDR = "20000"
  expect(formatModelPrice(model(0.1))).toBe("Rp2.000/M")
  expect(formatModelPrice(model(0.1), { creditsPerMillion: 4, floorCredits: null })).toBe("Rp1.200/M")
})

test("a negative or zero rate does not make prices negative", () => {
  process.env.GRIPHUB_USD_IDR = "-5"
  expect(formatModelPrice(model(0.06))).toBe("Rp990/M")
  process.env.GRIPHUB_USD_IDR = "0"
  expect(formatModelPrice(model(0.06))).toBe("Rp990/M")
})

test("a model without a cost or a quote shows no price", () => {
  expect(formatModelPrice({ cost: [] })).toBe("")
})
