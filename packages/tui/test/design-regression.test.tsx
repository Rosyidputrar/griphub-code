/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { JSX } from "solid-js"
import { Global } from "@opencode/util/global"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import { Logo } from "../src/component/logo"
import { OnboardingHint } from "../src/routes/onboarding-hint"
import { SessionHeader } from "../src/routes/session/session-header"
import { emptyThemeSource, tmpdir } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createAppFixture } from "./fixture/app"
import { model } from "./fixture/local"
import { json, worktree } from "./fixture/tui-client"
import { takeDraft } from "../src/component/prompt/draft-stash"

async function frame(content: () => JSX.Element, size: { width: number; height: number }) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            {content()}
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    size,
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    await app.dispose()
  }
}

test("the session header regresses at 80x24 and 120x40", async () => {
  const header = () => <SessionHeader model="glm-5.4" effort="high" used={42_000} limit={200_000} />

  const narrow = await frame(header, { width: 80, height: 24 })
  expect(narrow).toContain("glm-5.4")
  expect(narrow).toContain("high")
  expect(narrow).toContain("42k/200k")
  expect(narrow).toContain("●")

  const wide = await frame(header, { width: 120, height: 40 })
  expect(wide).toContain("glm-5.4")
  expect(wide).toContain("high")
  expect(wide).toContain("42k/200k")
  expect(wide).toContain("●")
})

test("onboarding hint shows the connect steps when disconnected", async () => {
  const disconnected = await frame(() => <OnboardingHint />, { width: 80, height: 24 })
  expect(disconnected).toContain("Hubungkan GripHub")
  expect(disconnected).toContain("/connect")
  expect(disconnected).toContain("API key")
})

test("the block logo draws the Griphub Router banner at 80x24", async () => {
  const output = await frame(() => <Logo />, { width: 80, height: 24 })
  expect(output).toContain("█▀▀█")
  expect(output).toContain("█▀▀▄")
  expect(output).toContain("─────────")
  expect(output).toContain("Router")
  expect(output).not.toContain("griphub code")
})

test("Home at 80x24 fits the compact onboarding hint without clipping", async () => {
  takeDraft(undefined)
  // Home reads usage.json from the process-wide data path; disconnect it so the hint is the state under test.
  await using data = await tmpdir()
  const previous = Global.Path.data
  Global.Path.data = data.path
  try {
    await using setup = await createAppFixture({
      width: 80,
      height: 24,
      fetch: (url) => {
        if (url.pathname !== "/api/model") return
        return json({ location: { directory: worktree }, data: [model("other-model")] })
      },
    })
    await setup.ready

    const output = await setup.waitForFrame((frame) => frame.includes("Hubungkan GripHub"))

    expect(output).toContain("Hubungkan GripHub")
    expect(output).toContain("/connect")
    expect(output).toContain("lalu tempel API key")
    expect(output).not.toContain("1. Jalankan")
    expect(output).not.toContain("Saldo tampil otomatis")
    expect(output).toContain("satu hub, semua model")
    expect(output).toContain("█▀▀█")
    expect(output).toContain("Router")
    expect(output).not.toContain("griphub code")

    const rows = output.split("\n")
    const title = rows.findIndex((line) => line.trim() === "Hubungkan GripHub")
    const connect = rows.findIndex((line) => line.includes("/connect"))
    expect(title).toBeGreaterThanOrEqual(0)
    expect(connect).toBe(title + 1)
    expect(rows[title]).not.toContain("/connect")
    expect(rows[connect]).toContain("Jalankan /connect lalu tempel API key")
  } finally {
    Global.Path.data = previous
  }
}, 30_000)
