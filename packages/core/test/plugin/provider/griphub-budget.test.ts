import { describe, expect, test } from "bun:test"
import { allows, cost } from "@opencode/core/plugin/provider/griphub-budget"

const tokens = (input: number, output: number, read = 0, write = 0, reasoning = 0) => ({
  input,
  output,
  reasoning,
  cache: { read, write },
})

const rate = (creditsPerMillion: number | undefined, floorCredits: number | undefined) => ({
  creditsPerMillion,
  floorCredits,
})

describe("griphub budget", () => {
  test("charges the floor for a small glm-5.4 request", () => {
    expect(cost(tokens(5_000, 0), rate(4, 0.1))).toBe(0.1)
  })

  test("charges the floor for a large glm-5.3-flash request", () => {
    expect(cost(tokens(116_458, 79), rate(0.7, 0.1))).toBe(0.1)
  })

  test("includes cache reads and writes in the billed input", () => {
    expect(cost(tokens(67, 1, 6_464), rate(4, 0.1))).toBe(0.1)
    expect(cost(tokens(0, 0, 0, 6_532), rate(4, 0.1))).toBe(0.1)
  })

  test("uses volume pricing when it exceeds the floor", () => {
    expect(cost(tokens(200_000, 10_000), rate(4, 0))).toBe(0.84)
  })

  test("includes reasoning that output does not report", () => {
    expect(cost(tokens(200_000, 50_000, 0, 0, 50_000), rate(4, 0))).toBe(1.2)
  })

  test("charges nothing when the rate is unknown", () => {
    expect(cost(tokens(200_000, 50_000), rate(undefined, undefined))).toBe(0)
  })

  test("charges volume when the floor is unknown", () => {
    expect(cost(tokens(200_000, 50_000), rate(4, undefined))).toBe(1)
  })

  test("rounds credits to six decimals", () => {
    expect(cost(tokens(1_000_000, 0), rate(0.1234567, 0))).toBe(0.123457)
  })
})

describe("griphub budget gate", () => {
  test("blocks below half a credit", () => {
    expect(allows(0.49)).toBe(false)
  })

  test("allows half a credit or more", () => {
    expect(allows(0.5)).toBe(true)
  })

  test("blocks a negative balance", () => {
    expect(allows(-1)).toBe(false)
  })

  test("fails open when the balance is not a number", () => {
    expect(allows(Number.NaN)).toBe(true)
  })

  test("fails open when the balance is unknown", () => {
    expect(allows(undefined)).toBe(true)
  })
})
