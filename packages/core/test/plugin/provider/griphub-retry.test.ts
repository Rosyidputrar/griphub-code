import { describe, expect, test } from "bun:test"
import { catalogNeedsRetry, catalogRetryPlan, RETRY_DELAYS_MS } from "@opencode/core/plugin/provider/griphub-model"

const priced = [{ id: "glm-5.4", creditsPerMillion: 4 }, { id: "glm-5.3-flash", creditsPerMillion: 0 }]
const fallback = [{ id: "glm-5.4", creditsPerMillion: null }, { id: "glm-5.3-flash", creditsPerMillion: undefined }]
const live = { balance: 45.64, balanceAt: Date.parse("2026-12-15T02:00:00.000Z") }

describe("griphub catalog retry", () => {
  test("retries the unpriced model-status fallback even when the balance is live", () => {
    expect(catalogNeedsRetry(fallback, live, true)).toBe(true)
  })

  test("accepts a priced catalog with a live balance", () => {
    expect(catalogNeedsRetry(priced, live, true)).toBe(false)
  })

  test("retries a priced catalog while the balance is still null or unread", () => {
    expect(catalogNeedsRetry(priced, { balance: null, balanceAt: 0 }, true)).toBe(true)
    expect(catalogNeedsRetry(priced, { balance: 45.64, balanceAt: 0 }, true)).toBe(true)
    expect(catalogNeedsRetry(priced, undefined, true)).toBe(true)
  })

  test("never retries without a key or a discovered catalog", () => {
    expect(catalogNeedsRetry(fallback, live, false)).toBe(false)
    expect(catalogNeedsRetry(priced, live, false)).toBe(false)
    expect(catalogNeedsRetry(undefined, undefined, true)).toBe(false)
    // An empty answer with no key has nothing to load.
    expect(catalogNeedsRetry([], undefined, false)).toBe(false)
  })

  test("retries an empty catalog only while a key can load it", () => {
    expect(catalogNeedsRetry([], undefined, true)).toBe(true)
    expect(catalogNeedsRetry([], live, true)).toBe(true)
  })

  test("tolerates a few unpriced models in a mostly priced catalog", () => {
    expect(catalogNeedsRetry([...priced, ...priced, { creditsPerMillion: null }], live, true)).toBe(false)
  })

  test("still retries when most of the catalog has no rate", () => {
    expect(catalogNeedsRetry([...fallback, ...fallback, priced[0]!], live, true)).toBe(true)
  })
})

type State = { attempts: number; pending: boolean }

// The same two lines the plugin uses around catalogRetryPlan: remember the plan, then clear `pending` when it runs.
const plan = (retries: Map<string, State>, keyHash: string, needsRetry: boolean) => {
  const decision = catalogRetryPlan({ needsRetry, state: retries.get(keyHash) })
  if (decision.type === "skip") return undefined
  retries.set(keyHash, { attempts: decision.attempts, pending: true })
  return decision.delay
}

describe("griphub catalog retry schedule", () => {
  test("schedules one short retry and one late retry, never a third", () => {
    const retries = new Map<string, State>()
    expect(plan(retries, "key-a", true)).toBe(RETRY_DELAYS_MS[0])
    // While the first retry is pending a second one must not stack up for the same key.
    expect(plan(retries, "key-a", true)).toBeUndefined()
    retries.get("key-a")!.pending = false
    expect(plan(retries, "key-a", true)).toBe(RETRY_DELAYS_MS[1])
    retries.get("key-a")!.pending = false
    expect(plan(retries, "key-a", true)).toBeUndefined()
  })

  test("an empty catalog with a key gives up after the two bounded attempts", () => {
    const retries = new Map<string, State>()
    const needsRetry = catalogNeedsRetry([], undefined, true)
    expect(plan(retries, "key-a", needsRetry)).toBe(RETRY_DELAYS_MS[0])
    retries.get("key-a")!.pending = false
    expect(plan(retries, "key-a", needsRetry)).toBe(RETRY_DELAYS_MS[1])
    retries.get("key-a")!.pending = false
    expect(plan(retries, "key-a", needsRetry)).toBeUndefined()
  })

  test("does not schedule a retry for a rich catalog with a live balance", () => {
    const retries = new Map<string, State>()
    expect(plan(retries, "key-a", false)).toBeUndefined()
    expect(retries.has("key-a")).toBe(false)
  })

  test("a key's schedule never repeats after the catalog becomes rich", () => {
    const retries = new Map<string, State>()
    expect(plan(retries, "key-a", true)).toBe(RETRY_DELAYS_MS[0])
    retries.get("key-a")!.pending = false
    // The retry loaded a priced catalog and a live balance, so the follow-up check schedules nothing.
    expect(plan(retries, "key-a", false)).toBeUndefined()
    expect(retries.get("key-a")).toEqual({ attempts: 1, pending: false })
  })

  test("each key schedules independently and a logout reset forgets the old budget", () => {
    const retries = new Map<string, State>()
    expect(plan(retries, "key-a", true)).toBe(RETRY_DELAYS_MS[0])
    expect(plan(retries, "key-b", true)).toBe(RETRY_DELAYS_MS[0])
    retries.clear()
    expect(plan(retries, "key-a", true)).toBe(RETRY_DELAYS_MS[0])
  })
})
