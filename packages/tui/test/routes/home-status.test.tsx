import { expect, test } from "bun:test"
import type { IntegrationInfo, ModelInfo } from "@opencode/client"
import { Global } from "@opencode/util/global"
import { takeDraft } from "../../src/component/prompt/draft-stash"
import { stringWidth } from "../../src/util/string-width"
import { createAppFixture } from "../fixture/app"
import { tmpdir } from "../fixture/fixture"
import { model } from "../fixture/local"
import { directory, json, worktree } from "../fixture/tui-client"

const location = { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } }

function griphub(): IntegrationInfo {
  return {
    id: "griphub",
    name: "GripHub",
    methods: [],
    connections: [{ type: "credential", id: "cred_griphub", label: "GripHub", method: "key" }],
  }
}

const opencode = { ...model("free-model"), providerID: "opencode", name: "Free model" } satisfies ModelInfo
const griphubModel = { ...model("glm-5.4"), providerID: "griphub", name: "GLM 5.4" } satisfies ModelInfo

async function homeFrame(
  input: { width: number; height: number; integration?: IntegrationInfo[]; models?: ModelInfo[] },
  wait: (frame: string) => boolean,
) {
  takeDraft(undefined)
  // Home reads the usage snapshot from the process-wide data path, so point it at an empty directory for the run.
  await using data = await tmpdir()
  const previous = Global.Path.data
  Global.Path.data = data.path
  try {
    await using setup = await createAppFixture({
      width: input.width,
      height: input.height,
      fetch: (url) => {
        if (url.pathname === "/api/integration") return json({ location, data: input.integration ?? [] })
        if (url.pathname === "/api/model") return json({ location, data: input.models ?? [] })
      },
    })
    await setup.ready
    const frame = await setup.waitForFrame(wait)
    return frame
  } finally {
    Global.Path.data = previous
  }
}

test.each([80, 40])("Home names the missing GripHub connection without a snapshot at %ix24", async (width) => {
  const output = await homeFrame({ width, height: 24 }, (frame) => frame.includes("belum terhubung"))

  expect(output).toContain("○ belum terhubung")
  expect(output).toContain("Hubungkan GripHub")
  expect(output).toContain("/connect")
  expect(output).not.toContain("memuat saldo")
})

test("Home asks for a connection in the prompt while disconnected", async () => {
  const output = await homeFrame({ width: 80, height: 24 }, (frame) => frame.includes("belum terhubung"))

  expect(output).toContain("Hubungkan GripHub untuk mulai")
  expect(output).not.toContain("Tanya apa saja")
  expect(output).not.toContain("Apa yang mau dikerjakan?")
})

test.each([80, 40])("Home keeps the disconnected hint whole or cleanly truncated at %ix24", async (width) => {
  const output = await homeFrame({ width, height: 24 }, (frame) => frame.includes("belum terhubung"))

  expect(output).toContain("Hubungkan GripHub untuk mulai")
  expect(output).not.toContain("Tanya apa saja")
  for (const line of output.split("\n")) expect(stringWidth(line)).toBeLessThanOrEqual(width)
})

test.each([80, 40])(
  "Home says the balance is loading when GripHub has credentials but no snapshot at %ix24",
  async (width) => {
    const output = await homeFrame({ width, height: 24, integration: [griphub()] }, (frame) =>
      frame.includes("memuat saldo"),
    )

    expect(output).toContain("● … · memuat saldo…")
    expect(output).not.toContain("Hubungkan GripHub")
    expect(output).not.toContain("/connect")
    expect(output).toContain("menyiapkan katalog…")
  },
)

test("Home hides onboarding when GripHub credentials exist even if only a free OpenCode model is listed", async () => {
  const output = await homeFrame({ width: 80, height: 24, integration: [griphub()], models: [opencode] }, (frame) =>
    frame.includes("memuat saldo"),
  )

  expect(output).not.toContain("/connect")
  expect(output).not.toContain("Tempel API key GripHub")
  expect(output).not.toContain("Hubungkan GripHub")
  expect(output).toContain("menyiapkan katalog…")
})

test("Home stops preparing the catalog once a GripHub model is listed", async () => {
  const output = await homeFrame(
    { width: 80, height: 24, integration: [griphub()], models: [griphubModel] },
    (frame) => frame.includes("memuat saldo") && !frame.includes("menyiapkan katalog"),
  )

  expect(output).not.toContain("menyiapkan katalog…")
  expect(output).not.toContain("/connect")
})
