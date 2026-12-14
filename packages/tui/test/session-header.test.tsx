/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import { SessionHeader, formatTokens, headerUsage } from "../src/routes/session/session-header"
import { emptyThemeSource } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

async function frame(props: { model?: string; effort?: string; used?: number; limit?: number }) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <SessionHeader {...props} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 4 },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    await app.dispose()
  }
}

test("the header shows model, effort and context usage", async () => {
  const output = await frame({ model: "glm-5.4", effort: "high", used: 42_000, limit: 200_000 })
  expect(output).toContain("● glm-5.4 · high · 42k/200k")
})

test("unknown effort and limit are omitted", async () => {
  expect(await frame({ model: "glm-5.4", used: 42_000, limit: 200_000 })).toContain("● glm-5.4 · 42k/200k")
  expect(await frame({ model: "glm-5.4", effort: "high", used: 42_000 })).toContain("● glm-5.4 · high · 42k")
})

test("a session without a model or usage renders nothing", async () => {
  expect((await frame({})).trim()).toBe("")
  expect((await frame({ effort: "high" })).trim()).toBe("")
})

test("tokens are shortened, with a comma decimal for millions", () => {
  expect(formatTokens(999)).toBe("999")
  expect(formatTokens(1_000)).toBe("1k")
  expect(formatTokens(42_000)).toBe("42k")
  expect(formatTokens(999_499)).toBe("999k")
  expect(formatTokens(999_500)).toBe("1M")
  expect(formatTokens(1_200_000)).toBe("1,2M")
  expect(formatTokens(1_234_567)).toBe("1,2M")
  expect(formatTokens(Number.NaN)).toBeUndefined()
  expect(formatTokens(-1)).toBeUndefined()
})

test("usage shows a limit only from the model that produced it", () => {
  const glm = { providerID: "griphub", id: "glm-5.4" }
  const other = { providerID: "griphub", id: "gpt-5" }
  expect(headerUsage({ used: 42_000, limit: 200_000, usedModel: glm, selectedModel: glm })).toEqual({
    used: 42_000,
    limit: 200_000,
  })
  expect(headerUsage({ used: 42_000, limit: 200_000, usedModel: glm, selectedModel: other })).toEqual({
    used: 42_000,
    limit: undefined,
  })
  expect(headerUsage({ used: 42_000, usedModel: glm, selectedModel: glm })).toEqual({
    used: 42_000,
    limit: undefined,
  })
})
