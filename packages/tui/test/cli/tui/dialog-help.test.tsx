/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import { ConfigProvider } from "../../../src/config"
import { Keymap } from "../../../src/context/keymap"
import { ThemeProvider } from "../../../src/context/theme"
import { DialogHelp } from "../../../src/ui/dialog-help"
import { stringWidth } from "../../../src/util/string-width"
import { DialogProvider, useDialog } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { emptyThemeSource } from "../../fixture/fixture"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

function Fixture() {
  const dialog = useDialog()
  onMount(() => dialog.replace(() => <DialogHelp />))
  return null
}

async function frame(width: number) {
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <Keymap.Provider>
            <ThemeProvider mode="dark" source={emptyThemeSource}>
              <ToastProvider>
                <DialogProvider>
                  <Fixture />
                </DialogProvider>
              </ToastProvider>
            </ThemeProvider>
          </Keymap.Provider>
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

test("help sums up starting, cost, balance and shortcuts in Indonesian", async () => {
  for (const width of [80, 40]) {
    const output = await frame(width)
    expect(output).toContain("Bantuan")
    expect(output).toContain("Mulai")
    expect(output).toContain("Biaya & kredit")
    expect(output).toContain("/usage")
    expect(output).toContain("griphubrouter.web.id/portal")
    expect(output).toContain("Pintasan")
    expect(output).toContain("request terakhir")
    // `/usage` shows the balance and a few requests, not a per-model price list.
    expect(output).not.toContain("harga per model")
    expect(output).not.toContain("harga")
    expect(output).not.toContain("Press")
    for (const line of output.split("\n")) expect(stringWidth(line)).toBeLessThanOrEqual(width)
  }
})
