export * as GriphubChain from "./griphub-chain.js"

/** Fallback order for the main conversation. */
export const primary = ["glm-5.4", "kimi-k3", "glm-5.3", "glm-5.2", "qwen-4-max"] as const

/** Cheaper models tried after the primary chain when the portal is degraded. */
export const fast = ["deepseek-v4.1-flash", "glm-5.3-flashx", "glm-5.3-flash"] as const

/** Small jobs keep their model: rerouting them can cost more than the job itself. */
const utilityKinds = new Set(["title", "compaction", "generate"])

/** The catalog fields the chain reads. A missing `healthy` means the plugin has no health answer. */
export type Health = {
  readonly id: string
  readonly healthy?: boolean
}

export type Tier = "primary" | "fast"

/** Which fallback list a model belongs to. Unknown models belong to neither. */
export function tier(id: string): Tier | undefined {
  if ((fast as readonly string[]).includes(id)) return "fast"
  if ((primary as readonly string[]).includes(id)) return "primary"
  return undefined
}

/**
 * The requested model followed by the fallback chain, without duplicates. A fast request keeps trying cheap models
 * before a 10x primary one, and a primary request keeps trying primary models before a cheap one.
 */
export function chain(requested: string) {
  const requestedTier = tier(requested)
  const groups = requestedTier === "fast" ? [fast, primary] : [primary, fast]
  return [...new Set([...(requestedTier ? [requested] : []), ...groups.flat()])]
}

/**
 * Picks a healthy fallback for a degraded GripHub model. Returns the requested id when it is healthy, its health is
 * unknown, the request is a utility kind, or no healthy candidate is listed, so an incomplete catalog never replaces
 * the selection.
 */
export function resolve(requested: string, kind: string, models: readonly Health[]) {
  if (utilityKinds.has(kind)) return requested
  if (models.find((model) => model.id === requested)?.healthy !== false) return requested
  return chain(requested).find((id) => models.some((model) => model.id === id && model.healthy === true)) ?? requested
}
