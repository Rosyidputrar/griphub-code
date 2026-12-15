/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import {
  accept,
  balanceAge,
  BALANCE_MAX_AGE_MS,
  formatCredits,
  formatRupiah,
  health,
  initial,
  isBalanceStale,
  parse,
  read,
  type Snapshot,
} from "../src/griphub-usage"
import { GriphubStatus } from "../src/routes/home"
import { emptyThemeSource, tmpdir } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

const now = Date.now()
const freshBalance = new Date(now - 60_000).toISOString()
const staleBalance = new Date(now - BALANCE_MAX_AGE_MS - 60_000).toISOString()

const snapshot: Snapshot = {
  updatedAt: new Date(now).toISOString(),
  balanceAt: freshBalance,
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

test("credits keep two decimals and the portal's unit", () => {
  expect(formatCredits(46.04)).toBe("46,04 kr")
  expect(formatCredits(0.01)).toBe("0,01 kr")
  expect(formatCredits(46.5)).toBe("46,5 kr")
  expect(formatCredits(41)).toBe("41 kr")
  expect(formatCredits(0.01, false)).toBe("0,01")
})

test("parse keeps a valid snapshot and tolerates a missing balance", () => {
  expect(parse(snapshot)).toEqual(snapshot)
  expect(parse({ ...snapshot, balance: undefined })?.balance).toBeNull()
  expect(parse({ ...snapshot, models: [{ id: "broken" }] })?.models).toEqual([])
})

test("parse keeps balanceAt and treats an older file without it as unknown", () => {
  expect(parse(snapshot)?.balanceAt).toBe(freshBalance)
  expect(parse({ ...snapshot, balanceAt: undefined })?.balanceAt).toBeNull()
  expect(parse({ ...snapshot, balanceAt: 123 })?.balanceAt).toBeNull()
})

test("parse rejects malformed snapshots", () => {
  expect(parse("not-json")).toBeUndefined()
  expect(parse({ updatedAt: 1, models: [] })).toBeUndefined()
  expect(parse({ updatedAt: snapshot.updatedAt, models: "none" })).toBeUndefined()
})

test("polling ignores a snapshot written before the last one and resets when the file disappears", () => {
  const newer: Snapshot = { ...snapshot, updatedAt: new Date(now).toISOString(), balance: 50 }
  const older: Snapshot = { ...snapshot, updatedAt: new Date(now - 60_000).toISOString(), balance: 10 }

  let state = accept(initial, newer)
  expect(state.usage?.balance).toBe(50)

  // A second process finishing an older write must not make the status line go backwards.
  state = accept(state, older)
  expect(state.usage?.balance).toBe(50)

  state = accept(state, { ...newer, updatedAt: new Date(now + 60_000).toISOString(), balance: 60 })
  expect(state.usage?.balance).toBe(60)

  // A deleted file resets the watermark so the next writer starts clean.
  state = accept(state, undefined)
  expect(state.usage).toBeUndefined()
  expect(state.updatedAt).toBeUndefined()
  state = accept(state, older)
  expect(state.usage?.balance).toBe(10)
})

test("a missing or broken file reads as absent, and the data directory resolves usage.json", async () => {
  await using state = await tmpdir()
  expect(await read(state.path)).toBeUndefined()
  await Bun.write(`${state.path}/usage.json`, "{")
  expect(await read(`${state.path}/usage.json`)).toBeUndefined()
  await Bun.write(`${state.path}/usage.json`, JSON.stringify(snapshot))
  expect(await read(state.path)).toEqual(snapshot)
})

test("health follows the selected model when the snapshot knows it", () => {
  const models = [
    { id: "glm-5.4", healthy: false },
    { id: "glm-5.3-flash", healthy: true },
  ]
  expect(health(models)).toBe("up")
  expect(health(models, "glm-5.4")).toBe("down")
  expect(health(models, "glm-5.3-flash")).toBe("up")
  // A model missing from the snapshot keeps the old any-healthy behavior.
  expect(health(models, "unknown")).toBe("up")
  expect(health([{ id: "glm-5.4", healthy: false }], "unknown")).toBe("down")
})

test("balance age marks ten minutes as stale and an absent time as unknown", () => {
  const at = Date.parse(freshBalance)
  expect(balanceAge({ balanceAt: freshBalance }, at + 60_000)).toBe(60_000)
  expect(isBalanceStale({ balanceAt: freshBalance }, at + BALANCE_MAX_AGE_MS - 1)).toBe(false)
  expect(isBalanceStale({ balanceAt: freshBalance }, at + BALANCE_MAX_AGE_MS)).toBe(true)
  expect(balanceAge({ balanceAt: null }, at)).toBeNull()
  expect(isBalanceStale({ balanceAt: null }, at)).toBe(true)
})

test("the status line shows the balance and health from a snapshot", async () => {
  const output = await frame(snapshot)
  expect(output).toContain("● up")
  expect(output).toContain("saldo")
  expect(output).toContain("46,5 kr")
  expect(output).toContain("Rp13.950")
})

test("the status line stays hidden without a snapshot", async () => {
  const output = await frame()
  expect(output).not.toContain("saldo")
  expect(output).not.toContain("Rp")
})

test("the status line appends the selected model and effort", async () => {
  const output = await frame(snapshot, { model: "glm-5.4", effort: "high" })
  expect(output.trim()).toBe("● up · saldo 46,5 kr · Rp13.950 · glm-5.4 · high")
})

test("unknown model and effort are omitted from the status line", async () => {
  const output = await frame(snapshot)
  expect(output.trim()).toBe("● up · saldo 46,5 kr · Rp13.950")
})

test("an old balance reads as a last-known value, and the selected model sets health", async () => {
  const stale: Snapshot = {
    ...snapshot,
    balanceAt: staleBalance,
    balance: 41,
    models: [
      { id: "glm-5.4", healthy: false, creditsPerMillion: 2, floorCredits: 1 },
      { id: "glm-5.3-flash", healthy: true, creditsPerMillion: 1, floorCredits: 1 },
    ],
  }
  expect((await frame(stale, { model: "glm-5.4" })).trim()).toBe(
    "○ down · saldo terakhir 41 kr / Rp12.300 · glm-5.4",
  )
  expect((await frame(stale, { model: "glm-5.3-flash" })).trim()).toBe(
    "● up · saldo terakhir 41 kr / Rp12.300 · glm-5.3-flash",
  )
})

test("an unknown balance time is stale and a missing balance has no amount", async () => {
  const unknown: Snapshot = { ...snapshot, balanceAt: null, balance: 41 }
  expect((await frame(unknown)).trim()).toBe("● up · saldo terakhir 41 kr / Rp12.300")

  const missing: Snapshot = { ...snapshot, balanceAt: null, balance: null }
  expect((await frame(missing)).trim()).toBe("● up · saldo tidak diketahui")
})
