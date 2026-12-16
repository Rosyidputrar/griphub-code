import { afterEach, expect, test } from "bun:test"
import {
  formatDiscount,
  formatFloor,
  formatModelPrice,
  formatRupiahPerMillion,
  modelBadges,
  modelSearchWords,
} from "../src/component/model-options"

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
  expect(formatModelPrice(model(0), { creditsPerMillion: 0, floorCredits: null })).toBe("Gratis")
  expect(formatModelPrice(model(0))).toBe("Gratis")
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

const capable = (input = ["text"], output = ["text"], tools = true, cost: number[] = [1]) => ({
  capabilities: { input, output, tools },
  cost: cost.map((value) => ({ input: value, output: value, cache: { read: 0, write: 0 } })),
})

test("a discount fraction becomes a percent badge", () => {
  expect(formatDiscount(0.03)).toBe("diskon 3%")
  expect(formatDiscount(0.035)).toBe("diskon 3,5%")
})

test("badges keep the priority down, diskon, vision, tools, image", () => {
  expect(modelBadges({ model: capable(["text", "image"], ["image"]), healthy: false, discountRate: 0.03 })).toEqual([
    "down",
    "diskon 3%",
    "vision",
    "tools",
    "image",
  ])
  expect(modelBadges({ model: capable(), healthy: true, discountRate: 0 })).toEqual(["tools"])
  expect(modelBadges({ model: capable(["text"], ["image"], false) })).toEqual(["image"])
  // A snapshot that does not know the model's health leaves the down badge out instead of guessing.
  expect(modelBadges({ model: capable(["text"]), discountRate: null })).toEqual(["tools"])
})

test("search words name the badges and their Indonesian synonyms", () => {
  const words = modelSearchWords({
    model: capable(["text", "image"], ["image"]),
    healthy: false,
    discountRate: 0.03,
  })
  for (const word of ["down", "diskon", "vision", "gambar", "image", "tools", "murah"])
    expect(words.split(" ")).toContain(word)

  const free = modelSearchWords({ model: capable(["text"], ["text"]), creditsPerMillion: 0 })
  expect(free).toContain("gratis")
  expect(free).toContain("murah")
  // A paid model without a discount is neither cheap nor free.
  expect(modelSearchWords({ model: capable(["text"], ["text"]), creditsPerMillion: 4 })).not.toContain("murah")
})
