import { describe, expect, test } from "bun:test"
import { modelHealthy } from "@opencode/core/plugin/provider/griphub"

describe("griphub model health", () => {
  test("treats a model with no status and no stock as healthy", () => {
    expect(modelHealthy(undefined, undefined)).toBe(true)
  })

  test("does not default a missing success rate to zero", () => {
    expect(modelHealthy({}, {})).toBe(true)
    expect(modelHealthy({ state: "up" }, undefined)).toBe(true)
  })

  test("keeps a model with high success healthy", () => {
    expect(modelHealthy({ state: "up", successRate: 95 }, { stockStatus: "available" })).toBe(true)
  })

  test("marks a model with low success unhealthy", () => {
    expect(modelHealthy({ state: "up", successRate: 50 }, { stockStatus: "available" })).toBe(false)
  })

  test("prefers the recent success rate over the window success rate", () => {
    expect(modelHealthy({ state: "up", successRate: 50, recentSuccessRate: 95 }, undefined)).toBe(true)
  })

  test("keeps a degraded model healthy", () => {
    expect(modelHealthy({ state: "degraded", successRate: 95 }, undefined)).toBe(true)
  })

  test("marks a down model unhealthy", () => {
    expect(modelHealthy({ state: "down", successRate: 95 }, { stockStatus: "available" })).toBe(false)
  })

  test("marks out-of-stock unhealthy even when the model is up", () => {
    expect(modelHealthy({ state: "up", successRate: 95 }, { stockStatus: "out_of_stock" })).toBe(false)
  })

  test("treats a null stock status as healthy", () => {
    expect(modelHealthy({ state: "up", successRate: 95 }, { stockStatus: null })).toBe(true)
  })

  test("treats a model with no status entry as healthy even when out of stock is unreported", () => {
    expect(modelHealthy(undefined, { stockStatus: "available" })).toBe(true)
    expect(modelHealthy(undefined, { stockStatus: null })).toBe(true)
  })
})
