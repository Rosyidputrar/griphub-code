/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { Logo } from "../../src/component/logo"
import { banner, bannerSegments } from "../../src/logo"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

const expected = [
  "█▀▀▀ █▀▀█ ▀█▀ █▀▀█ █░░█ █░░█ █▀▀▄",
  "█░▀█ █▀▀▄ ░█░ █▀▀▀ █▀▀█ █░░█ █▀▀▄",
  "▀▀▀▀ ▀  ▀ ▀▀▀ ▀    ▀  ▀ ▀▀▀▀ ▀▀▀▀",
  "    ─────────────────────────────",
  "               Router",
]

const text = (row: { text: string }[]) => row.map((segment) => segment.text).join("")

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

test("parses the raw banner into truecolor segments", () => {
  expect(bannerSegments.map(text)).toEqual(expected)
  expect(bannerSegments.flatMap((row) => row).every((segment) => !segment.text.includes("\x1b"))).toBe(true)

  const leading = bannerSegments[0]![0]!
  expect(leading.fg).toBe("#F5F8FF")
  expect(leading.text).toContain("█▀▀▀")

  // The dot of the "i" is cyan; the darker neighbors must not reuse that color.
  const cyan = bannerSegments[1]!.filter((segment) => segment.fg === "#00D7FF")
  expect(cyan.map((segment) => segment.text)).toEqual(["█"])
  expect(bannerSegments[2]!.some((segment) => segment.fg === "#00D7FF")).toBe(true)
  expect(bannerSegments[4]!.find((segment) => segment.text === "Router")?.fg).toBe("#EBF0FF")
})

test("draws the full banner at 80 columns", async () => {
  const output = await frame(80, 24)
  const lines = output.split("\n").map((line) => line.trimEnd())
  for (const line of expected) expect(lines).toContain(line)
  for (const line of output.split("\n")) expect(line.trimEnd().length).toBeLessThanOrEqual(80)
  expect(output).toContain("Router")
  expect(output).not.toContain("griphub")
})

test("keeps the full banner at 40 columns", async () => {
  const output = await frame(40, 24)
  const lines = output.split("\n").map((line) => line.trimEnd())
  for (const line of expected) expect(lines).toContain(line)
  for (const line of expected) expect(line.length).toBeLessThanOrEqual(40)
})

test("falls back to one line of griphub text below 38 columns", async () => {
  const output = await frame(37, 24)
  expect(output).toContain("griphub")
  expect(output).not.toMatch(/[█▀▄─]/u)
  expect(output).not.toContain("grip\n")
  for (const line of output.split("\n")) expect(line.trimEnd().length).toBeLessThanOrEqual(37)
})

test("draws nothing when the terminal is too short", async () => {
  const output = await frame(80, 10)
  expect(output.trim()).toBe("")
})

test("raw banner keeps the dashes and Router row for the epilogue", () => {
  expect(banner.join("\n")).toContain("Router")
  expect(banner.join("\n")).toContain("─")
})
