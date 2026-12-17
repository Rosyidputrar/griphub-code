/** @jsxImportSource @opentui/solid */
import { InputRenderable, TextareaRenderable } from "@opentui/core"
import type { FormFields, LocationRef } from "@opencode/client"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { onMount } from "solid-js"
import { DialogIntegration } from "../../../src/component/dialog-integration"
import { stringWidth } from "../../../src/util/string-width"
import { ConfigProvider } from "../../../src/config"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider, useData } from "../../../src/context/data"
import { Keymap } from "../../../src/context/keymap"
import { LocationProvider, useLocation } from "../../../src/context/location"
import { ThemeProvider } from "../../../src/context/theme"
import { DIALOG_INSET, DialogProvider, dialogWidthFor, useDialog } from "../../../src/ui/dialog"
import { Toast, ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource } from "../../fixture/fixture"
import { createApi, createEventStream, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("renders account management with an uncategorized add row and marks the active credential", async () => {
  const fixture = await renderIntegration()

  try {
    const frame = fixture.app.captureCharFrame()
    const lines = frame.split("\n")

    expect(frame.indexOf("Tambah akun")).toBeLessThan(frame.indexOf("Akun tersimpan"))
    expect(frame.indexOf("Akun tersimpan")).toBeLessThan(frame.indexOf("Personal"))
    expect(frame.indexOf("Personal")).toBeLessThan(frame.indexOf("Work"))
    // The detected environment key is listed after the stored accounts, named by its variable and marked "env".
    expect(frame.indexOf("Work")).toBeLessThan(frame.indexOf("Dari environment"))
    expect(frame.indexOf("Dari environment")).toBeLessThan(frame.indexOf("$OPENAI_API_KEY"))
    const envLine = lines.find((line) => line.includes("$OPENAI_API_KEY"))
    expect(envLine).toContain("env")
    expect(lines.find((line) => line.includes("Personal"))).toContain("\u25cf")
    expect(lines.find((line) => line.includes("Work"))).not.toContain("\u25cf")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("opens the key connection prompt from the initially focused add account row", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("API key") && !frame.includes("Akun tersimpan"))

    expect(fixture.requests).toEqual([])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("skips hidden authentication fields and sends their defaults", async () => {
  const fixture = await renderIntegration(undefined, [
    { type: "string", key: "server", title: "Console URL", hidden: true, default: "https://example.com/console" },
    { type: "string", key: "optional", hidden: true },
  ])

  try {
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.app.renderer.currentFocusedEditor instanceof TextareaRenderable)
    expect(fixture.app.captureCharFrame()).not.toContain("Console URL")
    await fixture.app.mockInput.typeText("test-key")
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.requests.length === 1)
    expect(fixture.requests).toEqual([
      {
        method: "POST",
        path: "/api/integration/openai/connect/key",
        body: { key: "test-key", answer: { server: "https://example.com/console" } },
      },
    ])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("trims spaces and a pasted newline from the key before saving it", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.app.renderer.currentFocusedEditor instanceof TextareaRenderable)
    await fixture.app.mockInput.pasteBracketedText("  test-key\n")
    const textarea = fixture.app.renderer.currentFocusedEditor
    if (!(textarea instanceof TextareaRenderable)) throw new Error("expected focused key prompt")
    // The paste keeps its padding and line break, so trimming is what saves the bare key.
    expect(textarea.plainText).toBe("  test-key\n")

    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.requests.length === 1)

    expect(fixture.requests).toEqual([
      {
        method: "POST",
        path: "/api/integration/openai/connect/key",
        body: { key: "test-key" },
      },
    ])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("rejects an empty key with a message instead of saving it", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.app.renderer.currentFocusedEditor instanceof TextareaRenderable)
    fixture.app.mockInput.pressEnter()

    const frame = await fixture.app.waitForFrame((frame) => frame.includes("API key tidak boleh kosong."))
    expect(fixture.requests).toEqual([])
    expect(frame).toContain("API key")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("keeps the key prompt busy while saving so a second Enter cannot submit twice", async () => {
  let release!: () => void
  const hold = new Promise<void>((resolve) => (release = resolve))
  const fixture = await renderIntegration(undefined, undefined, undefined, { hold })

  try {
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.app.renderer.currentFocusedEditor instanceof TextareaRenderable)
    await fixture.app.mockInput.typeText("test-key")
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.requests.length === 1)
    await fixture.app.waitForFrame((frame) => frame.includes("Menyimpan key…"))

    fixture.app.mockInput.pressEnter()
    await fixture.app.renderOnce()
    expect(fixture.requests).toHaveLength(1)

    release()
    await fixture.app.waitFor(() => fixture.reads.model > 0)
  } finally {
    release()
    fixture.app.renderer.destroy()
  }
})

test("points a GripHub key prompt at the dashboard's API keys page", async () => {
  const fixture = await renderIntegration(undefined, undefined, undefined, {
    integrationID: "griphub",
    name: "GripHub Router",
    methodLabel: "GripHub API key",
  })

  try {
    fixture.app.mockInput.pressEnter()
    const frame = await fixture.app.waitForFrame(
      (frame) => frame.includes("Dashboard → API Keys") && frame.includes("https://griphubrouter.web.id/portal"),
    )

    expect(frame).toContain("GripHub API key")
    expect(frame).toContain("Buat atau salin API key")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("saves a GripHub key, waits for its catalog, and filters the picker to GripHub", async () => {
  const captured: Array<string | undefined> = []
  const fixture = await renderIntegration(undefined, undefined, undefined, {
    integrationID: "griphub",
    name: "GripHub Router",
    methodLabel: "GripHub API key",
    onConnected: (id) => captured.push(id),
  })

  try {
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.app.renderer.currentFocusedEditor instanceof TextareaRenderable)
    await fixture.app.mockInput.typeText("  gh-key  ")
    fixture.app.mockInput.pressEnter()

    await fixture.app.waitForFrame((frame) => frame.includes("Key disimpan. Menunggu katalog GripHub…"))
    // The key never reaches the toast or the dialog's copy, only the request body.
    const toastLine = fixture.app.captureCharFrame().split("\n").find((line) => line.includes("Key disimpan"))
    expect(toastLine).not.toContain("gh-key")
    expect(fixture.requests).toEqual([
      { method: "POST", path: "/api/integration/griphub/connect/key", body: { key: "gh-key" } },
    ])
    await fixture.app.waitFor(() => captured.length === 1)
    // No provider has loaded yet, so an undefined ID would open the global picker and list OpenCode's free models.
    expect(captured).toEqual(["griphub"])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("switches the selected account with enter and keeps the reactive account manager open", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressEnter()

    await fixture.app.waitForFrame((frame) => {
      const line = frame.split("\n").find((entry) => entry.includes("Work"))
      return frame.includes("Akun tersimpan") && line?.includes("\u25cf") === true
    })

    expect(fixture.requests).toEqual([{ method: "POST", path: "/api/credential/cred_work/activate" }])
    expect(fixture.accounts.map((account) => account.id)).toEqual(["cred_work", "cred_personal"])
    const frame = fixture.app.captureCharFrame()
    expect(frame.indexOf("Personal")).toBeLessThan(frame.indexOf("Work"))
    expect(fixture.reads.integration).toBe(1)
    expect(fixture.reads.model).toBeGreaterThan(0)
    expect(fixture.reads.provider).toBeGreaterThan(0)
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("does not refetch when selecting the already-active account", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressEnter()

    expect(fixture.requests).toEqual([])
    expect(fixture.reads.model).toBe(0)
    expect(fixture.reads.provider).toBe(0)
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("offers keluar for stored accounts and no account actions on an environment row", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressArrow("down")
    const frame = await fixture.app.waitForFrame((frame) => frame.includes("keluar") && frame.includes("ganti nama"))
    expect(frame).toContain("Personal")

    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressArrow("down")
    await fixture.app.waitForFrame((frame) => !frame.includes("keluar") && !frame.includes("ganti nama"))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("renames the selected account through a prefilled prompt and reopens the account manager", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressKey("r", { ctrl: true })
    await fixture.app.waitFor(() => fixture.app.renderer.currentFocusedEditor instanceof TextareaRenderable)

    const textarea = fixture.app.renderer.currentFocusedEditor
    if (!(textarea instanceof TextareaRenderable)) throw new Error("expected focused rename prompt")
    expect(textarea.plainText).toBe("Work")

    await fixture.app.mockInput.typeText(" Account")
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("Akun tersimpan") && frame.includes("Work Account"))

    expect(fixture.requests).toEqual([
      { method: "PATCH", path: "/api/credential/cred_work", body: { label: "Work Account" } },
    ])
    expect(fixture.accounts.find((account) => account.id === "cred_work")?.label).toBe("Work Account")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("requires delete confirmation and preserves the account manager when another credential remains", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressKey("d", { ctrl: true })

    expect(fixture.requests).toEqual([])

    fixture.app.mockInput.pressKey("d", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("Akun tersimpan") && !frame.includes("Work"))

    expect(fixture.requests).toEqual([{ method: "DELETE", path: "/api/credential/cred_work" }])
    expect(fixture.accounts).toEqual([{ type: "credential", method: "key", id: "cred_personal", label: "Personal" }])
    // Removing an account also drops what it contributed to the picker and the balance display.
    await fixture.app.waitFor(() => fixture.reads.model > 0 && fixture.reads.provider > 0)
    expect(fixture.reads.model).toBeGreaterThan(0)
    expect(fixture.reads.provider).toBeGreaterThan(0)
    expect(fixture.app.captureCharFrame()).toContain("Tambah akun")
    expect(fixture.app.captureCharFrame()).toContain("Personal")
  } finally {
    fixture.app.renderer.destroy()
  }
})

const acme: Account = {
  type: "credential",
  method: "oauth",
  id: "cred_acme",
  label: "alice@acme.test · Acme SSO",
  experimental: { identity: "Acme SSO" },
}

test("offers neither another account nor a rename for an identity's sign-in", async () => {
  const fixture = await renderIntegration(undefined, undefined, [acme])

  try {
    const frame = fixture.app.captureCharFrame()
    expect(frame).not.toContain("Tambah akun")
    expect(frame).toContain("alice@acme.test · Acme SSO")
    expect(frame).toContain("keluar")
    expect(frame).not.toContain("ganti nama")

    fixture.app.mockInput.pressKey("r", { ctrl: true })
    await fixture.app.renderOnce()
    expect(fixture.app.captureCharFrame()).not.toContain("Ganti nama akun")
    expect(fixture.requests).toEqual([])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("says that removing an identity's shared sign-in signs out everywhere", async () => {
  const fixture = await renderIntegration(undefined, undefined, [acme])

  try {
    fixture.app.mockInput.pressKey("d", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("lagi untuk keluar dari Acme SSO"))
    expect(fixture.requests).toEqual([])

    fixture.app.mockInput.pressKey("d", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("Keluar dari Acme SSO di semua akun"))
    expect(fixture.requests).toEqual([{ method: "DELETE", path: "/api/credential/cred_acme" }])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("disconnecting the last GripHub key closes the manager and refreshes models and providers", async () => {
  const fixture = await renderIntegration(
    undefined,
    undefined,
    [{ type: "credential", method: "key", id: "cred_grip", label: "GripHub Router" }],
    { integrationID: "griphub", name: "GripHub Router" },
  )

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressKey("d", { ctrl: true })
    expect(fixture.requests).toEqual([])

    fixture.app.mockInput.pressKey("d", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("GripHub diputuskan"))
    await fixture.app.waitFor(() => fixture.reads.model > 0 && fixture.reads.provider > 0)

    expect(fixture.requests).toEqual([{ method: "DELETE", path: "/api/credential/cred_grip" }])
    expect(fixture.reads.model).toBeGreaterThan(0)
    expect(fixture.reads.provider).toBeGreaterThan(0)
    expect(fixture.app.captureCharFrame()).not.toContain("Akun tersimpan")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("renames the account label rather than its delete-confirmation message", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressKey("d", { ctrl: true })
    await fixture.app.waitForFrame((frame) => frame.includes("lagi untuk keluar"))

    fixture.app.mockInput.pressKey("r", { ctrl: true })
    await fixture.app.waitFor(() => fixture.app.renderer.currentFocusedEditor instanceof TextareaRenderable)

    const textarea = fixture.app.renderer.currentFocusedEditor
    if (!(textarea instanceof TextareaRenderable)) throw new Error("expected focused rename prompt")
    expect(textarea.plainText).toBe("Work")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("marks the remaining account active after deleting the active credential", async () => {
  const fixture = await renderIntegration()

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressKey("d", { ctrl: true })
    fixture.app.mockInput.pressKey("d", { ctrl: true })

    await fixture.app.waitForFrame((frame) => {
      const line = frame.split("\n").find((entry) => entry.includes("Work"))
      return !frame.includes("Personal") && line?.includes("\u25cf") === true
    })

    expect(fixture.requests).toEqual([{ method: "DELETE", path: "/api/credential/cred_personal" }])
    expect(fixture.accounts).toEqual([{ type: "credential", method: "key", id: "cred_work", label: "Work" }])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("hides account rename and delete actions while the add account row is selected", async () => {
  const fixture = await renderIntegration()

  try {
    expect(fixture.app.captureCharFrame()).not.toContain("ganti nama")
    expect(fixture.app.captureCharFrame()).not.toContain("keluar")

    fixture.app.mockInput.pressKey("r", { ctrl: true })
    fixture.app.mockInput.pressKey("d", { ctrl: true })
    fixture.app.mockInput.pressKey("d", { ctrl: true })

    expect(fixture.requests).toEqual([])
    expect(fixture.app.renderer.currentFocusedEditor).toBeInstanceOf(InputRenderable)
    expect(fixture.app.captureCharFrame()).toContain("Akun tersimpan")

    fixture.app.mockInput.pressArrow("down")
    await fixture.app.waitForFrame((frame) => frame.includes("ganti nama") && frame.includes("keluar"))

    fixture.app.mockInput.pressArrow("up")
    await fixture.app.waitForFrame((frame) => !frame.includes("ganti nama") && !frame.includes("keluar"))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("uses the active location for integration data without scoping credential requests", async () => {
  const location = { directory: "/remote/project" }
  const fixture = await renderIntegration(location)

  try {
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressEnter()

    await fixture.app.waitFor(() => fixture.requests.length === 1)
    expect(fixture.locations).toContainEqual(location)
    expect(fixture.locations.at(-1)).toEqual(location)
    expect(fixture.credentialQueries).toEqual([""])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("localizes the connect menu", async () => {
  await using fixture = await renderMenu(undefined, { width: 100, height: 40 })
  await fixture.app.waitForFrame((frame) => frame.includes("Hubungkan integrasi"))

  const frame = fixture.app.captureCharFrame()
  expect(frame).toContain("Hubungkan integrasi")
  expect(frame).toContain("Populer")
  expect(frame).toContain("Layanan")
  expect(frame).toContain("Hanya environment")
  expect(frame).toContain("Perlu masuk →")
  expect(frame).toContain("hubungkan")
  expect(frame).toContain("OpenAI")
  expect(frame).toContain("Env only")
  expect(frame).not.toContain("Connect an integration")
  expect(frame).not.toContain("Environment only")
  expect(frame).not.toContain("Sign in required")
  expect(frame).not.toContain("No integrations")
})

test("keeps the connect menu inside a 40 column portrait", async () => {
  await using fixture = await renderMenu(undefined, { width: 40, height: 40 })
  await fixture.app.waitForFrame((frame) => frame.includes("Hubungkan integrasi"))

  const frame = fixture.app.captureCharFrame()
  expect(frame).toContain("Hubungkan integrasi")
  expect(frame).toContain("Populer")
  expect(frame).toContain("Layanan")
  expect(frame).toContain("OpenAI")
  expect(frame).toContain("Env only")
  for (const line of frame.split("\n")) expect(stringWidth(line)).toBeLessThanOrEqual(40)
})

test("leaves MCP integrations out of the connect menu", async () => {
  await using fixture = await renderMenu()
  await fixture.app.waitForFrame((frame) => frame.includes("OpenAI"))

  const frame = fixture.app.captureCharFrame()
  expect(frame).not.toContain("Linear")
  expect(frame).not.toContain("MCP")
})

test("still offers an MCP integration when the MCP dialog asks for it", async () => {
  await using fixture = await renderMenu("linear")
  await fixture.app.waitForFrame((frame) => frame.includes("Linear"))

  expect(fixture.app.captureCharFrame()).not.toContain("OpenAI")
})

test("search matches integrations by ID as well as name", async () => {
  await using fixture = await renderMenu()
  await fixture.app.waitForFrame(
    (frame) => frame.includes("OpenAI") && fixture.app.renderer.currentFocusedRenderable instanceof InputRenderable,
  )

  await fixture.app.mockInput.typeText("google")
  await fixture.app.waitForFrame((frame) => !frame.includes("OpenAI"))
  const frame = fixture.app.captureCharFrame()
  expect(frame).toContain("Gemini API key")
  expect(frame).toContain("Google AI Ultra plan")
})

test("lists Claude Agent's account and sign-in under Anthropic", async () => {
  await using fixture = await renderMenu()
  await fixture.app.waitForFrame(
    (frame) => frame.includes("Anthropic") && fixture.app.renderer.currentFocusedRenderable instanceof InputRenderable,
  )
  expect(
    fixture.app
      .captureCharFrame()
      .split("\n")
      .filter((line) => line.includes("Claude Agent") && !line.includes("Anthropic")),
  ).toEqual([])

  // Searching for the plan finds the row it is listed under.
  await fixture.app.mockInput.typeText("claude")
  await fixture.app.waitForFrame((frame) => !frame.includes("OpenAI"))
  fixture.app.mockInput.pressEnter()
  const accounts = await fixture.app.waitForFrame((frame) => frame.includes("Akun tersimpan"))
  expect(accounts.split("\n").find((line) => line.includes("Claude Agent"))).toContain("\u25cf")

  fixture.app.mockInput.pressEnter()
  const methods = await fixture.app.waitForFrame((frame) => frame.includes("Hubungkan Anthropic"))
  expect(methods).toMatch(/Claude Agent[\s\S]*API key/)
})

async function renderMenu(integrationID?: string, size = { width: 100, height: 30 }) {
  const calls = createFetch(async (url, request) => {
    if (url.pathname !== "/api/integration") return undefined
    const directory = decodeURIComponent(request.headers.get("x-opencode-directory") ?? process.cwd())
    return json({
      location: { directory, project: { id: "proj_test", directory, canonical: directory } },
      data: [
        { id: "openai", name: "OpenAI", methods: [{ type: "key", label: "API key" }], connections: [] },
        { id: "anthropic", name: "Anthropic", methods: [{ type: "key", label: "API key" }], connections: [] },
        {
          id: "claude-agent",
          name: "Claude Agent",
          methods: [{ type: "external", id: "claude-login", label: "Claude Agent" }],
          connections: [{ type: "credential", id: "cred_claude", label: "Claude Agent", method: "external" }],
        },
        { id: "google", name: "Gemini API key", methods: [{ type: "key", label: "Gemini API key" }], connections: [] },
        {
          id: "google-ai-plan",
          name: "Google AI Ultra plan",
          methods: [{ type: "oauth", id: "google", label: "Sign in with Google (AI Ultra)" }],
          connections: [],
        },
        {
          id: "linear",
          name: "Linear",
          methods: [{ type: "oauth", id: "mcp", label: "Sign in" }],
          connections: [],
          metadata: { source: "mcp" },
        },
        {
          id: "env-only",
          name: "Env only",
          methods: [],
          connections: [
            {
              type: "credential",
              id: "cred_env",
              label: "Env only",
              method: "key",
              status: { status: "needs_auth", message: "Sign in again" },
            },
          ],
        },
      ],
    })
  })

  function Probe() {
    const data = useData()
    const dialog = useDialog()
    onMount(() => {
      void data.location.integration
        .sync()
        .then(() => dialog.replace(() => <DialogIntegration integrationID={integrationID} />))
    })
    return null
  }

  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <Keymap.Provider>
            <ToastProvider>
              <ClientProvider api={createApi(calls.fetch)}>
                <DataProvider directory={process.cwd()}>
                  <LocationProvider>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <DialogProvider>
                        <Probe />
                      </DialogProvider>
                    </ThemeProvider>
                  </LocationProvider>
                </DataProvider>
              </ClientProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: size.width, height: size.height, kittyKeyboard: true, targetFps: 60 },
  )
  app.renderer.start()

  return {
    app,
    [Symbol.asyncDispose]: async () => app.renderer.destroy(),
  }
}

type Account = {
  readonly type: "credential"
  readonly method: "key" | "oauth"
  readonly id: string
  readonly label: string
  readonly experimental?: { readonly identity?: string }
}

async function renderIntegration(
  activeLocation?: LocationRef,
  form?: FormFields,
  initial?: Account[],
  options?: {
    integrationID?: string
    name?: string
    methodLabel?: string
    /** Keeps the connect request pending until released, so a test can press Enter again while it is in flight. */
    hold?: Promise<void>
    onConnected?: (integrationID?: string) => void
  },
) {
  const integrationID = options?.integrationID ?? "openai"
  const integrationName = options?.name ?? "OpenAI"
  const events = createEventStream()
  const requests: Array<{ method: string; path: string; body?: unknown }> = []
  const locations: LocationRef[] = []
  const credentialQueries: string[] = []
  const reads = { integration: 0, model: 0, provider: 0 }
  let accounts: Account[] = initial ?? [
    { type: "credential", method: "key", id: "cred_personal", label: "Personal" },
    { type: "credential", method: "key", id: "cred_work", label: "Work" },
  ]

  const calls = createFetch(async (url, request) => {
    const directory =
      url.searchParams.get("location[directory]") ??
      decodeURIComponent(request.headers.get("x-opencode-directory") ?? process.cwd())
    const requestedLocation = { directory }
    const location = {
      ...requestedLocation,
      project: { id: "proj_test", directory, canonical: directory },
    }

    if (url.pathname === "/api/integration") {
      locations.push(requestedLocation)
      reads.integration++
      return json({
        location,
        data: [
          {
            id: integrationID,
            name: integrationName,
            methods: [{ type: "key", label: options?.methodLabel ?? "API key", form }],
            connections: [...accounts, { type: "env", name: "OPENAI_API_KEY" }],
          },
        ],
      })
    }

    if (request.method === "POST" && url.pathname === `/api/integration/${integrationID}/connect/key`) {
      requests.push({ method: request.method, path: url.pathname, body: await request.json() })
      if (options?.hold) await options.hold
      return new Response(null, { status: 204 })
    }

    if (url.pathname === "/api/model") {
      reads.model++
      return json({ location, data: [] })
    }

    if (url.pathname === "/api/provider") {
      reads.provider++
      return json({ location, data: [] })
    }

    if (request.method === "POST" && /^\/api\/credential\/[^/]+\/activate$/.test(url.pathname)) {
      credentialQueries.push(url.search)
      const id = url.pathname.split("/")[3]
      const active = accounts.find((account) => account.id === id)
      if (!active) throw new Error(`unknown credential: ${id}`)
      accounts = [active, ...accounts.filter((account) => account.id !== id)]
      requests.push({ method: request.method, path: url.pathname })
      events.emit({
        id: `evt_switched_${id}`,
        created: Date.now(),
        type: "credential.switched",
        data: { integrationID, credentialID: id },
      })
      return new Response(null, { status: 204 })
    }

    if (request.method === "PATCH" && /^\/api\/credential\/[^/]+$/.test(url.pathname)) {
      const id = url.pathname.split("/")[3]
      const body = (await request.json()) as { label: string }
      accounts = accounts.map((account) => (account.id === id ? { ...account, label: body.label } : account))
      requests.push({ method: request.method, path: url.pathname, body })
      events.emit({
        id: `evt_updated_${id}`,
        created: Date.now(),
        type: "credential.updated",
        data: { integrationID, credentialID: id },
      })
      return new Response(null, { status: 204 })
    }

    if (request.method === "DELETE" && /^\/api\/credential\/[^/]+$/.test(url.pathname)) {
      const id = url.pathname.split("/")[3]
      const active = accounts[0]?.id === id
      accounts = accounts.filter((account) => account.id !== id)
      requests.push({ method: request.method, path: url.pathname })
      events.emit({
        id: `evt_deleted_${id}`,
        created: Date.now(),
        type: "credential.updated",
        data: { integrationID, credentialID: id },
      })
      if (active)
        events.emit({
          id: `evt_switched_${id}`,
          created: Date.now(),
          type: "credential.switched",
          data: { integrationID, credentialID: accounts[0]?.id ?? null },
        })
      return new Response(null, { status: 204 })
    }

    return undefined
  }, events)

  function Probe() {
    const data = useData()
    const dialog = useDialog()
    const location = useLocation()
    onMount(() => {
      location.set(activeLocation)
      void data.location.integration
        .sync(activeLocation)
        .then(() =>
          dialog.replace(() => (
            <DialogIntegration integrationID={integrationID} autoConnect onConnected={options?.onConnected} />
          )),
        )
    })
    return null
  }

  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <Keymap.Provider>
            <ToastProvider>
              <ClientProvider api={createApi(calls.fetch)}>
                <DataProvider directory={process.cwd()}>
                  <LocationProvider>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <DialogProvider>
                        <Probe />
                      </DialogProvider>
                      <Toast />
                    </ThemeProvider>
                  </LocationProvider>
                </DataProvider>
              </ClientProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 30, kittyKeyboard: true, targetFps: 60 },
  )

  app.renderer.start()
  // An identity's sign-in leaves nothing to add.
  const adds = !accounts.some((account) => account.experimental?.identity)
  await app.waitForFrame(
    (frame) => frame.includes("Tambah akun") === adds && accounts.every((account) => frame.includes(account.label)),
  )
  await app.waitFor(() => app.renderer.currentFocusedEditor instanceof InputRenderable)

  return {
    app,
    reads,
    requests,
    locations,
    credentialQueries,
    get accounts() {
      return accounts
    },
  }
}

test("leaves a blank row between the OAuth title and its instructions under new designs", async () => {
  await using fixture = await renderOAuth({ paste: true, newDesigns: true })
  const frame = await fixture.app.waitForFrame((frame) => frame.includes("URL pengalihan"))
  const lines = frame.split("\n")
  const title = lines.findIndex((line) => line.includes("opensend") && line.includes("esc"))

  expect(lines[title + 1]?.trim()).toBe("")
  expect(lines[title + 2]).toContain("Authorize opensend in your browser.")
})

test("keeps the OAuth paste prompt layout without new designs", async () => {
  await using fixture = await renderOAuth({ paste: true, newDesigns: false })
  const frame = await fixture.app.waitForFrame((frame) => frame.includes("URL pengalihan"))
  const lines = frame.split("\n")
  const title = lines.findIndex((line) => line.includes("opensend") && line.includes("esc"))

  expect(lines[title + 1]?.trim()).toBe("")
  expect(lines[title + 2]).toContain("Authorize opensend in your browser.")
  expect(frame.split("Authorize opensend in your browser.").length).toBe(2)
})

test("says who signed in when the new connection has a label of its own", async () => {
  await using fixture = await renderOAuth({ newDesigns: true, signIn: "alice@acme.test" })
  await fixture.app.waitForFrame((frame) => frame.includes("Terhubung ke opensend sebagai alice@acme.test"))
})

test("keeps the toast to the integration's name when the connection is only labeled after it", async () => {
  await using fixture = await renderOAuth({ newDesigns: true, signIn: "opensend" })
  const frame = await fixture.app.waitForFrame((frame) => frame.includes("Terhubung ke opensend"))
  expect(frame).not.toContain("Terhubung ke opensend sebagai")
})

/** `signIn` completes the sign-in with a connection under that label. */
async function renderOAuth(input: {
  paste?: true
  newDesigns: boolean
  signIn?: string
  notice?: string
  url?: string
  width?: number
  height?: number
}) {
  const time = { created: Date.now(), expires: Date.now() + 60_000 }
  const state = { complete: false }
  const calls = createFetch(async (url, request) => {
    const directory = decodeURIComponent(request.headers.get("x-opencode-directory") ?? process.cwd())
    const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
    if (url.pathname === "/api/integration")
      return json({
        location,
        data: [
          {
            id: "opensend",
            name: "opensend",
            methods: [{ type: "oauth", id: "mcp", label: "opensend" }],
            connections:
              state.complete && input.signIn
                ? [{ type: "credential", id: "cred_new", label: input.signIn, method: "oauth" }]
                : [],
            metadata: { source: "mcp" },
          },
        ],
      })
    if (url.pathname === "/api/model" || url.pathname === "/api/provider") return json({ location, data: [] })
    if (request.method === "POST" && url.pathname === "/api/integration/opensend/connect/oauth")
      return json({
        location,
        data: {
          attemptID: "att_test",
          url: input.url ?? "https://opensend.example.com/api/auth/oauth2/authorize?response_type=code",
          instructions: "Authorize opensend in your browser. This window will close automatically.",
          mode: "auto",
          ...(input.paste ? { paste: true } : {}),
          ...(input.notice ? { notice: input.notice } : {}),
          time,
        },
      })
    if (request.method === "DELETE" && url.pathname === "/api/integration/opensend/connect/oauth/att_test")
      return new Response(null, { status: 204 })
    if (url.pathname === "/api/integration/opensend/connect/oauth/att_test") {
      if (!input.signIn) return json({ location, data: { status: "pending" } })
      state.complete = true
      return json({ location, data: { status: "complete", time } })
    }
    return undefined
  })

  function Probe() {
    const data = useData()
    const dialog = useDialog()
    onMount(() => {
      void data.location.integration
        .sync()
        .then(() => dialog.replace(() => <DialogIntegration integrationID="opensend" autoConnect />))
    })
    return null
  }

  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig({ experimental: { "new-designs": input.newDesigns } })}>
          <Keymap.Provider>
            <ToastProvider>
              <ClientProvider api={createApi(calls.fetch)}>
                <DataProvider directory={process.cwd()}>
                  <LocationProvider>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <DialogProvider>
                        <Probe />
                      </DialogProvider>
                      <Toast />
                    </ThemeProvider>
                  </LocationProvider>
                </DataProvider>
              </ClientProvider>
            </ToastProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: input.width ?? 100, height: input.height ?? 30, kittyKeyboard: true, targetFps: 60 },
  )
  app.renderer.start()

  return {
    app,
    [Symbol.asyncDispose]: async () => app.renderer.destroy(),
  }
}

const GOOGLE_NOTICE =
  "Requests on your Google AI Ultra plan follow Google's Unpaid Services Terms: Google logs prompts, code and responses to improve its models, including through human review. https://ai.google.dev/gemini-api/terms#unpaid-services"

function wrap(frame: string) {
  return frame.replace(/\s+/g, " ")
}

// The notice wraps to the dialog width, so join the rendered rows before matching either the prose
// or the URL. The compact form proves the whole link survives wrapping.
function expectFullNotice(frame: string) {
  const text = wrap(frame)
  expect(text).toContain(
    "Requests on your Google AI Ultra plan follow Google's Unpaid Services Terms: Google logs prompts, code and responses to improve its models, including through human review.",
  )
  const compact = frame.replace(/\s+/g, "")
  expect(compact).toContain("https://ai.google.dev/gemini-api/terms#unpaid-services")
}

test("wraps the full sign-in notice and keeps the paste prompt whole", async () => {
  for (const newDesigns of [true, false]) {
    for (const size of [
      { width: 100, height: 40 },
      { width: 80, height: 24 },
    ]) {
      await using fixture = await renderOAuth({ paste: true, notice: GOOGLE_NOTICE, newDesigns, ...size })
      const frame = await fixture.app.waitForFrame(
        (frame) =>
          wrap(frame).includes("URL pengalihan") &&
          wrap(frame).includes("Unpaid Services Terms") &&
          /kirim/i.test(frame),
      )

      expectFullNotice(frame)
      expect(frame).toContain("https://opensend.example.com/api/auth/oauth2/")
      expect(frame).toContain("URL pengalihan")
      // Normal spacing: the title keeps its blank row under it.
      const lines = frame.split("\n")
      const title = lines.findIndex((line) => line.includes("opensend") && line.includes("esc"))
      expect(lines[title + 1]?.trim()).toBe("")
    }
  }
})

test("fits the wrapped notice, url, field and submit at 60x20 with tight spacing", async () => {
  for (const newDesigns of [true, false]) {
    await using fixture = await renderOAuth({
      paste: true,
      notice: GOOGLE_NOTICE,
      newDesigns,
      width: 60,
      height: 20,
    })
    const frame = await fixture.app.waitForFrame(
      (frame) => wrap(frame).includes("URL pengalihan") && wrap(frame).includes("human review") && /kirim/i.test(frame),
    )

    expectFullNotice(frame)
    expect(frame).toContain("https://opensend.example.com/api/auth/oauth2/")
    // Tight spacing: the instructions follow the title with no blank row.
    const lines = frame.split("\n")
    const title = lines.findIndex((line) => line.includes("opensend") && line.includes("esc"))
    expect(lines[title + 1]).toContain("Authorize opensend in your browser.")
  }
})

test("needs 19 rows at 60 columns to show the field and submit", async () => {
  await using fits = await renderOAuth({ paste: true, notice: GOOGLE_NOTICE, newDesigns: true, width: 60, height: 19 })
  const frame = await fits.app.waitForFrame((frame) => frame.includes("URL pengalihan") && frame.includes("human review"))
  expect(frame).toMatch(/kirim/i)

  await using short = await renderOAuth({ paste: true, notice: GOOGLE_NOTICE, newDesigns: true, width: 60, height: 18 })
  const clipped = await short.app.waitForFrame(
    (frame) => frame.includes("URL pengalihan") && frame.includes("human review"),
  )
  expect(clipped).not.toMatch(/kirim/i)
})

test("shows no notice row for a sign-in without one", async () => {
  for (const size of [
    { width: 100, height: 40 },
    { width: 80, height: 24 },
    { width: 60, height: 20 },
  ]) {
    await using fixture = await renderOAuth({ paste: true, newDesigns: true, ...size })
    const frame = await fixture.app.waitForFrame((frame) => frame.includes("URL pengalihan"))
    expect(frame).not.toContain("Unpaid Services Terms")
  }
})

const GOOGLE_URL =
  "https://accounts.google.com/o/oauth2/v2/auth?client_id=680186431664-n77kagmc2shlutibutg718vdv027dpl1.apps.googleusercontent.com&redirect_uri=http%3A%2F%2F127.0.0.1%3A53682%2Foauth2callback&response_type=code&scope=openid+email+profile+https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgenerative-language.peruserquota&code_challenge=p9FhV2s6wQ4tY7uZ1aB3cD5eF7gH9iJkLmNoPqRsTuVwXyZ0123456789&code_challenge_method=S256&state=v1B2n3M4k5L6j7H8g9F0eDcBa98ZyxWvuTsrQpoNmlKjIh&nonce=a1B2c3D4e5F6g7H8i9J0kLmNoPqRsTuVwXyZ0123456789"

test("caps the long Google authorize link at two rows while the prompt stays whole", async () => {
  for (const newDesigns of [true, false]) {
    for (const size of [
      { width: 100, height: 40 },
      { width: 80, height: 24 },
      { width: 60, height: 20 },
    ]) {
      await using fixture = await renderOAuth({
        paste: true,
        notice: GOOGLE_NOTICE,
        url: GOOGLE_URL,
        newDesigns,
        ...size,
      })
      const frame = await fixture.app.waitForFrame(
        (frame) =>
          frame.includes("https://accounts.google.com") &&
          frame.includes("human review") &&
          frame.includes("URL pengalihan") &&
          /kirim/i.test(frame),
      )

      expectFullNotice(frame)
      const rows = frame.split("\n")
      const first = rows.findIndex((line) => line.includes("https://accounts.google.com"))
      // The link keeps two rows, and the second carries an ellipsis because the URL is longer.
      expect(rows[first + 1]).toContain("…")
      expect(rows[first + 2]?.trim()).toBe("")
      // Only the two capped rows are drawn; the rest of the URL stays in the copy, open and hyperlink actions.
      expect(frame).not.toContain("nonce=")
      const width = dialogWidthFor("medium", size.width) - DIALOG_INSET * 2
      expect(rows[first].trim().length).toBeLessThanOrEqual(width)
      expect(rows[first + 1].trim().length).toBeLessThanOrEqual(width)
      expect(frame).toContain("URL pengalihan")
      expect(frame).toMatch(/kirim/i)
    }
  }
})
