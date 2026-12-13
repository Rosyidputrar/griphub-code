/** @jsxImportSource @opentui/solid */
import { afterEach, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { ManualClock } from "@opentui/core/testing"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { RasterLogo } from "../../src/component/raster-logo"
import {
  RASTER_MARK,
  RASTER_PALETTE,
  RASTER_TEXT,
  RASTER_WORDMARK,
  rasterCellCount,
  rasterLayout,
  rasterSpanCount,
  rasterSweepProgress,
} from "../../src/logo-raster"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

const saved = { NO_COLOR: process.env.NO_COLOR, TERM: process.env.TERM }

afterEach(() => {
  if (saved.NO_COLOR === undefined) delete process.env.NO_COLOR
  else process.env.NO_COLOR = saved.NO_COLOR
  if (saved.TERM === undefined) delete process.env.TERM
  else process.env.TERM = saved.TERM
})

async function mount(width: number, height: number, clock = new ManualClock()) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <RasterLogo />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width, height, clock, maxFps: Number.POSITIVE_INFINITY },
  )
  await app.renderOnce()
  return Object.assign(app, { clock })
}

function hex(color: RGBA) {
  const [r, g, b] = color.toInts()
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`
}

function blockSpans(app: Awaited<ReturnType<typeof mount>>) {
  return app
    .captureSpans()
    .lines.flatMap((line) => line.spans)
    .filter((span) => span.text.includes("▀") || span.text.includes("▄"))
}

test("the committed raster data keeps the asset sizes and original colors", () => {
  expect([RASTER_WORDMARK.width, RASTER_WORDMARK.height]).toEqual([57, 7])
  expect([RASTER_MARK.width, RASTER_MARK.height]).toEqual([22, 12])
  expect(rasterCellCount(RASTER_WORDMARK)).toBe(57 * 7)
  expect(rasterCellCount(RASTER_MARK)).toBe(22 * 12)
  expect(RASTER_PALETTE).toContain("#35b3e6")
  expect(RASTER_PALETTE).toContain("#5697f1")
  expect(RASTER_PALETTE).toContain("#7475f4")
  expect(RASTER_PALETTE).toContain("#00d7ff")
  expect(RASTER_PALETTE).toContain("#007b92")
})

test("runs group adjacent cells into fewer spans", () => {
  for (const image of [RASTER_WORDMARK, RASTER_MARK]) {
    expect(rasterSpanCount(image)).toBeLessThan(rasterCellCount(image))
  }
})

test("breakpoints choose wordmark, mark, then plain text", async () => {
  expect(rasterLayout(64, 20)).toBe("wordmark")
  expect(rasterLayout(50, 13)).toBe("mark")
  expect(rasterLayout(50, 12)).toBe("text")
  expect(rasterLayout(39, 24)).toBe("text")
  expect(rasterLayout(80, 24)).toBe("wordmark")
  expect(rasterLayout(50, 24)).toBe("mark")
  expect(rasterLayout(30, 24)).toBe("text")
  expect(rasterLayout(80, 11)).toBe("text")

  const wide = await mount(80, 24)
  try {
    expect(wide.captureCharFrame()).not.toContain(RASTER_TEXT)
    expect(blockSpans(wide).length).toBeGreaterThan(0)
  } finally {
    await wide.dispose()
  }

  const medium = await mount(50, 24)
  try {
    expect(medium.captureCharFrame()).toContain(RASTER_TEXT)
    expect(blockSpans(medium).length).toBeGreaterThan(0)
  } finally {
    await medium.dispose()
  }

  const narrow = await mount(30, 24)
  try {
    expect(narrow.captureCharFrame()).toContain(RASTER_TEXT)
    expect(blockSpans(narrow).length).toBe(0)
  } finally {
    await narrow.dispose()
  }
})

test("NO_COLOR renders one monochrome shape without the sweep", async () => {
  process.env.NO_COLOR = "1"
  delete process.env.TERM
  const app = await mount(80, 24)
  try {
    expect(app.clock.pendingTimerCount).toBe(0)
    const spans = blockSpans(app)
    expect(spans.length).toBeGreaterThan(0)
    const colors = new Set(spans.map((span) => span.fg.toInts().join(",")))
    expect(colors.size).toBe(1)
    const palette = new Set(RASTER_PALETTE.filter((color): color is string => color !== null))
    for (const span of spans) expect(palette.has(hex(span.fg))).toBe(false)
  } finally {
    await app.dispose()
  }
})

test("the sweep is bounded and clears its timer", async () => {
  delete process.env.NO_COLOR
  delete process.env.TERM
  expect(rasterSweepProgress(-10)).toBe(0)
  expect(rasterSweepProgress(400, 800)).toBe(0.5)
  expect(rasterSweepProgress(99_999, 800)).toBe(1)
  expect(rasterSweepProgress(10, 0)).toBe(1)

  const app = await mount(80, 24)
  try {
    expect(app.clock.pendingTimerCount).toBe(1)
    app.clock.advance(1_000)
    await app.renderOnce()
    expect(app.clock.pendingTimerCount).toBe(0)
  } finally {
    await app.dispose()
  }
})

test("color mode keeps the original palette", async () => {
  delete process.env.NO_COLOR
  delete process.env.TERM
  const app = await mount(80, 24)
  try {
    const palette = new Set(RASTER_PALETTE.filter((color): color is string => color !== null))
    const colors = new Set(blockSpans(app).map((span) => hex(span.fg)))
    expect(colors.size).toBeGreaterThan(10)
    expect([...colors].some((color) => palette.has(color))).toBe(true)
  } finally {
    await app.dispose()
  }
})
