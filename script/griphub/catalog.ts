/**
 * Transformasi katalog GripHub menjadi config provider opencode.
 *
 * Sumber kebenaran ada di plugin: `packages/core/src/plugin/provider/griphub.ts`.
 * Helper `modelHealthy` dan `price` berasal dari modul murni yang juga dipakai plugin
 * (`packages/core/src/plugin/provider/griphub-model.ts`), jadi script ini tidak punya
 * aturan health/harga sendiri. Di sini hanya ada pemetaan data katalog ke bentuk
 * config, plus penulisan config yang mempertahankan JSONC.
 */

import { open, rename, stat, unlink } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"
import { modelHealthy, price } from "../../packages/core/src/plugin/provider/griphub-model"

export type Catalog = {
  data: Array<{
    id: string
    name?: string | null
    capabilities?: {
      tools?: boolean | null
      vision?: boolean | null
      reasoning?: boolean | null
      imageOutput?: boolean | null
      contextWindow?: number | null
      maxOutput?: number | null
    } | null
    context_length?: number | null
    max_completion_tokens?: number | null
    pricing?: { unit?: string | null; credits?: number | null } | null
  }>
}

export type Portal = {
  pricing: {
    rates: Array<{
      target: string
      creditsPerMillion?: number | null
      floorCredits?: number | null
      stockStatus?: string | null
      targetType?: string | null
    }>
  }
  quota: { remaining: number }
}

export type Health = {
  models: Array<{
    model: string
    state?: string | null
    successRate?: number | null
    recentSuccessRate?: number | null
  }>
}

const defaultModel = "griphub/glm-5.4"
const defaultSmallModel = "griphub/deepseek-v4.1-flash"
const defaultBaseURL = "https://griphubrouter.web.id"
const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"])

/**
 * The API key rides on every request, so GripHub is only reached over TLS.
 * Plain HTTP stays available for a local test server and must not point anywhere else.
 */
export function requireBase(raw: string | undefined) {
  const value = raw ?? defaultBaseURL
  const url = URL.parse(value)
  if (!url) throw new Error(`GRIPHUB_BASE bukan URL valid: ${value}`)
  if (url.protocol === "https:" || (url.protocol === "http:" && loopbackHosts.has(url.hostname))) return value
  throw new Error(
    `GRIPHUB_BASE harus https://; http:// hanya diizinkan untuk localhost, 127.0.0.1, atau [::1]: ${value}`,
  )
}

/** An error body can echo internal state; keep only the status and content type. */
export function httpError(path: string, response: Response) {
  const type = response.headers.get("content-type")
  return new Error(`${path}: HTTP ${response.status}${type ? ` (${type})` : ""}`)
}

export type ModelConfig = {
  name: string
  limit?: { context?: number; output?: number }
  type?: string
  cost?: ReturnType<typeof price>
  capabilities: {
    tools: boolean
    input: string[]
    output: string[]
    reasoning?: { supported: true; effort: string[] }
  }
}

export function buildProvider(
  catalog: Catalog["data"],
  rates: Portal["pricing"]["rates"],
  health: Health["models"],
  baseURL: string,
) {
  const rateByTarget = new Map(rates.map((rate) => [rate.target, rate]))
  const stateByModel = new Map(health.map((state) => [state.model, state]))
  const models: Record<string, ModelConfig> = {}
  const unhealthy: string[] = []

  for (const item of catalog) {
    const capabilities = item.capabilities ?? {}
    const rate = rateByTarget.get(item.id)
    // Same rule as the plugin: an image model is priced per image, not per token.
    const image = capabilities.imageOutput === true || item.pricing?.unit === "credits_per_image"
    const cost = image ? undefined : price(rate?.creditsPerMillion ?? item.pricing?.credits)
    if (!modelHealthy(stateByModel.get(item.id), rate)) unhealthy.push(item.id)

    models[item.id] = {
      name: item.name ?? item.id,
      ...limit(capabilities.contextWindow ?? item.context_length, capabilities.maxOutput ?? item.max_completion_tokens),
      ...(image ? { type: "image" } : {}),
      ...(cost ? { cost } : {}),
      capabilities: {
        tools: capabilities.tools !== false,
        input: ["text", ...(capabilities.vision === true ? ["image"] : [])],
        output: [image ? "image" : "text"],
        ...(capabilities.reasoning === true
          ? { reasoning: { supported: true, effort: ["low", "auto", "high"] } }
          : {}),
      },
    }
  }

  return {
    provider: {
      name: "GripHub",
      package: "@opencode/ai/providers/openai-compatible",
      env: ["GRIPHUB_API_KEY"],
      settings: { baseURL: `${baseURL}/v1`, apiKey: "{env:GRIPHUB_API_KEY}" },
      compatibility: { maxTokensField: "max_tokens", reasoningField: "reasoning_content" },
      models,
    },
    unhealthy,
  }
}

function limit(context: number | null | undefined, output: number | null | undefined) {
  if (!context && !output) return {}
  return { limit: { ...(context ? { context } : {}), ...(output ? { output } : {}) } }
}

/**
 * Only `providers.griphub`, `model`, and `small_model` change. `modify` returns
 * edits for the targeted JSON path, so comments, formatting, and every other key
 * survive.
 */
export function updateConfig(text: string, provider: Record<string, unknown>) {
  const source = text.trim() === "" ? "{}\n" : text
  const errors: ParseError[] = []
  const root = parse(source, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0) throw new Error(`config bukan JSONC valid: offset ${errors[0]!.offset}`)
  if (root === undefined || root === null || typeof root !== "object" || Array.isArray(root))
    throw new Error("config harus berupa object JSON")

  const options = {
    formattingOptions: {
      insertSpaces: true,
      tabSize: 2,
      eol: source.includes("\r\n") ? "\r\n" : "\n",
    },
  }
  let next = applyEdits(source, modify(source, ["providers", "griphub"], provider, options))
  if (root.model == null) next = applyEdits(next, modify(next, ["model"], defaultModel, options))
  if (root.small_model == null) next = applyEdits(next, modify(next, ["small_model"], defaultSmallModel, options))
  return next.endsWith("\n") ? next : `${next}\n`
}

/** Write through a same-directory temp file so a crash never leaves a half-written config. */
export async function writeConfigFile(path: string, content: string) {
  const existing = await stat(path).then(
    (info) => info.mode & 0o777,
    () => undefined,
  )
  const mode = existing ?? 0o600
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`)
  const handle = await open(temp, "w", mode)
  try {
    await handle.writeFile(content, "utf8")
    await handle.sync()
    await handle.chmod(mode)
    await handle.close()
    await rename(temp, path)
  } catch (error) {
    await handle.close().catch(() => {})
    await unlink(temp).catch(() => {})
    throw error
  }
}
