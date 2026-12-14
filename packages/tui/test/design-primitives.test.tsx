/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { JSX } from "solid-js"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import { Card, Field, Stack } from "../src/design/primitives"
import { densityFor, gap, measure, measureFor, space } from "../src/design/tokens"
import { emptyThemeSource } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

async function frame(content: () => JSX.Element) {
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
    { width: 80, height: 24 },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    await app.dispose()
  }
}

test("layout helpers resolve width, height, and density gaps", () => {
  expect(measureFor(50)).toBe(measure.narrow)
  expect(measureFor(80)).toBe(measure.standard)
  expect(measureFor(120)).toBe(measure.wide)
  expect(densityFor(20)).toBe("compact")
  expect(densityFor(30)).toBe("comfort")
  expect(densityFor(44)).toBe("roomy")
  expect(gap("compact")).toBe(0)
  expect(gap("comfort")).toBe(1)
  expect(gap("roomy")).toBe(2)
})

test("stack, card, and field render labels and values at 80x24", async () => {
  const output = await frame(() => (
    <Stack gap={space[2]}>
      <Card title="status">
        <Stack direction="row" gap={space[2]}>
          <Field label="model" value="glm-5.4" tone="model" />
          <Field label="saldo" value="Rp48.640" tone="money" />
        </Stack>
        <Field label="health" value="100%" tone="up" />
      </Card>
    </Stack>
  ))

  expect(output.trim().length).toBeGreaterThan(0)
  expect(output).toContain("status")
  expect(output).toContain("model")
  expect(output).toContain("glm-5.4")
  expect(output).toContain("saldo")
  expect(output).toContain("Rp48.640")
  expect(output).toContain("health")
  expect(output).toContain("100%")
  expect(output).toContain("╭")
  expect(output).toContain("╰")
})
