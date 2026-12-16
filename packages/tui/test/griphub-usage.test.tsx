/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import {
  accept,
  availableCredits,
  balanceAge,
  balanceAgeLabel,
  balanceLastAgeLabel,
  balanceUpdatedLabel,
  BALANCE_MAX_AGE_MS,
  discountLabel,
  expiryLabel,
  expiryNotice,
  expiryNoticeDue,
  findModel,
  formatCredits,
  formatRupiah,
  health,
  initial,
  isBalanceStale,
  parse,
  portalError,
  read,
  type Billing,
  type Snapshot,
  type Status,
} from "../src/griphub-usage"
import { GriphubStatus } from "../src/routes/home"
import { stringWidth } from "../src/util/string-width"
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
  discountRate: null,
  creditExpiresAt: null,
  models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 1 }],
}

const billingRequest = {
  id: 7,
  model: "glm-5.4",
  timestamp: new Date(now).toISOString(),
  status: "success",
  creditsCharged: 0.1,
  floorMinimum: 0.1,
  tokenCredits: 0.04,
  inputTokens: 1_000,
  outputTokens: 20,
  reasoningTokens: 0,
  cacheTokens: 0,
  atFloor: true,
}

const billing: Billing = {
  updatedAt: new Date(now).toISOString(),
  polledAt: new Date(now).toISOString(),
  requests: [billingRequest],
  sessions: {
    session: {
      credits: 0.1,
      exact: true,
      updatedAt: new Date(now).toISOString(),
      last: billingRequest,
    },
  },
}

const billable: Snapshot = { ...snapshot, balance: 45.44, billing }

function portalSnapshot(state: Status["state"], status: Partial<Status> = {}): Snapshot {
  return {
    ...snapshot,
    status: { state, at: new Date(now).toISOString(), ...status },
  }
}

async function frame(
  usage?: Snapshot,
  props: {
    model?: string
    effort?: string
    providerID?: string
    connection?: "connected" | "disconnected" | "checking"
  } = {},
  width = 80,
) {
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
    { width, height: 24 },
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

test("parse keeps billing with its session total and last request", () => {
  expect(parse(billable)?.billing).toEqual(billing)
  // An older file without billing stays valid and simply has no billing key.
  expect(parse(snapshot)).not.toHaveProperty("billing")
})

test("parse drops malformed billing entries without losing the valid ones", () => {
  const parsed = parse({
    ...snapshot,
    billing: {
      updatedAt: billing.updatedAt,
      polledAt: null,
      requests: [null, "row", { id: 1 }, { ...billingRequest, model: undefined }, billingRequest],
      sessions: {
        broken: "session",
        missingExact: { credits: 1, updatedAt: billing.updatedAt },
        session: { credits: 0.1, exact: true, updatedAt: billing.updatedAt, last: { id: "bad" } },
      },
    },
  })?.billing
  expect(parsed?.polledAt).toBeNull()
  expect(parsed?.requests).toEqual([billingRequest])
  expect(parsed?.sessions).toEqual({
    session: { credits: 0.1, exact: true, updatedAt: billing.updatedAt },
  })
})

test("parse rejects a malformed billing block and ignores sensitive request fields", () => {
  expect(parse({ ...snapshot, billing: "none" })?.billing).toBeUndefined()
  expect(parse({ ...snapshot, billing: { updatedAt: 1 } })?.billing).toBeUndefined()
  const parsed = parse({
    ...snapshot,
    billing: {
      updatedAt: billing.updatedAt,
      requests: [{ ...billingRequest, keyName: "secret", account: { email: "me@example" } }],
      sessions: { session: billing.sessions.session },
    },
  })?.billing
  expect(parsed?.requests[0]).toEqual(billingRequest)
  expect(parsed?.requests[0]).not.toHaveProperty("keyName")
  expect(parsed?.requests[0]).not.toHaveProperty("account")
})

test("parse caps requests and sessions at twenty, newest entries first", () => {
  const requests = Array.from({ length: 25 }, (_, index) => ({
    ...billingRequest,
    id: 100 - index,
    timestamp: new Date(now - index * 1_000).toISOString(),
  }))
  const sessions = Object.fromEntries(
    Array.from({ length: 25 }, (_, index) => [
      `session-${index}`,
      { credits: index, exact: true, updatedAt: billing.updatedAt },
    ]),
  )
  const parsed = parse({
    ...snapshot,
    billing: { updatedAt: billing.updatedAt, requests, sessions },
  })?.billing
  expect(parsed?.requests).toHaveLength(20)
  expect(parsed?.requests[0]?.id).toBe(100)
  expect(Object.keys(parsed?.sessions ?? {})).toHaveLength(20)
  expect(parsed?.sessions["session-0"]).toEqual({ credits: 0, exact: true, updatedAt: billing.updatedAt })
})

test("parse derives a missing floor flag from the invoice it recorded", () => {
  const withoutFlag = parse({
    ...snapshot,
    billing: {
      updatedAt: billing.updatedAt,
      requests: [{ ...billingRequest, atFloor: undefined }],
      sessions: {},
    },
  })?.billing
  expect(withoutFlag?.requests[0]?.atFloor).toBe(true)
  expect(withoutFlag?.requests[0]?.floorMinimum).toBe(0.1)
  expect(withoutFlag?.requests[0]?.status).toBe("success")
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
  // A same-named model from another provider must not borrow GripHub's health.
  expect(health(models, "glm-5.3-flash", "opencode")).toBe("up")
  expect(health([{ id: "glm-5.4", providerID: "griphub", healthy: false }], "glm-5.4", "opencode")).toBe("down")
  expect(health([{ id: "glm-5.4", providerID: "griphub", healthy: false }], "glm-5.4", "griphub")).toBe("down")
  expect(health([{ id: "glm-5.4", providerID: "opencode", healthy: true }], "glm-5.4", "griphub")).toBe("up")
})

test("findModel matches the provider and id pair, defaulting old snapshots to GripHub", () => {
  const models = [
    { id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.1 },
    { id: "glm-5.4", providerID: "opencode", healthy: true, creditsPerMillion: 2, floorCredits: 9 },
  ]
  expect(findModel(models, "glm-5.4", "griphub")?.floorCredits).toBe(0.1)
  expect(findModel(models, "glm-5.4", "opencode")?.floorCredits).toBe(9)
  expect(findModel([{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.1 }], "glm-5.4", "griphub"))
    .toBeDefined()
  expect(findModel(models, undefined, "griphub")).toBeUndefined()
})

test("available is the portal net figure or the gross balance minus reservations", () => {
  expect(availableCredits({ balance: 46.5 })).toBe(46.5)
  expect(availableCredits({ balance: 46.5, reserved: 0.6 })).toBe(45.9)
  expect(availableCredits({ balance: 46.5, reserved: 0.6, available: 45.44 })).toBe(45.44)
  expect(availableCredits({ balance: null, reserved: 0.6 })).toBeNull()
})

test("balance age marks ten minutes as stale and an absent time as unknown", () => {
  const at = Date.parse(freshBalance)
  expect(balanceAge({ balanceAt: freshBalance }, at + 60_000)).toBe(60_000)
  expect(isBalanceStale({ balanceAt: freshBalance }, at + BALANCE_MAX_AGE_MS - 1)).toBe(false)
  expect(isBalanceStale({ balanceAt: freshBalance }, at + BALANCE_MAX_AGE_MS)).toBe(true)
  expect(balanceAge({ balanceAt: null }, at)).toBeNull()
  expect(isBalanceStale({ balanceAt: null }, at)).toBe(true)
})

test("parse keeps portal status, reserved and available while older files stay valid", () => {
  const status: Status = { state: "network", at: new Date(now).toISOString(), retryAfterMs: 30_000 }
  const current: Snapshot = { ...snapshot, status, reserved: 0.6, available: 45.9 }
  expect(parse(current)).toEqual(current)
  // An older file without the new fields stays valid and keeps the old shape.
  expect(parse(snapshot)).not.toHaveProperty("status")
  expect(parse(snapshot)).not.toHaveProperty("reserved")
  expect(parse(snapshot)).not.toHaveProperty("available")
  // A broken category, a missing time or a non-number reservation is absent data, not a crash.
  expect(parse({ ...snapshot, status: { state: "weird", at: new Date(now).toISOString() } })?.status).toBeUndefined()
  expect(parse({ ...snapshot, status: { state: "auth" } })?.status).toBeUndefined()
  expect(parse({ ...snapshot, reserved: "0.6", available: null })?.reserved).toBeUndefined()
  expect(parse({ ...snapshot, status: { state: "ok", at: new Date(now).toISOString(), extra: "body" } })?.status)
    .toEqual({ state: "ok", at: new Date(now).toISOString() })
})

test("balance age labels stay live only inside the ten-minute window", () => {
  const at = Date.parse(freshBalance)
  expect(balanceAgeLabel({ balanceAt: freshBalance }, at + 8_000)).toBe("8 dtk lalu")
  expect(balanceAgeLabel({ balanceAt: freshBalance }, at + 2 * 60_000)).toBe("2 mnt lalu")
  expect(balanceAgeLabel({ balanceAt: freshBalance }, at + BALANCE_MAX_AGE_MS)).toBeUndefined()
  expect(balanceAgeLabel({ balanceAt: null }, at)).toBeUndefined()
  expect(balanceAgeLabel({ balanceAt: null, status: { state: "ok", at: freshBalance } }, at + 1_000)).toBe("1 dtk lalu")
  expect(balanceUpdatedLabel({ balanceAt: freshBalance }, at + 2 * 3_600_000)).toBe("diperbarui 2 jam lalu")
  expect(balanceUpdatedLabel({ balanceAt: null }, at)).toBeUndefined()
  // A failure time is not a balance time.
  expect(balanceUpdatedLabel({ balanceAt: null, status: { state: "auth", at: freshBalance } }, at)).toBeUndefined()
  // A failed portal makes a recent reading last-known, never live, and `/usage` stops claiming a refresh.
  expect(balanceAgeLabel({ balanceAt: freshBalance, status: { state: "auth", at: freshBalance } }, at + 1_000)).toBeUndefined()
  expect(balanceUpdatedLabel({ balanceAt: freshBalance, status: { state: "network", at: freshBalance } }, at + 1_000)).toBeUndefined()
  expect(balanceLastAgeLabel({ balanceAt: freshBalance, status: { state: "auth", at: freshBalance } }, at + 1_000)).toBeUndefined()
  expect(balanceLastAgeLabel({ balanceAt: freshBalance }, at + 2 * 60_000)).toBe("2 mnt lalu")
})

test("expiry and discount labels follow the seven-day warning window", () => {
  const later = (days: number) => new Date(now + days * 24 * 60 * 60_000).toISOString()
  expect(expiryLabel({ creditExpiresAt: later(3) }, now)).toMatch(/^hangus \d+ \S+ \(3 hari\)$/)
  expect(expiryLabel({ creditExpiresAt: later(3) }, now, true)).toMatch(/^hangus \d+ \S+$/)
  expect(expiryLabel({ creditExpiresAt: later(8) }, now)).toBeUndefined()
  expect(expiryLabel({ creditExpiresAt: later(-1) }, now)).toMatch(/\(lewat\)$/)
  // The 40-column form keeps the expired marker even though the date grows shorter.
  expect(expiryLabel({ creditExpiresAt: later(-1) }, now, true)).toMatch(/^\d{2}\/\d{2} \(lewat\)$/)
  expect(discountLabel({ discountRate: 0.03 })).toBe("diskon 3%")
  expect(discountLabel({ discountRate: null })).toBeUndefined()
  expect(discountLabel({ discountRate: 0 })).toBeUndefined()
})

test("the expiry notice fires once a day and upgrades at three days and after expiry", () => {
  const later = (days: number) => new Date(now + days * 24 * 60 * 60_000).toISOString()
  // Both warnings describe the same credit; only the stage and day count differ.
  const expiresAt = later(3)
  const week = { stage: "week", expiresAt, days: 6 } as const
  const soon = { stage: "soon", expiresAt, days: 2 } as const
  const expired = { stage: "expired", expiresAt, days: -1 } as const
  expect(expiryNotice({ creditExpiresAt: later(6) }, now)?.stage).toBe("week")
  expect(expiryNotice({ creditExpiresAt: later(2) }, now)?.stage).toBe("soon")
  expect(expiryNotice({ creditExpiresAt: later(-1) }, now)?.stage).toBe("expired")
  expect(expiryNotice({ creditExpiresAt: later(9) }, now)).toBeUndefined()
  expect(expiryNotice({ creditExpiresAt: null }, now)).toBeUndefined()
  const state = { day: "2026-12-16", expiresAt: week.expiresAt, stages: ["week"] }
  expect(expiryNoticeDue(undefined, week, "2026-12-16")).toBe(true)
  expect(expiryNoticeDue(state, week, "2026-12-16")).toBe(false)
  // The stage fires once for this credit date, not once a day for a week.
  expect(expiryNoticeDue(state, week, "2026-12-17")).toBe(false)
  // A different expiry date is a different credit and starts the warnings over.
  expect(expiryNoticeDue({ ...state, expiresAt: later(30) }, week, "2026-12-16")).toBe(true)
  // The three-day warning is a second, more urgent notice, not a repeat of the seven-day one.
  expect(expiryNoticeDue(state, soon, "2026-12-17")).toBe(true)
  expect(expiryNoticeDue({ ...state, stages: ["week", "soon"] }, soon, "2026-12-17")).toBe(false)
  // Neither stage may stack twice on the day already used.
  expect(expiryNoticeDue(state, soon, "2026-12-16")).toBe(false)
  // The expired toast still fires after H-3 was sent, exactly once.
  const warned = { day: "2026-12-17", expiresAt, stages: ["week", "soon"] }
  expect(expiryNoticeDue(warned, expired, "2026-12-20")).toBe(true)
  expect(expiryNoticeDue({ ...warned, stages: ["week", "soon", "expired"] }, expired, "2026-12-21")).toBe(false)
})

test("portal failures map to one short line", () => {
  const at = new Date(now).toISOString()
  expect(portalError(undefined)).toBeUndefined()
  expect(portalError({ state: "ok", at })).toBeUndefined()
  expect(portalError({ state: "auth", at })).toBe("key ditolak — /connect")
  expect(portalError({ state: "network", at })).toBe("portal tidak terjangkau")
  expect(portalError({ state: "network", at, retryAfterMs: 30_000 })).toBe("mencoba lagi…")
  expect(portalError({ state: "timeout", at })).toBe("portal tidak terjangkau")
  expect(portalError({ state: "cloudflare", at })).toBe("portal memblokir permintaan")
  expect(portalError({ state: "unknown", at })).toBe("portal tidak terjangkau")
})

test("the status line shows the balance and health from a snapshot", async () => {
  const output = await frame(snapshot)
  expect(output).toContain("● up")
  expect(output).toContain("sisa")
  expect(output).toContain("46,5 kr")
  expect(output).toContain("Rp13.950")
})

test("the status line stays hidden without a snapshot or a connection state", async () => {
  const output = await frame()
  expect(output).not.toContain("saldo")
  expect(output).not.toContain("Rp")
})

test("a connected home without a snapshot says the balance is loading", async () => {
  expect((await frame(undefined, { connection: "connected" })).trim()).toBe("● … · memuat saldo…")
  expect((await frame(undefined, { connection: "connected" }, 40)).trim()).toBe("● … · memuat saldo…")
})

test("a missing connection is named instead of an unknown balance", async () => {
  expect((await frame(undefined, { connection: "disconnected" })).trim()).toBe("○ belum terhubung")
  expect((await frame(undefined, { connection: "disconnected" }, 40)).trim()).toBe("○ belum terhubung")
})

test("an unfinished integration check is named without inventing a balance", async () => {
  expect((await frame(undefined, { connection: "checking" })).trim()).toBe("○ memeriksa GripHub…")
})

test("a rejected key says /connect instead of a balance that never loads", async () => {
  for (const width of [80, 40]) {
    const output = await frame(portalSnapshot("auth"), {}, width)
    expect(output.trim()).toBe("○ key ditolak — /connect")
    expect(output).not.toContain("saldo")
    expect(output).not.toContain("memuat")
  }
})

test("portal failures name the outage and the retry state", async () => {
  expect((await frame(portalSnapshot("network"))).trim()).toBe("○ portal tidak terjangkau")
  expect((await frame(portalSnapshot("network", { retryAfterMs: 30_000 }))).trim()).toBe("○ mencoba lagi…")
  expect((await frame(portalSnapshot("timeout"), {}, 40)).trim()).toBe("○ portal tidak terjangkau")
  expect((await frame(portalSnapshot("cloudflare"), {}, 40)).trim()).toBe("○ portal memblokir permintaan")
})

test("the status line reads health from the selected provider and model pair", async () => {
  const duplicate: Snapshot = {
    ...snapshot,
    models: [
      { id: "glm-5.4", providerID: "opencode", healthy: true, creditsPerMillion: 2, floorCredits: 1 },
      { id: "glm-5.4", providerID: "griphub", healthy: false, creditsPerMillion: 2, floorCredits: 1 },
    ],
  }
  expect((await frame(duplicate, { model: "glm-5.4", providerID: "griphub" })).trim()).toContain("○ down")
  expect((await frame(duplicate, { model: "glm-5.4", providerID: "opencode" })).trim()).not.toContain("○ down")
})

test("a fresh balance shows how old the reading is", async () => {
  const fresh: Snapshot = { ...snapshot, balanceAt: new Date(Date.now() - 8_000).toISOString() }
  expect((await frame(fresh)).trim()).toContain("sisa 46,5 kr · 8 dtk lalu")
})

test("expiry and discount follow the balance and keep 40 columns inside the terminal", async () => {
  const later = (days: number) => new Date(Date.now() + days * 24 * 60 * 60_000).toISOString()
  const expiring: Snapshot = { ...snapshot, discountRate: 0.03, creditExpiresAt: later(3) }
  const wide = (await frame(expiring)).trim()
  expect(wide).toContain("sisa 46,5 kr")
  expect(wide).toContain("(3 hari)")
  expect(wide).toContain("diskon 3%")
  expect(stringWidth(wide)).toBeLessThanOrEqual(76)
  const narrow = (await frame(expiring, {}, 40)).trim()
  expect(narrow).toContain("sisa 46,5 kr")
  expect(narrow).toContain("hangus")
  expect(narrow).not.toContain("(3 hari)")
  expect(narrow).not.toContain("diskon")
  expect(stringWidth(narrow)).toBeLessThanOrEqual(38)
})

test("an already expired credit keeps its marker at 80 and 40 columns", async () => {
  const expired: Snapshot = {
    ...snapshot,
    creditExpiresAt: new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
  }
  const wide = (await frame(expired)).trim()
  expect(wide).toContain("(lewat)")
  expect(wide).toContain("hangus")
  const narrow = (await frame(expired, {}, 40)).trim()
  expect(narrow).toContain("(lewat)")
  expect(narrow).not.toContain("hangus")
  expect(stringWidth(narrow)).toBeLessThanOrEqual(38)
})

test("reserved credits are shown as the available balance at Home", async () => {
  const reserved: Snapshot = { ...snapshot, balance: 46.5, reserved: 0.6, available: 45.9 }
  expect((await frame(reserved)).trim()).toContain("sisa 45,9 kr")
  // A status failure still outranks the number, so the line never claims a live balance.
  const failed: Snapshot = { ...reserved, status: { state: "auth", at: new Date().toISOString() } }
  expect((await frame(failed)).trim()).toBe("○ key ditolak — /connect")
})

test("the status line appends the selected model and effort", async () => {
  const output = await frame(snapshot, { model: "glm-5.4", effort: "high" })
  expect(output.trim()).toBe("● up · sisa 46,5 kr · 1 mnt lalu · Rp13.950 · glm-5.4 · high")
})

test("unknown model and effort are omitted from the status line", async () => {
  const output = await frame(snapshot)
  expect(output.trim()).toBe("● up · sisa 46,5 kr · 1 mnt lalu · Rp13.950")
})

test("the status line appends the newest request after a fresh balance", async () => {
  expect((await frame(billable)).trim()).toBe(
    "● up · sisa 45,44 kr · 1 mnt lalu · Rp13.632 · terakhir 0,1 kr (floor)",
  )
})

test("a stale balance keeps the last-known label and still names the newest request", async () => {
  const stale: Snapshot = { ...billable, balanceAt: staleBalance, balance: 41 }
  expect((await frame(stale)).trim()).toBe(
    "● up · saldo terakhir 41 kr / Rp12.300 · terakhir 0,1 kr (floor)",
  )
})

test("a narrow status line drops the newest request before the balance", async () => {
  const output = await frame(billable, {}, 40)
  expect(output).toContain("sisa 45,44 kr · Rp13.632")
  expect(output).not.toContain("terakhir")
})

test("a narrow stale status line keeps only the last-known balance", async () => {
  const output = await frame({ ...billable, balanceAt: staleBalance, balance: 45.44 }, {}, 40)
  expect(output).toContain("saldo terakhir 45,44 kr")
  expect(output).not.toContain("Rp")
  expect(output).not.toContain("terakhir 0,1")
})

test("a request that did not hit the floor has no floor tag", async () => {
  const plain: Snapshot = {
    ...billable,
    billing: {
      ...billing,
      requests: [{ ...billingRequest, creditsCharged: 0.25, floorMinimum: 0.1, atFloor: false }],
    },
  }
  expect((await frame(plain)).trim()).toBe("● up · sisa 45,44 kr · 1 mnt lalu · Rp13.632 · terakhir 0,25 kr")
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

test("an unknown balance time is stale and a pending balance says it is loading", async () => {
  const unknown: Snapshot = { ...snapshot, balanceAt: null, balance: 41 }
  expect((await frame(unknown)).trim()).toBe("● up · saldo terakhir 41 kr / Rp12.300")

  const missing: Snapshot = { ...snapshot, balanceAt: null, balance: null }
  expect((await frame(missing)).trim()).toBe("● up · memuat saldo…")
})
