import { expect, test } from "bun:test"
import { DialogUsage, requestRow } from "../../src/component/usage"
import type { BillingRequest, Snapshot } from "../../src/griphub-usage"
import { stringWidth } from "../../src/util/string-width"
import { model, renderLocal } from "../fixture/local"
import { directory, json } from "../fixture/tui-client"
import { until } from "../fixture/turn"

const now = new Date("2026-12-15T10:00:00.000Z").getTime()

const floorRequest: BillingRequest = {
  id: 2,
  model: "claude-opus-4",
  timestamp: "2026-12-15T09:30:00.000Z",
  status: "success",
  creditsCharged: 0.6,
  floorMinimum: 0.6,
  tokenCredits: 0.42,
  inputTokens: 1000,
  outputTokens: 200,
  reasoningTokens: 0,
  cacheTokens: 0,
  atFloor: true,
}

const volumeRequest: BillingRequest = {
  id: 1,
  model: "gpt-5.1",
  timestamp: "2026-12-15T09:00:00.000Z",
  status: "error",
  creditsCharged: 1.234,
  floorMinimum: 0.5,
  tokenCredits: 1.234,
  inputTokens: 2000,
  outputTokens: 400,
  reasoningTokens: 0,
  cacheTokens: 0,
  atFloor: false,
}

function snapshot(input: { stale: boolean; requests?: readonly BillingRequest[] }): Snapshot {
  const billing =
    input.requests === undefined
      ? undefined
      : {
          updatedAt: new Date(now).toISOString(),
          polledAt: new Date(now).toISOString(),
          requests: input.requests,
          sessions: {
            ses_1: {
              credits: 1.234,
              exact: false,
              updatedAt: new Date(now).toISOString(),
              last: input.requests[1],
            },
          },
        }
  return {
    updatedAt: new Date(now).toISOString(),
    // Staleness is measured against the wall clock, so the reading age is relative to now rather than `now`.
    balanceAt: new Date(Date.now() - (input.stale ? 20 * 60_000 : 30_000)).toISOString(),
    balance: 46.04,
    discountRate: 0.03,
    creditExpiresAt: "2027-01-12T00:00:00.000Z",
    models: [],
    ...(billing ? { billing } : {}),
  }
}

const griphub = { ...model("gpt-5.1"), providerID: "griphub", name: "GPT-5.1" }

function signedOut(url: URL) {
  if (url.pathname !== "/api/experimental/usage/limits") return
  return json({ location: { directory }, data: null })
}

const griphubIntegration = {
  id: "griphub",
  name: "GripHub",
  methods: [{ type: "key", label: "API key" }],
  connections: [{ type: "credential", id: "cred_gh", label: "GripHub", active: true }],
}

// The `/usage` branch follows the stored GripHub connection, even while its model catalog is still empty.
function griphubConnected(url: URL) {
  if (url.pathname === "/api/integration")
    return json({ location: { directory }, data: [griphubIntegration] })
  return signedOut(url)
}

test("renders GripHub balance, expiry and floor requests instead of a Console login", async () => {
  await using setup = await renderLocal({ models: [griphub], fetch: griphubConnected })
  setup.resize(80, 30)
  setup.route.navigate({ type: "session", sessionID: "ses_1" })
  setup.dialog.replace(() => <DialogUsage snapshot={snapshot({ stale: true, requests: [floorRequest, volumeRequest] })} />)
  await until(async () => {
    await setup.renderOnce()
    return setup.captureCharFrame().includes("Dashboard GripHub")
  })

  const frame = setup.captureCharFrame()
  expect(frame).toContain("Pemakaian GripHub")
  expect(frame).toContain("saldo terakhir 46,04 kr")
  expect(frame).toContain("Rp13.812")
  expect(frame).toContain("hangus")
  expect(frame).toContain("diskon 3%")
  expect(frame).toContain("sesi ini ≈")
  expect(frame).toContain("2 terakhir")
  expect(frame).toContain("floor")
  expect(frame).toContain("gagal")
  expect(frame).toContain("https://griphubrouter.web.id/portal")
  expect(frame).not.toContain("OpenCode Console")
})

test("shows a live balance without the stale label", async () => {
  await using setup = await renderLocal({ models: [griphub], fetch: griphubConnected })
  setup.dialog.replace(() => <DialogUsage snapshot={snapshot({ stale: false, requests: [volumeRequest] })} />)
  await until(async () => {
    await setup.renderOnce()
    return setup.captureCharFrame().includes("1 terakhir")
  })

  const frame = setup.captureCharFrame()
  expect(frame).toContain("saldo 46,04 kr")
  expect(frame).not.toContain("saldo terakhir")
  expect(requestRow(volumeRequest, 40).floor).toBeUndefined()
  expect(requestRow(floorRequest, 40).floor).toBe("floor")
})

test("banners a rejected key with the reading age and reserved credits", async () => {
  const base = snapshot({ stale: false, requests: [volumeRequest] })
  const rejected: Snapshot = {
    ...base,
    status: {
      state: "auth",
      at: new Date().toISOString(),
      ...(base.balanceAt ? { lastSuccessAt: base.balanceAt } : {}),
    },
    reserved: 0.6,
    available: 45.44,
  }
  await using setup = await renderLocal({ models: [griphub], fetch: griphubConnected })
  setup.resize(80, 30)
  setup.dialog.replace(() => <DialogUsage snapshot={rejected} />)
  await until(async () => {
    await setup.renderOnce()
    return setup.captureCharFrame().includes("Dashboard GripHub")
  })

  const frame = setup.captureCharFrame()
  expect(frame).toContain("⚠ key ditolak — /connect")
  expect(frame).toContain("saldo terakhir 46,04 kr")
  expect(frame).toContain("Rp13.812")
  // The reading age is omitted right after the failure; the reserved and net amounts carry the state instead.
  expect(frame).not.toContain("diperbarui 0 dtk lalu")
  expect(frame).toContain("sisa 45,44 kr")
  expect(frame).toContain("0,6 kr direservasi")
  expect(frame).toContain("1 terakhir")
})

test("names an unreachable portal and its retry state", async () => {
  const base = snapshot({ stale: true })
  const offline: Snapshot = {
    ...base,
    status: { state: "network", at: new Date().toISOString(), retryAfterMs: 30_000 },
  }
  await using setup = await renderLocal({ models: [griphub], fetch: griphubConnected })
  setup.dialog.replace(() => <DialogUsage snapshot={offline} />)
  await until(async () => {
    await setup.renderOnce()
    return setup.captureCharFrame().includes("Dashboard GripHub")
  })

  const frame = setup.captureCharFrame()
  expect(frame).toContain("⚠ mencoba lagi…")
  expect(frame).toContain("saldo terakhir 46,04 kr")
})

test("renders without billing data", async () => {
  await using setup = await renderLocal({ models: [griphub], fetch: griphubConnected })
  setup.dialog.replace(() => <DialogUsage snapshot={snapshot({ stale: false })} />)
  await until(async () => {
    await setup.renderOnce()
    return setup.captureCharFrame().includes("saldo 46,04 kr")
  })

  const frame = setup.captureCharFrame()
  expect(frame).toContain("Belum ada request terbaru.")
  expect(frame).not.toContain("terakhir")
})

test("keeps 40 columns from overflowing", async () => {
  await using setup = await renderLocal({ models: [griphub], fetch: griphubConnected })
  setup.resize(40, 30)
  const long = { ...volumeRequest, model: "very-long-model-name-for-narrow" }
  setup.dialog.replace(() => <DialogUsage snapshot={snapshot({ stale: true, requests: [long, floorRequest] })} />)
  await until(async () => {
    await setup.renderOnce()
    return setup.captureCharFrame().includes("2 terakhir")
  })

  const frame = setup.captureCharFrame()
  expect(frame.split("\n").every((line) => stringWidth(line) <= 40)).toBe(true)
  expect(frame).toContain("…")
  expect(frame).not.toContain("very-long-model-name-for-narrow")
  // The dialog insets leave 30 cells for a row at a 40-column terminal.
  expect(stringWidth(requestRow(long, 30).text)).toBeLessThanOrEqual(30)
  expect(stringWidth(requestRow(floorRequest, 30).text)).toBeLessThanOrEqual(30)
})

test("prepares GripHub's catalog when the credential exists but no models arrived", async () => {
  await using setup = await renderLocal({ models: [], fetch: griphubConnected })
  setup.dialog.replace(() => <DialogUsage />)
  const frame = await setup.waitForFrame((frame) => frame.includes("Menyiapkan katalog GripHub…"))

  expect(frame).toContain("Pemakaian GripHub")
  expect(frame).toContain("Coba lagi")
  expect(frame).toContain("Kembali ke /connect")
  expect(frame).not.toContain("Masuk ke OpenCode Console")
})

test("keeps the Console usage flow for non-GripHub workspaces", async () => {
  await using setup = await renderLocal({ fetch: signedOut })
  setup.dialog.replace(() => <DialogUsage />)
  await until(async () => {
    await setup.renderOnce()
    return setup.captureCharFrame().includes("OpenCode Console")
  })

  const frame = setup.captureCharFrame()
  expect(frame).toContain("Masuk ke OpenCode Console dengan /connect")
  expect(frame).not.toContain("Pemakaian GripHub")
})
