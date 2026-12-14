/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import { OnboardingHint } from "../src/routes/onboarding-hint"
import { emptyThemeSource } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

async function frame(props: { connected: boolean; loaded: boolean; compact?: boolean }) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <OnboardingHint {...props} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 24 },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    await app.dispose()
  }
}

test("the hint is hidden once GripHub is connected", async () => {
  const output = await frame({ connected: true, loaded: true })
  expect(output.trim()).toBe("")
})

test("the hint is hidden while the model catalog is not loaded", async () => {
  const output = await frame({ connected: false, loaded: false })
  expect(output.trim()).toBe("")
})

test("a disconnected, loaded catalog shows the onboarding steps", async () => {
  const output = await frame({ connected: false, loaded: true })
  expect(output).toContain("Hubungkan GripHub")
  expect(output).toContain("/connect")
  expect(output).toContain("API key")
  expect(output).not.toContain("Rp")
  expect(output).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
})

const visibleLines = (output: string) => output.split("\n").filter((line) => line.trim().length > 0)

test("the full hint uses five lines", async () => {
  const output = await frame({ connected: false, loaded: true })
  expect(visibleLines(output)).toHaveLength(5)
  expect(output).toContain("1. Jalankan")
  expect(output).toContain("2. Tempel API key GripHub")
  expect(output).toContain("Saldo tampil otomatis setelah terhubung.")
})

test("the compact hint uses only the title and the connect line", async () => {
  const output = await frame({ connected: false, loaded: true, compact: true })
  const lines = visibleLines(output)
  expect(lines).toHaveLength(2)
  expect(lines[0]).toContain("Hubungkan GripHub")
  expect(lines[1]).toContain("/connect")
  expect(lines[1]).toContain("lalu tempel API key")
  expect(output).not.toContain("1. Jalankan")
  expect(output).not.toContain("Tempel API key GripHub")
  expect(output).not.toContain("Saldo tampil otomatis")
  expect(output).not.toContain("Rp")
})
