/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../src/config"
import { ThemeProvider } from "../src/context/theme"
import type { Snapshot } from "../src/griphub-usage"
import { GriphubBalanceNotice, isGriphubBalanceError } from "../src/routes/session/griphub-balance-notice"
import { emptyThemeSource } from "./fixture/fixture"
import { TestTuiContexts } from "./fixture/tui-environment"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"

const now = new Date().toISOString()
const exhausted: Snapshot = {
  updatedAt: now,
  balanceAt: now,
  balance: 0.04,
  discountRate: null,
  creditExpiresAt: null,
  models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.1 }],
}
const message = { model: { providerID: "griphub", id: "glm-5.4" } }

async function frame(usage: Snapshot | undefined, width: number) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <GriphubBalanceNotice message={message} usage={() => usage} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width, height: 12 },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    await app.dispose()
  }
}

test("a GripHub 402 names the balance, the floor and every next step", async () => {
  for (const width of [80, 40]) {
    const output = await frame(exhausted, width)
    expect(output).toContain("Saldo GripHub tidak mencukupi")
    expect(output).toContain("sisa 0,04 kr · floor 0,1 kr")
    expect(output).toContain("/usage")
    expect(output).toContain("/models")
    expect(output).toContain("Isi saldo:")
    expect(output).toContain("griphubrouter.web.id/portal")
  }
})

test("an exhausted account uses the net available balance and labels a stale reading", async () => {
  const stale: Snapshot = {
    ...exhausted,
    balance: 0.64,
    reserved: 0.6,
    available: 0.04,
    balanceAt: new Date(Date.now() - 20 * 60_000).toISOString(),
  }
  const output = await frame(stale, 80)
  expect(output).toContain("saldo terakhir 0,04 kr")
  expect(output).not.toContain("sisa 0,04")
  expect(output).toContain("20 mnt lalu")
})

test("without a snapshot the notice points at /usage instead of inventing a balance", async () => {
  const output = await frame(undefined, 40)
  expect(output).toContain("Buka /usage untuk saldo terkini.")
  expect(output).not.toContain("sisa ")
})

test("only a GripHub refusal gets the GripHub balance notice", () => {
  expect(
    isGriphubBalanceError(
      { type: "provider.quota", message: "Saldo kredit GripHub tidak mencukupi untuk melanjutkan.", status: 402 },
      "griphub",
    ),
  ).toBe(true)
  expect(isGriphubBalanceError({ type: "provider.quota", message: "Payment required", status: 402 }, "griphub")).toBe(
    true,
  )
  expect(isGriphubBalanceError({ type: "provider.quota", message: "Quota exceeded", status: 402 }, "google")).toBe(
    false,
  )
  // The message branch is GripHub-only too; another provider's 402 must never borrow this notice.
  expect(
    isGriphubBalanceError(
      { type: "provider.quota", message: "Saldo kredit GripHub tidak mencukupi untuk melanjutkan.", status: 402 },
      "google",
    ),
  ).toBe(false)
  expect(
    isGriphubBalanceError(
      { type: "provider.quota", message: "Saldo kredit GripHub tidak mencukupi untuk melanjutkan.", status: 500 },
      "opencode",
    ),
  ).toBe(false)
  expect(isGriphubBalanceError(undefined, "griphub")).toBe(false)
})
