import { expect, test } from "bun:test"
import { InputRenderable } from "@opentui/core"
import { ManualClock } from "@opentui/core/testing"
import type { ModelInfo } from "@opencode/client"
import { Global } from "@opencode/util/global"
import { DialogModel, openAfterSignIn } from "../../src/component/dialog-model"
import type { Snapshot } from "../../src/griphub-usage"
import { Locale } from "../../src/util/locale"
import { model, renderLocal } from "../fixture/local"
import { tmpdir } from "../fixture/fixture"
import { directory, json } from "../fixture/tui-client"
import { until } from "../fixture/turn"

test("lists models of a provider declared only in config", async () => {
  await using setup = await renderLocal({
    config: { experimental: { "new-designs": true } },
    models: [
      {
        ...model("free"),
        providerID: "opencode",
        name: "Free Model",
        cost: [freeCost],
      },
      { ...model("local"), providerID: "ollama", name: "Local Model" },
    ],
    fetch: (url) => {
      if (url.pathname === "/api/integration")
        return json({
          location: { directory },
          data: [
            {
              id: "ollama",
              name: "Ollama",
              methods: [{ type: "key" }],
              connections: [],
            },
          ],
        })
      if (url.pathname === "/api/provider")
        return json({
          location: { directory },
          data: [
            {
              id: "opencode",
              name: "OpenCode",
              activation: "auto",
              package: "opencode",
            },
            {
              id: "ollama",
              name: "Ollama",
              activation: "enabled",
              package: "openai-compatible",
            },
          ],
        })
    },
  })
  setup.dialog.replace(() => <DialogModel />)
  await setup.renderOnce()
  const frame = setup.captureCharFrame()
  expect(frame).not.toContain("Model gratis")
  expect(frame).toContain("Local Model")
})

test("opens the free models list without a connection or a configured provider", async () => {
  await using setup = await renderLocal({
    config: { experimental: { "new-designs": true } },
    models: [
      {
        ...model("free"),
        providerID: "opencode",
        name: "Free Model",
        cost: [freeCost],
      },
    ],
    fetch: (url) => {
      if (url.pathname === "/api/provider")
        return json({
          location: { directory },
          data: [
            {
              id: "opencode",
              name: "OpenCode",
              activation: "auto",
              package: "opencode",
            },
          ],
        })
    },
  })
  setup.dialog.replace(() => <DialogModel />)
  await setup.renderOnce()
  const frame = setup.captureCharFrame()
  expect(frame).toContain("Model gratis")
  // Without a GripHub connection there is nothing to replace the free catalog, so its rows must still be listed.
  expect(frame).toContain("Free Model")
})

test("offers connecting GripHub when the free picker has no models", async () => {
  await using setup = await renderLocal({
    config: { experimental: { "new-designs": true } },
    models: [],
    fetch: (url) => {
      if (url.pathname !== "/api/provider") return
      return json({
        location: { directory },
        data: [{ id: "opencode", name: "OpenCode", activation: "auto", package: "opencode" }],
      })
    },
  })
  setup.dialog.replace(() => <DialogModel />)
  await setup.renderOnce()
  const frame = setup.captureCharFrame()
  expect(frame).toContain("Hubungkan GripHub")
  expect(frame).toContain("/connect")
  expect(frame).toContain("Belum ada model gratis")
  expect(frame).not.toContain("Aktif (disembunyikan dari daftar)")
  expect(frame).not.toContain("Tidak ada item")
})

test.each([
  { newDesigns: true, griphub: false },
  { newDesigns: true, griphub: true },
  { newDesigns: false, griphub: true },
])(
  "hides OpenCode's free models only when GripHub is connected (new designs: $newDesigns, GripHub: $griphub)",
  async ({ newDesigns, griphub }) => {
    await withFreeModels(undefined, async () => {
      await using setup = await renderLocal({
        config: { experimental: { "new-designs": newDesigns } },
        models: [
          { ...model("free"), providerID: "opencode", name: "Free Model", cost: [freeCost] },
          ...(griphub ? [{ ...model("paid"), providerID: "deepseek", name: "Paid Model" }] : []),
        ],
        fetch: (url) => {
          if (url.pathname === "/api/integration")
            return json({
              location: { directory },
              data: griphub
                ? [
                    {
                      id: "griphub",
                      name: "GripHub",
                      methods: [{ type: "key", label: "API key" }],
                      connections: [{ type: "credential", id: "cred_gh", label: "GripHub", active: true }],
                    },
                  ]
                : [],
            })
          if (url.pathname !== "/api/provider") return
          return json({
            location: { directory },
            data: [
              { id: "opencode", name: "OpenCode", activation: "auto", package: "opencode" },
              ...(griphub
                ? [{ id: "griphub", name: "GripHub", activation: "enabled", package: "griphub" }]
                : []),
            ],
          })
        },
      })
      if (griphub) setup.local.model.set({ providerID: "deepseek", modelID: "paid" })
      setup.dialog.replace(() => <DialogModel />)
      await setup.renderOnce()
      const frame = setup.captureCharFrame()
      if (griphub) {
        expect(frame).not.toContain("Free Model")
        expect(frame).toContain("Paid Model")
      } else {
        expect(frame).toContain("Free Model")
      }
    })
  },
)

test("keeps the active free model visible when GripHub hides the free list", async () => {
  await withFreeModels(undefined, async () => {
    await using setup = await renderLocal({
      config: { experimental: { "new-designs": true } },
      models: [
        { ...model("free"), providerID: "opencode", name: "Free Model", cost: [freeCost] },
        { ...model("paid"), providerID: "deepseek", name: "Paid Model" },
      ],
      fetch: (url) => {
        if (url.pathname === "/api/integration")
          return json({
            location: { directory },
            data: [
              {
                id: "griphub",
                name: "GripHub",
                methods: [{ type: "key", label: "API key" }],
                connections: [{ type: "credential", id: "cred_gh", label: "GripHub", active: true }],
              },
            ],
          })
        if (url.pathname !== "/api/provider") return
        return json({
          location: { directory },
          data: [
            { id: "opencode", name: "OpenCode", activation: "auto", package: "opencode" },
            { id: "griphub", name: "GripHub", activation: "enabled", package: "griphub" },
          ],
        })
      },
    })
    setup.local.model.set({ providerID: "opencode", modelID: "free" })
    setup.dialog.replace(() => <DialogModel />)
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Free Model")
    expect(frame).toContain("Aktif (disembunyikan dari daftar)")
    expect(frame).not.toContain("Tidak ada item")
  })
})

test("waits for GripHub's catalog after connect instead of saying the list is empty", async () => {
  await using setup = await renderLocal({
    config: { experimental: { "new-designs": true } },
    models: [],
    fetch: (url) => {
      if (url.pathname === "/api/integration")
        return json({
          location: { directory },
          data: [
            {
              id: "griphub",
              name: "GripHub",
              methods: [{ type: "key", label: "API key" }],
              connections: [{ type: "credential", id: "cred_gh", label: "GripHub", active: true }],
            },
          ],
        })
      if (url.pathname === "/api/provider")
        return json({ location: { directory }, data: [griphubProvider] })
    },
  })
  setup.dialog.replace(() => <DialogModel integrationID="griphub" />)
  await setup.renderOnce()
  const frame = setup.captureCharFrame()
  expect(frame).toContain("Menunggu katalog GripHub…")
  expect(frame).toContain("Coba lagi")
  expect(frame).toContain("Kembali ke /connect")
  expect(frame).toContain("Katalog GripHub belum tersedia")
  expect(frame).not.toContain("Tidak ada item")
})

test("shows OpenCode's free models when GRIPHUB_SHOW_FREE_MODELS opts them in", async () => {
  await withFreeModels("1", async () => {
    await using setup = await renderLocal({
      config: { experimental: { "new-designs": true } },
      models: [
        { ...model("free"), providerID: "opencode", name: "Free Model", cost: [freeCost] },
        { ...model("paid"), providerID: "deepseek", name: "Paid Model" },
      ],
      fetch: (url) => {
        if (url.pathname === "/api/integration")
          return json({
            location: { directory },
            data: [
              {
                id: "griphub",
                name: "GripHub",
                methods: [{ type: "key", label: "API key" }],
                connections: [{ type: "credential", id: "cred_gh", label: "GripHub", active: true }],
              },
            ],
          })
        if (url.pathname !== "/api/provider") return
        return json({
          location: { directory },
          data: [
            { id: "opencode", name: "OpenCode", activation: "auto", package: "opencode" },
            { id: "griphub", name: "GripHub", activation: "enabled", package: "griphub" },
          ],
        })
      },
    })
    setup.local.model.set({ providerID: "deepseek", modelID: "paid" })
    setup.dialog.replace(() => <DialogModel />)
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Free Model")
  })
})

test("checks the connection in the session location instead of the launch directory", async () => {
  const sessionDirectory = `${directory}/session`
  await using setup = await renderLocal({
    config: { experimental: { "new-designs": true } },
    fetch: (url) => {
      const location = { directory: url.searchParams.get("location[directory]") ?? directory }
      const inSession = location.directory === sessionDirectory
      if (url.pathname === "/api/model")
        return json({
          location,
          data: [
            { ...model("free"), providerID: "opencode", name: "Free Model", cost: [freeCost] },
            ...(inSession ? [{ ...model("paid"), providerID: "deepseek", name: "Paid Model" }] : []),
          ],
        })
      if (url.pathname === "/api/integration")
        return json({
          location,
          data: inSession
            ? [
                {
                  id: "deepseek",
                  name: "DeepSeek",
                  methods: [{ type: "key" }],
                  connections: [{ type: "credential", id: "cred_1", label: "Key", active: true }],
                },
              ]
            : [],
        })
      if (url.pathname === "/api/provider")
        return json({
          location,
          data: [
            { id: "opencode", name: "OpenCode", activation: "auto", package: "opencode" },
            ...(inSession
              ? [
                  {
                    id: "deepseek",
                    name: "DeepSeek",
                    integrationID: "deepseek",
                    activation: "enabled",
                    package: "deepseek",
                  },
                ]
              : []),
          ],
        })
    },
  })
  setup.location.set({ directory: sessionDirectory })
  await setup.data.location.sync({ directory: sessionDirectory })
  setup.dialog.replace(() => <DialogModel />)
  await setup.renderOnce()
  const frame = setup.captureCharFrame()
  expect(frame).not.toContain("Model gratis")
  expect(frame).toContain("Paid Model")
})

test("lists every provider of the integration just connected", async () => {
  await using setup = await renderLocal({
    config: { experimental: { "new-designs": true } },
    models: [
      { ...model("zen"), providerID: "opencode", name: "Zen Model" },
      { ...model("go"), providerID: "opencode-go", name: "Go Model" },
      { ...model("local"), providerID: "ollama", name: "Local Model" },
    ],
    fetch: (url) => {
      if (url.pathname === "/api/integration")
        return json({
          location: { directory },
          data: [
            {
              id: "opencode",
              name: "OpenCode",
              methods: [{ type: "oauth", label: "OpenCode account" }],
              connections: [{ type: "credential", id: "cred_1", label: "Personal", active: true }],
            },
          ],
        })
      if (url.pathname === "/api/provider")
        return json({
          location: { directory },
          data: [
            {
              id: "opencode",
              name: "Personal / OpenCode",
              integrationID: "opencode",
              activation: "enabled",
              package: "opencode",
            },
            {
              id: "opencode-go",
              name: "OpenCode Go",
              integrationID: "opencode",
              activation: "enabled",
              package: "opencode",
            },
            { id: "ollama", name: "Ollama", activation: "enabled", package: "openai-compatible" },
          ],
        })
    },
  })
  setup.dialog.replace(() => <DialogModel integrationID="opencode" />)
  await setup.renderOnce()
  const frame = setup.captureCharFrame()
  expect(frame).toContain("Zen Model")
  expect(frame).toContain("Go Model")
  expect(frame).not.toContain("Local Model")
})

test.each([true, false])(
  "says the models are loading right after a sign-in until the provider discovers them (new designs: %p)",
  async (newDesigns) => {
    const discovered = { value: false }
    await using setup = await renderLocal({
      config: { experimental: { "new-designs": newDesigns } },
      fetch: (url) => {
        if (url.pathname === "/api/model")
          return json({
            location: { directory },
            data: discovered.value ? [{ ...model("proxy-model"), providerID: "litellm", name: "Proxy Model" }] : [],
          })
        if (url.pathname === "/api/integration") return json({ location: { directory }, data: [litellm] })
        if (url.pathname === "/api/provider") return json({ location: { directory }, data: [litellmProvider] })
      },
    })
    setup.dialog.replace(() => <DialogModel integrationID="litellm" />)
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Memuat model…")
    expect(setup.captureCharFrame()).not.toContain("Tidak ada item")

    discovered.value = true
    setup.events.emit({ id: "evt_model", created: 0, type: "model.updated", data: {}, location: { directory } })
    await until(async () => {
      await setup.renderOnce()
      return setup.captureCharFrame().includes("Proxy Model")
    })
    expect(setup.captureCharFrame()).not.toContain("Memuat model…")
  },
)

test("says the list is empty when the provider discovers no models in time", async () => {
  const clock = new ManualClock()
  await using setup = await renderLocal({
    clock,
    models: [],
    fetch: (url) => {
      if (url.pathname === "/api/integration") return json({ location: { directory }, data: [litellm] })
      if (url.pathname === "/api/provider") return json({ location: { directory }, data: [litellmProvider] })
    },
  })
  setup.dialog.replace(() => <DialogModel integrationID="litellm" />)
  await setup.renderOnce()
  expect(setup.captureCharFrame()).toContain("Memuat model…")
  clock.advance(10_000)
  await setup.renderOnce()
  expect(setup.captureCharFrame()).not.toContain("Memuat model…")
  expect(setup.captureCharFrame()).toContain("Tidak ada item")
})

const litellm = {
  id: "litellm",
  name: "LiteLLM",
  methods: [{ type: "oauth", label: "Sign in" }],
  connections: [{ type: "credential", id: "cred_1", label: "LiteLLM", active: true }],
}

const litellmProvider = {
  id: "litellm",
  name: "LiteLLM",
  integrationID: "litellm",
  activation: "enabled",
  package: "openai-compatible",
}

const freeCost = {
  input: 0,
  output: 0,
  cache: { read: 0, write: 0 },
}

// The picker reads the opt-in at render time; restore the previous value even when a render throws.
async function withFreeModels<T>(value: string | undefined, run: () => Promise<T>) {
  const previous = process.env.GRIPHUB_SHOW_FREE_MODELS
  if (value === undefined) delete process.env.GRIPHUB_SHOW_FREE_MODELS
  else process.env.GRIPHUB_SHOW_FREE_MODELS = value
  try {
    return await run()
  } finally {
    if (previous === undefined) delete process.env.GRIPHUB_SHOW_FREE_MODELS
    else process.env.GRIPHUB_SHOW_FREE_MODELS = previous
  }
}

test("selects Gemini 4 Hydrogen at high right after a Google AI plan sign-in", async () => {
  await using setup = await renderLocal({
    models: [
      { ...model("gemini-4-neon", ["low", "high"]), providerID: "google-ai-plan" },
      { ...model("gemini-4-hydrogen", ["low", "high"]), providerID: "google-ai-plan" },
    ],
  })
  openAfterSignIn(setup.local, setup.dialog, "google-ai-plan")
  expect(setup.local.model.current()).toEqual({ providerID: "google-ai-plan", modelID: "gemini-4-hydrogen" })
  expect(setup.local.model.variant.current()).toBe("high")
  expect(setup.dialog.stack).toHaveLength(0)
})

const griphubProvider = {
  id: "griphub",
  name: "GripHub",
  activation: "enabled",
  package: "griphub",
}

function griphubModel(id: string, name: string, capabilities: Partial<ModelInfo["capabilities"]> = {}): ModelInfo {
  return {
    ...model(id),
    providerID: "griphub",
    name,
    capabilities: {
      input: ["text", "image"],
      output: ["image"],
      tools: true,
      ...capabilities,
    },
  }
}

function usageSnapshot(models: Snapshot["models"], discountRate: number | null = null): Snapshot {
  return {
    updatedAt: new Date().toISOString(),
    balanceAt: null,
    balance: 100,
    discountRate,
    creditExpiresAt: null,
    models,
  }
}

// The picker reads the process-wide usage.json, so point the data path at a snapshot for the run.
async function withUsage<T>(snapshot: Snapshot, run: () => Promise<T>) {
  await using data = await tmpdir()
  await Bun.write(`${data.path}/usage.json`, JSON.stringify(snapshot))
  const previous = Global.Path.data
  Global.Path.data = data.path
  try {
    return await run()
  } finally {
    Global.Path.data = previous
  }
}

async function griphubPicker(models: ModelInfo[], width = 100) {
  return renderLocal({
    width,
    height: width === 40 ? 24 : 30,
    config: { experimental: { "new-designs": true } },
    models,
    fetch: (url) => {
      if (url.pathname === "/api/provider") return json({ location: { directory }, data: [griphubProvider] })
    },
  })
}

test("shows down, diskon, vision, tools and image badges on a griphub model", async () => {
  const snapshot = usageSnapshot(
    [{ id: "glm-5.4", healthy: false, creditsPerMillion: 4, floorCredits: 0.01 }],
    0.03,
  )
  await withUsage(snapshot, async () => {
    await using setup = await griphubPicker([griphubModel("glm-5.4", "GLM 5.4")])
    setup.dialog.replace(() => <DialogModel />)
    await setup.renderOnce()
    const frame = await setup.waitForFrame((frame) => frame.includes("down"))
    expect(frame).toContain("Rp1.200/M · min Rp3")
    expect(frame).toContain("down")
    expect(frame).toContain("diskon 3%")
    expect(frame).toContain("vision")
    expect(frame).toContain("tools")
    expect(frame).toContain("image")
  })
})

test("keeps the down badge and truncates the rest on a 40 column terminal", async () => {
  const snapshot = usageSnapshot(
    [{ id: "glm-5.4", healthy: false, creditsPerMillion: 4, floorCredits: 0.01 }],
    0.03,
  )
  await withUsage(snapshot, async () => {
    await using setup = await griphubPicker([griphubModel("glm-5.4", "GLM 5.4")], 40)
    setup.dialog.replace(() => <DialogModel />)
    await setup.renderOnce()
    const frame = await setup.waitForFrame((frame) => frame.includes("down"))
    const price = frame.split("\n").find((line) => line.includes("Rp1.200/M"))
    expect(price).toContain("min Rp3")
    expect(price).toContain("down")
    // The search placeholder and the provider action share the same narrow frame.
    expect(frame).toContain("Cari model")
    // Priority order: down keeps its row, the discount and capabilities truncate instead of overflowing.
    expect(price).not.toContain("vision")
    for (const line of frame.split("\n")) expect(Locale.takeWidth(line, 40)).toBe(line)
    // The action keeps its shortcut in the same block, so the footer never wraps it onto another row.
    const action = frame.split("\n").find((line) => line.includes("ctrl+a"))
    expect(action).toContain("hubungkan")
  })
})

test("searches griphub models by capability and price keywords", async () => {
  const snapshot = usageSnapshot([
    { id: "eye", healthy: true, creditsPerMillion: 4, floorCredits: null },
    { id: "stone", healthy: true, creditsPerMillion: 4, floorCredits: null },
  ])
  await withUsage(snapshot, async () => {
    await using setup = await griphubPicker([
      griphubModel("eye", "Eye"),
      griphubModel("stone", "Stone", { input: ["text"], output: ["text"] }),
    ])
    setup.dialog.replace(() => <DialogModel />)
    await setup.waitForFrame((frame) => frame.includes("Eye") && frame.includes("Stone"))
    await until(() => setup.renderer.currentFocusedRenderable instanceof InputRenderable)
    await setup.mockInput.typeText("vision")
    const frame = await setup.waitForFrame((frame) => frame.includes("Eye") && !frame.includes("Stone"))
    expect(frame).toContain("Eye")
  })
})

test("searches griphub models by murah and gratis keywords", async () => {
  const snapshot = usageSnapshot([
    { id: "hemat", healthy: true, creditsPerMillion: 0, floorCredits: null },
    { id: "mahal", healthy: true, creditsPerMillion: 4, floorCredits: null },
  ])
  await withUsage(snapshot, async () => {
    await using setup = await griphubPicker([
      griphubModel("hemat", "Hemat", { input: ["text"], output: ["text"] }),
      griphubModel("mahal", "Mahal", { input: ["text"], output: ["text"] }),
    ])
    setup.dialog.replace(() => <DialogModel />)
    await setup.waitForFrame((frame) => frame.includes("Hemat") && frame.includes("Mahal"))
    await until(() => setup.renderer.currentFocusedRenderable instanceof InputRenderable)
    await setup.mockInput.typeText("murah")
    const frame = await setup.waitForFrame((frame) => frame.includes("Hemat") && !frame.includes("Mahal"))
    expect(frame).toContain("Hemat")
    expect(frame).toContain("Gratis")
  })
})
