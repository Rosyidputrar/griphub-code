// Run from this directory: `cd script/griphub && bun test sync.test.ts`.
// The repository root bunfig.toml restricts test discovery to ./do-not-run-tests-from-root.
import { describe, expect, test } from "bun:test"
import { chmod, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parse } from "jsonc-parser"
import { modelHealthy, price } from "../../packages/core/src/plugin/provider/griphub"
import {
  buildProvider,
  httpError,
  requireBase,
  updateConfig,
  writeConfigFile,
  type Catalog,
  type Health,
  type Portal,
} from "./catalog"

const catalog: Catalog["data"] = [
  {
    id: "healthy",
    name: "Healthy",
    capabilities: { contextWindow: 200_000, maxOutput: 32_000, tools: true, vision: true, reasoning: true },
  },
  { id: "degraded", name: "Degraded", context_length: 64_000, max_completion_tokens: 4_096 },
  { id: "image", capabilities: { imageOutput: true }, pricing: { unit: "credits_per_image", credits: 6 } },
  { id: "bare" },
]
const rates: Portal["pricing"]["rates"] = [
  { target: "healthy", creditsPerMillion: 4, stockStatus: "available", targetType: "combo" },
  { target: "degraded", creditsPerMillion: 2, stockStatus: "available", targetType: "combo" },
  { target: "image", creditsPerMillion: 100, stockStatus: "available", targetType: "image" },
]
const health: Health["models"] = [
  { model: "healthy", state: "up", successRate: 95 },
  { model: "degraded", state: "down", successRate: 20 },
]

function fixture() {
  return buildProvider(catalog, rates, health, "https://griphubrouter.web.id")
}

describe("griphub catalog transform", () => {
  test("keeps an unhealthy model enabled instead of writing disabled", () => {
    const { provider, unhealthy } = fixture()
    expect(unhealthy).toEqual(["degraded"])
    expect(provider.models.degraded).toBeDefined()
    expect("disabled" in provider.models.degraded!).toBe(false)
    expect(Object.values(provider.models).some((model) => "disabled" in model)).toBe(false)
  })

  test("includes non-combo image models with image capabilities and no token cost", () => {
    const { provider } = fixture()
    const image = provider.models.image!
    expect(image.type).toBe("image")
    expect(image.capabilities.output).toEqual(["image"])
    expect(image.cost).toBeUndefined()
    expect(provider.models.bare).toBeDefined()
  })

  test("does not invent context or output defaults", () => {
    const { provider } = fixture()
    expect(provider.models.healthy!.limit).toEqual({ context: 200_000, output: 32_000 })
    expect(provider.models.degraded!.limit).toEqual({ context: 64_000, output: 4_096 })
    expect("limit" in provider.models.bare!).toBe(false)
    expect(provider.models.image!.limit).toBeUndefined()
  })

  test("prices input, output, and cache at the same portal rate", () => {
    const { provider } = fixture()
    const cost = provider.models.healthy!.cost!
    expect(cost).toEqual(price(4))
    expect(cost.cache!.read).toEqual(cost.input)
    expect(cost.cache!.write).toEqual(cost.input)
    expect(cost.cache!.read).toEqual(cost.output)
    expect(provider.models.degraded!.cost).toEqual(price(2))
  })

  test("matches the plugin's health and price helpers for the same fixture", () => {
    const rate = new Map(rates.map((item) => [item.target, item]))
    const state = new Map(health.map((item) => [item.model, item]))
    const { provider, unhealthy } = fixture()
    expect(unhealthy).toEqual(
      catalog
        .filter((item) => !modelHealthy(state.get(item.id), rate.get(item.id)))
        .map((item) => item.id),
    )
    for (const item of catalog) {
      if (provider.models[item.id]!.type === "image") {
        expect(provider.models[item.id]!.cost).toBeUndefined()
        continue
      }
      expect(provider.models[item.id]!.cost).toEqual(
        price(rate.get(item.id)?.creditsPerMillion ?? item.pricing?.credits),
      )
    }
  })
})

describe("griphub config writer", () => {
  test("updates only the griphub provider and keeps JSONC comments and other keys", () => {
    const before = `{
  // keep this comment
  "$schema": "https://opencode.ai/config.json",
  /* keep this block comment */
  "theme": "griphub",
  "model": "other/model",
  "small_model": "other/small",
  "providers": {
    // keep the sibling provider
    "other": { "name": "Other" }
  }
}
`
    const { provider } = fixture()
    const after = updateConfig(before, provider)

    expect(after).toContain("// keep this comment")
    expect(after).toContain("/* keep this block comment */")
    expect(after).toContain("// keep the sibling provider")

    const config = parse(after)
    expect(config.$schema).toBe("https://opencode.ai/config.json")
    expect(config.theme).toBe("griphub")
    expect(config.model).toBe("other/model")
    expect(config.small_model).toBe("other/small")
    expect(config.providers.other).toEqual({ name: "Other" })
    expect(Object.keys(config.providers.griphub.models)).toEqual(["healthy", "degraded", "image", "bare"])
  })

  test("creates a valid config with defaults when the file is absent", () => {
    const config = parse(updateConfig("", fixture().provider))
    expect(config.providers.griphub.name).toBe("GripHub")
    expect(config.model).toBe("griphub/glm-5.4")
    expect(config.small_model).toBe("griphub/deepseek-v4.1-flash")
  })

  test("writes atomically, leaves no temp file, and preserves the existing mode", async () => {
    const directory = await mkdtemp(join(tmpdir(), "griphub-config-"))
    const file = join(directory, "opencode.json")
    await writeFile(file, '{\n  // comment\n  "theme": "x"\n}\n')
    await chmod(file, 0o640)

    const { provider } = fixture()
    const content = updateConfig(await readFile(file, "utf8"), provider)
    await writeConfigFile(file, content)

    expect(await readFile(file, "utf8")).toBe(content)
    expect(await readdir(directory)).toEqual(["opencode.json"])
    expect((await stat(file)).mode & 0o777).toBe(0o640)
  })

  test("uses mode 0600 for a new config", async () => {
    const directory = await mkdtemp(join(tmpdir(), "griphub-config-"))
    const file = join(directory, "opencode.json")
    await writeConfigFile(file, updateConfig("", fixture().provider))

    expect(await readdir(directory)).toEqual(["opencode.json"])
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(parse(await readFile(file, "utf8")).providers.griphub.name).toBe("GripHub")
  })
})

describe("griphub sync endpoint", () => {
  test("defaults to https", () => {
    expect(requireBase(undefined)).toBe("https://griphubrouter.web.id")
    expect(requireBase("https://griphubrouter.web.id")).toBe("https://griphubrouter.web.id")
  })

  test("rejects plain http outside loopback before fetching", () => {
    expect(() => requireBase("http://griphubrouter.web.id")).toThrow(/https:\/\//)
    expect(() => requireBase("http://192.168.1.2:8787")).toThrow(/localhost/)
    expect(() => requireBase("http://localhost.evil.example")).toThrow(/localhost/)
    expect(() => requireBase("bukan url")).toThrow(/URL valid/)
  })

  test.each(["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"])(
    "allows plain http for the local test server %s",
    (base) => {
      expect(requireBase(base)).toBe(base)
    },
  )

  test("reports an error status without echoing the response body", () => {
    const response = new Response("secret", { status: 500, headers: { "content-type": "text/plain" } })
    const error = httpError("/v1/models", response)
    expect(error.message).toBe("/v1/models: HTTP 500 (text/plain)")
    expect(error.message).not.toContain("secret")
    expect(httpError("/v1/models", new Response(null, { status: 401 })).message).toBe("/v1/models: HTTP 401")
  })
})
