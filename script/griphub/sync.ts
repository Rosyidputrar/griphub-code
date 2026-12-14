#!/usr/bin/env bun
/**
 * Sinkronisasi katalog GripHub ke config opencode.
 *
 *   GRIPHUB_API_KEY=sk-... bun script/griphub/sync.ts --out /path/opencode.json
 *
 * Sumber kebenaran katalog adalah plugin di
 * packages/core/src/plugin/provider/griphub.ts: script ini hanya memantulkan hasil
 * fetch ke config. Jangan menambah aturan health, harga, limit, atau filter model
 * di sini; aturan itu ada di griphub-model.ts yang dipakai plugin dan `./catalog`.
 *
 * Config ditulis atomik dengan `jsonc-parser`, jadi komentar dan key lain tetap utuh.
 */

import { buildProvider, updateConfig, writeConfigFile, type Catalog, type Health, type Portal } from "./catalog"

const BASE = process.env.GRIPHUB_BASE ?? "https://griphubrouter.web.id"
const KEY = process.env.GRIPHUB_API_KEY
if (!KEY) throw new Error("GRIPHUB_API_KEY belum di-set")

const headers = { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }
const get = async (path: string) => {
  const response = await fetch(`${BASE}${path}`, { headers })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`)
  return response.json()
}

const args = process.argv.slice(2)
const outIndex = args.indexOf("--out")
const out = outIndex >= 0 ? args[outIndex + 1] : undefined

const [catalog, portal, health] = (await Promise.all([
  get("/v1/models"),
  get("/api/user-usage"),
  get("/api/portal/model-status?window=24h"),
])) as [Catalog, Portal, Health]

const { provider, unhealthy } = buildProvider(catalog.data, portal.pricing.rates, health.models, BASE)
const modelCount = Object.keys(provider.models).length

if (!out) {
  console.log(JSON.stringify({ providers: { griphub: provider } }, null, 2))
  process.exit(0)
}

const current = (await Bun.file(out).exists()) ? await Bun.file(out).text() : ""
await writeConfigFile(out, updateConfig(current, provider))
console.log(
  `wrote ${modelCount} models to ${out} · ${unhealthy.length} tidak sehat tetap enabled · saldo ${portal.quota.remaining.toFixed(2)} kredit`,
)
