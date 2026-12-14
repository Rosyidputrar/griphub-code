/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import { formatRupiah, health, parse, read, type Snapshot } from "../src/griphub-usage"
import { GriphubStatus } from "../src/routes/home"
import { emptyThemeSource, tmpdir } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

const snapshot: Snapshot = {
  updatedAt: "2026-12-14T00:00:00.000Z",
  balance: 46.5,
  discountRate: 0.9,
  creditExpiresAt: null,
  models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 1 }],
}

async function frame(usage?: Snapshot, props: { model?: string; effort?: string } = {}) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <GriphubStatus usage={usage} {...props} />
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

test("credits convert to rupiah at Rp300 each", () => {
  expect(formatRupiah(46.5)).toBe("Rp13.950")
  expect(formatRupiah(0)).toBe("Rp0")
})

test("parse keeps a valid snapshot and tolerates a missing balance", () => {
  expect(parse(snapshot)).toEqual(snapshot)
  expect(parse({ ...snapshot, balance: undefined })?.balance).toBeNull()
  expect(parse({ ...snapshot, models: [{ id: "broken" }] })?.models).toEqual([])
})

test("parse rejects malformed snapshots", () => {
  expect(parse("not-json")).toBeUndefined()
  expect(parse({ updatedAt: 1, models: [] })).toBeUndefined()
  expect(parse({ updatedAt: snapshot.updatedAt, models: "none" })).toBeUndefined()
})

test("a missing or broken file reads as absent, and the data directory resolves usage.json", async () => {
  await using state = await tmpdir()
  expect(await read(state.path)).toBeUndefined()
  await Bun.write(`${state.path}/usage.json`, "{")
  expect(await read(`${state.path}/usage.json`)).toBeUndefined()
  await Bun.write(`${state.path}/usage.json`, JSON.stringify(snapshot))
  expect(await read(state.path)).toEqual(snapshot)
})

test("health is up when any model is healthy and down otherwise", () => {
  expect(health([{ healthy: false }, { healthy: true }])).toBe("up")
  expect(health([{ healthy: false }, { healthy: false }])).toBe("down")
})

test("the status line shows the balance and health from a snapshot", async () => {
  const output = await frame(snapshot)
  expect(output).toContain("● up")
  expect(output).toContain("saldo")
  expect(output).toContain("Rp13.950")
})

test("the status line stays hidden without a snapshot", async () => {
  const output = await frame()
  expect(output).not.toContain("saldo")
  expect(output).not.toContain("Rp")
})

test("the status line appends the selected model and effort", async () => {
  const output = await frame(snapshot, { model: "glm-5.4", effort: "high" })
  expect(output.trim()).toBe("● up · saldo Rp13.950 · glm-5.4 · high")
})

test("unknown model and effort are omitted from the status line", async () => {
  const output = await frame(snapshot)
  expect(output.trim()).toBe("● up · saldo Rp13.950")
})
