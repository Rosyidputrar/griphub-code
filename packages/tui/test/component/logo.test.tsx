/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { Logo } from "../../src/component/logo"
import { banner, bannerSegments, bannerSegmentsFor } from "../../src/logo"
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

function channel(value: number) {
  const scaled = value / 255
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
}

function luminance(color: string) {
  const value = Number.parseInt(color.slice(1), 16)
  return (
    0.2126 * channel((value >> 16) & 255) + 0.7152 * channel((value >> 8) & 255) + 0.0722 * channel(value & 255)
  )
}

function contrast(foreground: string, background: string) {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

async function frame(width: number, height: number, mode: "dark" | "light" = "dark") {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode={mode} source={emptyThemeSource}>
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

test("keeps the glyphs and only recolors them for light mode", () => {
  expect(bannerSegmentsFor("dark")).toBe(bannerSegments)
  expect(bannerSegmentsFor("light").map(text)).toEqual(bannerSegments.map(text))

  const light = bannerSegmentsFor("light")
  expect(light[0]![0]!.fg).toBe("#0B1220")
  expect(light[4]!.find((segment) => segment.text === "Router")?.fg).toBe("#0B1220")
  expect(light[1]!.filter((segment) => segment.fg === "#08707C").map((segment) => segment.text)).toEqual(["█"])
  expect(light[2]!.some((segment) => segment.fg === "#08707C")).toBe(true)
  expect(light[3]!.some((segment) => segment.fg === "#5E6D82")).toBe(true)
  // The `░` shades stay distinct from the main text and from each other.
  const shades = new Set(
    light
      .flat()
      .filter((segment) => segment.text.includes("░"))
      .map((segment) => segment.fg),
  )
  expect(shades.size).toBeGreaterThan(1)
  expect(shades.has("#0B1220")).toBe(false)
})

test("keeps every light-mode banner color readable on light backgrounds", () => {
  const backgrounds = ["#F7F9FC", "#EDF2F9"]
  const foregrounds = new Set(
    bannerSegmentsFor("light")
      .flat()
      .flatMap((segment) => (segment.fg ? [segment.fg] : [])),
  )
  expect(foregrounds.size).toBeGreaterThan(4)
  for (const foreground of foregrounds)
    for (const background of backgrounds) expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5)

  // The named roles the banner depends on, checked against the light theme's page and surface colors.
  for (const role of ["#0B1220", "#08707C", "#5E6D82"])
    for (const background of backgrounds) expect(contrast(role, background)).toBeGreaterThanOrEqual(4.5)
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

test("draws the same banner text in light mode at 80 and 40 columns", async () => {
  for (const width of [80, 40]) {
    const output = await frame(width, 24, "light")
    const lines = output.split("\n").map((line) => line.trimEnd())
    for (const line of expected) expect(lines).toContain(line)
    expect(output).not.toContain("griphub")
  }
})

test("follows the theme mode when it changes", async () => {
  let themes: ReturnType<typeof useThemes> | undefined
  function Probe() {
    themes = useThemes()
    return <Logo />
  }
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <Probe />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 24 },
  )
  const router = () =>
    app
      .captureSpans()
      .lines.flatMap((line) => line.spans)
      .find((span) => span.text.includes("Router"))
  try {
    await app.renderOnce()
    expect(router()?.fg.toInts()).toEqual(RGBA.fromHex("#EBF0FF").toInts())

    themes!.setMode("light")
    await app.renderOnce()
    expect(router()?.fg.toInts()).toEqual(RGBA.fromHex("#0B1220").toInts())

    themes!.setMode("dark")
    await app.renderOnce()
    expect(router()?.fg.toInts()).toEqual(RGBA.fromHex("#EBF0FF").toInts())
  } finally {
    await app.dispose()
  }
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
