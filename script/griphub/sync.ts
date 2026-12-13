#!/usr/bin/env bun
/**
 * Sinkronisasi katalog GripHub ke config opencode.
 *
 *   GRIPHUB_API_KEY=sk-... bun script/griphub/sync.ts --out /path/opencode.json
 *
 * Mengambil /v1/models (katalog), /api/user-usage (harga + saldo), dan
 * /api/portal/model-status (health), lalu menulis providers.griphub ke config.
 * Harga dikonversi dari kredit: 1 kredit = Rp300 (lihat 17-pricing-idr.md).
 */

const BASE = process.env.GRIPHUB_BASE ?? "https://griphubrouter.web.id"
const KEY = process.env.GRIPHUB_API_KEY
if (!KEY) throw new Error("GRIPHUB_API_KEY belum di-set")

/** 1 kredit = Rp300; kurs USD hanya untuk kolom cost opencode (USD/juta token). */
const IDR_PER_CREDIT = Number(process.env.GRIPHUB_IDR_PER_CREDIT ?? 300)
const IDR_PER_USD = Number(process.env.GRIPHUB_IDR_PER_USD ?? 16_500)
const usdPerMillion = (credits: number) => Number(((credits * IDR_PER_CREDIT) / IDR_PER_USD).toFixed(6))

const headers = { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }
const get = async (path: string) => {
  const response = await fetch(`${BASE}${path}`, { headers })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`)
  return response.json()
}

type Catalog = {
  data: Array<{
    id: string
    name?: string
    capabilities?: {
      tools?: boolean
      vision?: boolean
      reasoning?: boolean
      contextWindow?: number
      maxOutput?: number
    }
    context_length?: number
    max_completion_tokens?: number
    pricing?: { credits?: number }
  }>
}
type Portal = {
  pricing: { rates: Array<{ target: string; creditsPerMillion: number; floorCredits: number | null; stockStatus: string; targetType: string }> }
  quota: { remaining: number }
  account: { creditsBalance: number }
}
type Health = { models: Array<{ model: string; state: string; successRate: number | null; recentSuccessRate: number | null; errors?: unknown[] }> }

const args = process.argv.slice(2)
const outIndex = args.indexOf("--out")
const out = outIndex >= 0 ? args[outIndex + 1] : undefined

const [catalog, portal, health] = await Promise.all([
  get("/v1/models") as Promise<Catalog>,
  get("/api/user-usage") as Promise<Portal>,
  get("/api/portal/model-status?window=24h") as Promise<Health>,
])

const rates = new Map(portal.pricing.rates.map((rate) => [rate.target, rate]))
const states = new Map(health.models.map((model) => [model.model, model]))

const models: Record<string, unknown> = {}
for (const model of catalog.data) {
  const rate = rates.get(model.id)
  if (!rate) continue
  if (rate.targetType !== "combo") continue

  const state = states.get(model.id)
  const healthy = state?.state === "up" && (state.recentSuccessRate ?? state.successRate ?? 0) >= 90
  const available = rate.stockStatus === "available"
  const tools = model.capabilities?.tools !== false
  const input = model.capabilities?.vision ? ["text", "image"] : ["text"]

  models[model.id] = {
    name: model.name ?? model.id,
    limit: {
      context: model.capabilities?.contextWindow ?? model.context_length ?? 128_000,
      output: model.capabilities?.maxOutput ?? model.max_completion_tokens ?? 8_192,
    },
    cost: {
      input: usdPerMillion(rate.creditsPerMillion),
      output: usdPerMillion(rate.creditsPerMillion),
      cache: {
        read: usdPerMillion(rate.creditsPerMillion),
        write: usdPerMillion(rate.creditsPerMillion),
      },
    },
    capabilities: {
      tools,
      input,
      output: ["text"],
      ...(model.capabilities?.reasoning
        ? { reasoning: { supported: true, effort: ["low", "auto", "high"] } }
        : {}),
    },
    ...(healthy && available ? {} : { disabled: true }),
  }
}

const provider = {
  name: "GripHubRouter",
  package: "@opencode/ai/providers/openai-compatible",
  env: ["GRIPHUB_API_KEY"],
  settings: { baseURL: `${BASE}/v1`, apiKey: "{env:GRIPHUB_API_KEY}" },
  compatibility: { maxTokensField: "max_tokens", reasoningField: "reasoning_content" },
  models,
}

if (!out) {
  console.log(JSON.stringify({ providers: { griphub: provider } }, null, 2))
  process.exit(0)
}

const file = Bun.file(out)
const current = (await file.exists()) ? await file.json() : {}
const next = {
  ...current,
  providers: { ...(current.providers ?? {}), griphub: provider },
  model: current.model ?? "griphub/glm-5.4",
  small_model: current.small_model ?? "griphub/deepseek-v4.1-flash",
}
await Bun.write(out, JSON.stringify(next, null, 2) + "\n")
console.log(
  `wrote ${Object.keys(models).length} models to ${out} · saldo ${portal.quota.remaining.toFixed(2)} kredit`,
)
