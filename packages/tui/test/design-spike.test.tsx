/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { DesignSpike, type SpikeVariant } from "../src/feature-plugins/system/storybook/design-spike"
import { breakpoint, color, density, measure, motion, space } from "../src/design/tokens"

async function frame(width: number, height: number, variant: SpikeVariant) {
  const app = await testRender(() => <DesignSpike variant={variant} width={width} height={height} />, {
    width,
    height,
  })
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    await app.dispose()
  }
}

for (const [width, height] of [
  [80, 24],
  [120, 40],
] as const) {
  test(`variant A renders the mark, saldo, model, and prompt at ${width}x${height}`, async () => {
    const output = await frame(width, height, "a")
    expect(output.trim().length).toBeGreaterThan(0)
    expect(output).toContain("griphub code")
    expect(output).toContain("saldo")
    expect(output).toContain("Rp48.640")
    expect(output).toContain("glm-5.4")
    expect(output).toContain("Tanya")
  })

  test(`the session variant renders its header, transcript, and composer at ${width}x${height}`, async () => {
    const output = await frame(width, height, "session")
    expect(output.trim().length).toBeGreaterThan(0)
    expect(output).toContain("glm-5.4")
    expect(output).toContain("42k/200k")
    expect(output).toContain("Rp182")
    expect(output).toContain("2 hop")
    expect(output).toContain("refactor parser jadi async")
    expect(output).toContain("Tanya")
  })
}

test("variants B and C keep the status panel and the prompt", async () => {
  const wordmark = await frame(120, 40, "b")
  expect(wordmark).toContain("health")
  expect(wordmark).toContain("saldo")
  expect(wordmark).toContain("Tanya")

  const minimal = await frame(80, 24, "c")
  expect(minimal).toContain("● up")
  expect(minimal).toContain("saldo")
  expect(minimal).toContain("Tanya")
})

test("design tokens stay plain numbers and strings", () => {
  expect(space).toEqual([0, 1, 2, 3, 4, 6, 8])
  expect(measure).toEqual({ narrow: 48, standard: 72, wide: 96 })
  expect(breakpoint).toEqual({ mark: 40, wordmark: 64 })
  expect(Object.keys(density)).toEqual(["compact", "comfort", "roomy"])
  expect(density.comfort).toEqual({ gap: 1, inline: 2 })
  expect(motion).toEqual({ sweepMs: 800, intervalMs: 50 })
  expect(color.bg).toBe("#05070D")
  expect(color.money).toBe("#FFC24B")
})
