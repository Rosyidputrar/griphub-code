/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { Logo } from "../../src/component/logo"
import { logo } from "../../src/logo"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

const plain = (line: string) =>
  [...line]
    .map((char) => {
      if (char === "_") return " "
      if (char === "^" || char === "~") return "▀"
      if (char === ",") return "▄"
      return char
    })
    .join("")

const wordmark = logo.left
  .map((line, index) => plain(line) + " " + plain(logo.right[index] ?? ""))
  .map((line) => line.trimEnd())
  .filter(Boolean)

async function frame(width: number, height: number) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <Logo />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width, height },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    await app.dispose()
  }
}

test("draws the full block wordmark at 80 columns", async () => {
  const output = await frame(80, 24)
  const lines = output.split("\n").map((line) => line.trimEnd())
  for (const line of wordmark) expect(lines).toContain(line)
  for (const line of output.split("\n")) expect(line.trimEnd().length).toBeLessThanOrEqual(80)
  expect(output).not.toContain("griphub")
})

test("keeps the full wordmark at 40 columns", async () => {
  const output = await frame(40, 24)
  const lines = output.split("\n").map((line) => line.trimEnd())
  for (const line of wordmark) expect(lines).toContain(line)
  for (const line of wordmark) expect(line.length).toBeLessThanOrEqual(40)
})

test("falls back to one line of griphub text at 24 columns", async () => {
  const output = await frame(24, 24)
  expect(output).toContain("griphub")
  expect(output).not.toMatch(/[█▀▄]/u)
  for (const line of output.split("\n")) expect(line.trimEnd().length).toBeLessThanOrEqual(24)
})

test("draws nothing when the terminal is too short", async () => {
  const output = await frame(80, 10)
  expect(output.trim()).toBe("")
})
