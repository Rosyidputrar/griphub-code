import { describe, expect, test } from "bun:test"
import {
  catalogIncomplete,
  chooseCatalog,
  type CatalogModel,
} from "@opencode/core/plugin/provider/griphub-model"

const cost = { input: 0.0001, output: 0.0001, cache: { read: 0.0001, write: 0.0001 } }

const priced: CatalogModel[] = [
  {
    id: "glm-5.4",
    context: 1_000_000,
    output: 131_072,
    creditsPerMillion: 4,
    floorCredits: 12,
    cost,
    healthy: true,
  },
]

// The status endpoint returns names (and health) only: no context, output, price or floor.
const fallback: CatalogModel[] = [{ id: "glm-5.4", healthy: true }]

describe("griphub catalog choice", () => {
  test("keeps the priced catalog when a transient status fallback arrives", () => {
    const models = chooseCatalog(priced, fallback, "status")
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: "glm-5.4",
      context: 1_000_000,
      output: 131_072,
      creditsPerMillion: 4,
      floorCredits: 12,
      cost,
    })
  })

  test("allows the status fallback to refresh health without touching pricing", () => {
    const models = chooseCatalog(priced, [{ id: "glm-5.4", healthy: false }], "status")
    expect(models[0]).toMatchObject({ healthy: false, context: 1_000_000, creditsPerMillion: 4, floorCredits: 12 })
  })

  test("prefers a real list over the previous catalog", () => {
    const listed: CatalogModel[] = [
      {
        id: "glm-5.4",
        context: 200_000,
        output: 64_000,
        creditsPerMillion: 2,
        floorCredits: 6,
        cost,
        healthy: true,
      },
    ]
    expect(chooseCatalog(priced, listed, "list")[0]).toMatchObject({
      context: 200_000,
      output: 64_000,
      creditsPerMillion: 2,
      floorCredits: 6,
    })
  })

  test("uses the status fallback on a cold start so the provider is not empty", () => {
    expect(chooseCatalog(undefined, fallback, "status")).toEqual(fallback)
  })

  test("merges a partial list so a model without a rate keeps its previous pricing and limits", () => {
    const previous: CatalogModel[] = [
      { id: "glm-5.4", context: 1_000_000, output: 131_072, creditsPerMillion: 4, floorCredits: 12, cost },
      { id: "kimi-k3", context: 500_000, output: 65_536, creditsPerMillion: 3, floorCredits: 9, cost },
    ]
    const incomplete: CatalogModel[] = [
      // This model is priced by the new list, but the list omits its floor.
      { id: "glm-5.4", context: 200_000, creditsPerMillion: 2 },
      // This model arrived without any rate or context in the list.
      { id: "kimi-k3" },
    ]
    const models = chooseCatalog(previous, incomplete, "list")
    expect(models[0]).toMatchObject({
      context: 200_000,
      output: 131_072,
      creditsPerMillion: 2,
      floorCredits: 12,
      cost,
    })
    expect(models[1]).toMatchObject({
      context: 500_000,
      output: 65_536,
      creditsPerMillion: 3,
      floorCredits: 9,
      cost,
    })
  })
})

describe("griphub provisional catalog", () => {
  const live = { balance: 45.64, balanceAt: Date.parse("2026-12-15T02:00:00.000Z") }
  const models = [{ id: "glm-5.4", creditsPerMillion: 4 }]

  test("a status fallback stays provisional even when the kept models are priced and the balance is live", () => {
    expect(catalogIncomplete("status", models, live)).toBe(true)
  })

  test("a priced list with a live balance is final", () => {
    expect(catalogIncomplete("list", models, live)).toBe(false)
  })

  test("without a key there is nothing to retry", () => {
    expect(catalogIncomplete("status", models, live, false)).toBe(false)
  })

  test("an empty catalog with a key is incomplete and without one is skipped", () => {
    expect(catalogIncomplete("list", [], undefined, true)).toBe(true)
    expect(catalogIncomplete(undefined, [], undefined, true)).toBe(true)
    expect(catalogIncomplete("list", [], undefined, false)).toBe(false)
  })
})
