/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA, TextRenderable, type Renderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { createSignal } from "solid-js"
import { PromptFooter } from "../../src/feature-plugins/prompt/footer"
import type { Snapshot } from "../../src/griphub-usage"

test("prompt footer separates simultaneous subagent, shell, and usage status", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const subdued = RGBA.fromInts(100, 100, 100)
  const dispatched: [string, string | undefined][] = []
  const [activeSubagent, setActiveSubagent] = createSignal(true)
  const context = {
    location: { directory: "/workspace" },
    theme: {
      text: {
        base: color,
        muted: subdued,
      },
    },
    keymap: {
      shortcuts: (id: string) =>
        id === "session.child.first" ? ["ctrl+j"] : id === "command.palette.show" ? ["ctrl+p"] : [],
      dispatch: (id: string, input?: string) => dispatched.push([id, input]),
    },
    client: { rpc: () => ({ get: () => Promise.resolve(null), events: { on: () => () => {} } }) },
    data: {
      on: () => () => {},
      session: {
        family: () => ["session", "child"],
        status: (id: string) => (id === "child" && activeSubagent() ? "running" : "idle"),
        get: () => ({ id: "session", location: { directory: "/workspace" } }),
        cost: () => 1,
        message: { list: () => [] },
      },
      job: { list: () => [] },
      shell: {
        list: () => [{ metadata: { sessionID: "session" } }],
      },
      location: {
        model: { list: () => [] },
      },
    },
  } as unknown as Context
  const app = await testRender(
    () => <PromptFooter context={context} sessionID="session" mode="normal" showDetails={true} snapshot={null} />,
    {
      width: 80,
      height: 2,
    },
  )

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("ctrl+j 1 subagent · 1 shell · ≈Rp16.500")
    expect(app.captureCharFrame()).toContain("ctrl+p command")

    await app.mockMouse.moveTo(2, 0)
    const live = app.renderer.root.getChildren()[0]?.getChildren()[0]?.getChildren()[0]
    expect(live).toBeInstanceOf(TextRenderable)
    expect((live as TextRenderable).fg.toInts()).toEqual(color.toInts())

    await app.mockMouse.click(2, 0)
    await app.mockMouse.click(9, 0)
    await app.mockMouse.click(23, 0)
    expect(dispatched).toEqual([
      ["session.child.first", "subagents"],
      ["session.child.first", "subagents"],
      ["session.child.first", "subagents"],
    ])

    setActiveSubagent(false)
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("ctrl+j 1 shell · ≈Rp16.500")
    await app.mockMouse.click(2, 0)
    await app.mockMouse.click(9, 0)
    expect(dispatched.slice(-2)).toEqual([
      ["session.child.first", "shell"],
      ["session.child.first", "shell"],
    ])
  } finally {
    app.renderer.destroy()
  }
})

test("prompt footer can hide details", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const context = {
    location: { directory: "/workspace" },
    theme: {
      text: {
        base: color,
        muted: color,
      },
    },
    keymap: {
      shortcuts: (id: string) => {
        if (id === "command.palette.show") return ["ctrl+p"]
        if (id === "agent.cycle") return ["shift+tab"]
        return []
      },
    },
    client: { rpc: () => ({ get: () => Promise.resolve(null), events: { on: () => () => {} } }) },
    data: {
      on: () => () => {},
      session: {
        family: () => ["session"],
        status: () => "running",
        get: () => ({ id: "session", location: { directory: "/workspace" } }),
        cost: () => 1,
        message: {
          list: () => [
            {
              id: "message",
              type: "assistant",
              model: { providerID: "provider", id: "model" },
              tokens: { input: 1_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            },
          ],
        },
      },
      job: { list: () => [] },
      shell: { list: () => [] },
      location: {
        model: { list: () => [{ providerID: "provider", id: "model", limit: { context: 10_000 } }] },
      },
    },
  } as unknown as Context
  const [showDetails, setShowDetails] = createSignal(true)
  const [sessionID, setSessionID] = createSignal<string | undefined>("session")
  const app = await testRender(
    () => (
      <box width="100%" flexDirection="row" justifyContent="space-between" gap={2}>
        <PromptFooter context={context} sessionID={sessionID()} mode="normal" showDetails={showDetails()} snapshot={null} />
      </box>
    ),
    {
      width: 80,
      height: 1,
    },
  )

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("1.0K (10%) · ≈Rp16.500")
    expect(app.captureCharFrame()).toContain("ctrl+p command")

    setShowDetails(false)
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).not.toContain("1.0K (10%)")
    expect(frame).not.toContain("≈Rp16.500")
    expect(frame).not.toContain("ctrl+p command")

    setSessionID(undefined)
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("shift+tab agen")
  } finally {
    app.renderer.destroy()
  }
})

test("prompt footer prices the session in credits and shows the remaining balance and floor", async () => {
  const snapshot: Snapshot = {
    updatedAt: new Date().toISOString(),
    balanceAt: new Date().toISOString(),
    balance: 46.04,
    discountRate: null,
    creditExpiresAt: null,
    models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.01 }],
  }
  const context = pricedContext(0.002181818181818182)
  const app = await testRender(
    () => (
      <PromptFooter
        context={context}
        sessionID="session"
        mode="normal"
        showDetails={true}
        snapshot={snapshot}
      />
    ),
    { width: 80, height: 2 },
  )

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("5.7K (3%) · ≈0,12 kr · min 0,01/req · sisa 46,04 kr")
  } finally {
    app.renderer.destroy()
  }
})

test("a narrow prompt footer keeps credits and the balance before the floor", async () => {
  const snapshot: Snapshot = {
    updatedAt: new Date().toISOString(),
    balanceAt: new Date().toISOString(),
    balance: 46.04,
    discountRate: null,
    creditExpiresAt: null,
    models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.01 }],
  }
  const app = await testRender(
    () => (
      <PromptFooter
        context={pricedContext(0.002181818181818182)}
        sessionID="session"
        mode="normal"
        showDetails={true}
        snapshot={snapshot}
      />
    ),
    { width: 40, height: 2 },
  )

  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("≈0,12 kr · sisa 46,04 kr")
    expect(frame).not.toContain("min 0,01/req")
  } finally {
    app.renderer.destroy()
  }
})

test("a session estimate below the model floor is labeled as the floor", async () => {
  const snapshot: Snapshot = {
    updatedAt: new Date().toISOString(),
    balanceAt: new Date().toISOString(),
    balance: 46.04,
    discountRate: null,
    creditExpiresAt: null,
    models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.5 }],
  }
  const app = await testRender(
    () => (
      <PromptFooter
        context={pricedContext(0.002181818181818182)}
        sessionID="session"
        mode="normal"
        showDetails={true}
        snapshot={snapshot}
      />
    ),
    { width: 80, height: 2 },
  )

  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("≈0,12 kr (floor)")
    expect(frame).toContain("min 0,5/req")
  } finally {
    app.renderer.destroy()
  }
})

function billedSnapshot(input: {
  balanceAt?: string
  balance?: number
  credits: number
  exact: boolean
  charge: number
  floorMinimum?: number | null
  atFloor: boolean
}): Snapshot {
  const updatedAt = new Date().toISOString()
  const request = {
    id: 1,
    model: "glm-5.4",
    timestamp: updatedAt,
    status: "success",
    creditsCharged: input.charge,
    floorMinimum: input.floorMinimum ?? input.charge,
    tokenCredits: null,
    inputTokens: 5_700,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheTokens: 0,
    atFloor: input.atFloor,
  }
  return {
    updatedAt,
    balanceAt: input.balanceAt ?? updatedAt,
    balance: input.balance ?? 45.44,
    discountRate: null,
    creditExpiresAt: null,
    models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.01 }],
    billing: {
      updatedAt,
      polledAt: updatedAt,
      requests: [request],
      sessions: {
        session: { credits: input.credits, exact: input.exact, updatedAt, last: request },
      },
    },
  }
}

function billedFrame(snapshot: Snapshot, width: number) {
  return testRender(
    () => (
      <PromptFooter context={pricedContext(0.002181818181818182)} sessionID="session" mode="normal" showDetails snapshot={snapshot} />
    ),
    { width, height: 2 },
  )
}

test("an exact session total shows the last request's floor, not the session floor", async () => {
  const app = await billedFrame(billedSnapshot({ credits: 0.12, exact: true, charge: 0.1, atFloor: true }), 80)
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain(
      "5.7K (3%) · sesi 0,12 kr · terakhir 0,1 kr (floor) · sisa 45,44 kr",
    )
  } finally {
    app.renderer.destroy()
  }
})

test("an inexact session total is marked as an estimate and a non-floor request is plain", async () => {
  const app = await billedFrame(
    billedSnapshot({ credits: 0.25, exact: false, charge: 0.25, floorMinimum: 0.1, atFloor: false }),
    80,
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("sesi ≈0,25 kr · terakhir 0,25 kr · sisa 45,44 kr")
    expect(frame).not.toContain("(floor)")
  } finally {
    app.renderer.destroy()
  }
})

test("a stale balance in the prompt footer is labeled instead of shown as live", async () => {
  const stale = billedSnapshot({
    balanceAt: new Date(Date.now() - 11 * 60_000).toISOString(),
    credits: 0.12,
    exact: true,
    charge: 0.1,
    atFloor: true,
  })
  const wide = await billedFrame(stale, 80)
  try {
    await wide.renderOnce()
    const frame = wide.captureCharFrame()
    expect(frame).toContain("sesi 0,12 kr · terakhir 0,1 kr (floor) · sisa 45,44 (basi)")
  } finally {
    wide.renderer.destroy()
  }
  const narrow = await billedFrame(stale, 40)
  try {
    await narrow.renderOnce()
    expect(narrow.captureCharFrame()).toContain("sesi 0,12 kr · sisa 45,44 (basi)")
  } finally {
    narrow.renderer.destroy()
  }
})

test("a rejected key marks the remaining balance as unknown instead of live", async () => {
  const snapshot: Snapshot = {
    ...billedSnapshot({ credits: 0.12, exact: true, charge: 0.1, atFloor: true }),
    status: { state: "auth", at: new Date().toISOString() },
  }
  const app = await billedFrame(snapshot, 80)
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("sesi 0,12 kr · terakhir 0,1 kr (floor) · sisa ?")
    expect(frame).not.toContain("sisa 45,44")
  } finally {
    app.renderer.destroy()
  }
})

test("a narrow footer keeps the session total and balance before the last request", async () => {
  const app = await billedFrame(billedSnapshot({ credits: 0.12, exact: true, charge: 0.1, atFloor: true }), 40)
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("sesi 0,12 kr · sisa 45,44 kr")
    expect(frame).not.toContain("terakhir")
    expect(frame).not.toContain("(floor)")
  } finally {
    app.renderer.destroy()
  }
})

test("without billing the footer falls back to the session cost estimate", async () => {
  const snapshot: Snapshot = {
    updatedAt: new Date().toISOString(),
    balanceAt: new Date().toISOString(),
    balance: 45.44,
    discountRate: null,
    creditExpiresAt: null,
    models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.01 }],
  }
  const app = await billedFrame(snapshot, 80)
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("≈0,12 kr · min 0,01/req · sisa 45,44 kr")
    expect(frame).not.toContain("sesi")
    expect(frame).not.toContain("terakhir")
  } finally {
    app.renderer.destroy()
  }
})

test("a non-GripHub session never shows GripHub credits, floors or balance", async () => {
  const snapshot: Snapshot = {
    updatedAt: new Date().toISOString(),
    balanceAt: new Date().toISOString(),
    balance: 46.04,
    discountRate: null,
    creditExpiresAt: null,
    models: [{ id: "glm-5.4", healthy: true, creditsPerMillion: 2, floorCredits: 0.01 }],
  }
  const app = await testRender(
    () => (
      <PromptFooter
        context={pricedContext(0.002181818181818182, "opencode")}
        sessionID="session"
        mode="normal"
        showDetails={true}
        snapshot={snapshot}
      />
    ),
    { width: 80, height: 2 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("5.7K (3%) · ≈Rp36")
    expect(frame).not.toContain(" kr")
    expect(frame).not.toContain("sisa")
    expect(frame).not.toContain("sesi")
    expect(frame).not.toContain("terakhir")
    expect(frame).not.toContain("floor")
  } finally {
    app.renderer.destroy()
  }
})

test("reserved credits set the balance the footer shows", async () => {
  const snapshot: Snapshot = {
    ...billedSnapshot({ credits: 0.12, exact: true, charge: 0.1, atFloor: true }),
    reserved: 0.6,
    available: 44.84,
  }
  const app = await billedFrame(snapshot, 80)
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("sesi 0,12 kr · terakhir 0,1 kr (floor) · sisa 44,84 kr")
  } finally {
    app.renderer.destroy()
  }
})

function pricedContext(cost: number, providerID = "griphub") {
  const color = RGBA.fromInts(200, 200, 200)
  return {
    location: { directory: "/workspace" },
    theme: { text: { base: color, muted: color } },
    keymap: { shortcuts: (id: string) => (id === "command.palette.show" ? ["ctrl+p"] : []) },
    client: { rpc: () => ({ get: () => Promise.resolve(null), events: { on: () => () => {} } }) },
    data: {
      on: () => () => {},
      session: {
        family: () => ["session"],
        status: () => "idle",
        get: () => ({
          id: "session",
          location: { directory: "/workspace" },
          model: { providerID, id: "glm-5.4" },
        }),
        cost: () => cost,
        message: {
          list: () => [
            {
              id: "message",
              type: "assistant",
              model: { providerID, id: "glm-5.4" },
              tokens: { input: 5_700, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            },
          ],
        },
      },
      job: { list: () => [] },
      shell: { list: () => [] },
      location: {
        model: { list: () => [{ providerID, id: "glm-5.4", limit: { context: 190_000 } }] },
      },
    },
  } as unknown as Context
}


test("prompt footer can hide shortcut hints", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const context = {
    location: { directory: "/workspace" },
    theme: { text: { base: color, muted: color } },
    keymap: {
      shortcuts: (id: string) => {
        if (id === "command.palette.show") return ["ctrl+p"]
        if (id === "agent.cycle") return ["shift+tab"]
        return []
      },
    },
    client: { rpc: () => ({ get: () => Promise.resolve(null), events: { on: () => () => {} } }) },
    data: {
      on: () => () => {},
      session: {
        family: () => ["session"],
        status: () => "idle",
        get: () => ({ id: "session", location: { directory: "/workspace" } }),
        cost: () => 0,
        message: { list: () => [] },
      },
      job: { list: () => [] },
      shell: { list: () => [] },
      location: { model: { list: () => [] } },
    },
  } as unknown as Context
  const [hints, setHints] = createSignal(true)
  const app = await testRender(
    () => (
      <box width="100%" flexDirection="row" justifyContent="space-between" gap={2}>
        <PromptFooter context={context} sessionID="session" mode="normal" showDetails={true} hints={hints()} snapshot={null} />
      </box>
    ),
    { width: 80, height: 1 },
  )

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("shift+tab agen")
    expect(app.captureCharFrame()).toContain("ctrl+p command")

    setHints(false)
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("shift+tab agen")
    expect(app.captureCharFrame()).not.toContain("ctrl+p command")
  } finally {
    app.renderer.destroy()
  }
})

test("prompt footer shows the session's goal without its objective and opens it on click", async () => {
  const muted = RGBA.fromInts(100, 100, 100)
  const warning = RGBA.fromInts(200, 200, 0)
  const goal = {
    id: "goal",
    objective: "Make the test suite pass",
    status: "active",
    rounds: 3,
    maxRounds: 50,
    boot: "boot",
    updatedAt: 0,
  }
  const fetched = Promise.resolve(goal)
  const changed: ((event: { data: { sessionID: string; goal: unknown } }) => void)[] = []
  const dialogs: unknown[] = []
  const context = {
    location: { directory: "/workspace" },
    theme: {
      text: {
        base: RGBA.fromInts(200, 200, 200),
        muted,
        feedback: { warning: { base: warning }, success: { base: muted } },
      },
    },
    keymap: { shortcuts: () => [] },
    ui: { dialog: { show: (render: unknown) => dialogs.push(render) }, toast: { show: () => {} } },
    client: {
      rpc: () => ({
        get: () => fetched,
        events: { on: (_name: string, handler: (typeof changed)[number]) => (changed.push(handler), () => {}) },
      }),
    },
    data: {
      on: () => () => {},
      session: {
        family: () => ["session"],
        status: () => "idle",
        get: () => ({ id: "session", location: { directory: "/workspace" } }),
        cost: () => 0,
        message: { list: () => [] },
      },
      job: { list: () => [] },
      shell: { list: () => [] },
      location: { model: { list: () => [] } },
    },
  } as unknown as Context
  const app = await testRender(
    () => <PromptFooter context={context} sessionID="session" mode="normal" showDetails={true} snapshot={null} />,
    { width: 80, height: 2 },
  )

  try {
    // The footer fetches the goal from the goal plugin's RPC.
    await fetched
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("◎ goal")
    // The objective and any round count live in the dialog, not the footer.
    expect(frame).not.toContain("Make the test suite pass")
    expect(frame).not.toMatch(/\d+\/\d+/)
    expect(findText(app.renderer.root, "◎ goal")?.fg.toInts()).toEqual(muted.toInts())

    await app.mockMouse.click(2, 0)
    expect(dialogs).toHaveLength(1)
    await app.mockMouse.moveTo(70, 1)

    // Then it follows the plugin's changes for this Session only.
    const change = (sessionID: string, next: unknown) =>
      changed.forEach((handler) => handler({ data: { sessionID, goal: next } }))
    change("session", { ...goal, status: "paused", reason: "Stopped by the user" })
    change("other", null)
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("◎ goal paused")
    expect(findText(app.renderer.root, "◎ goal paused")?.fg.toInts()).toEqual(warning.toInts())

    change("session", null)
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("goal")
  } finally {
    app.renderer.destroy()
  }
})

function findText(node: Renderable, text: string): TextRenderable | undefined {
  if (node instanceof TextRenderable && node.plainText.includes(text)) return node
  return node
    .getChildren()
    .map((child) => findText(child, text))
    .find((found) => found !== undefined)
}

test("prompt footer counts scripts, subagents with jobs, and shells and opens the subagents tab", async () => {
  const color = RGBA.fromInts(200, 200, 200)
  const dispatched: [string, string | undefined][] = []
  const sessions: Record<string, { id: string; parentID?: string; location: { directory: string } }> = {
    session: { id: "session", location: { directory: "/workspace" } },
    child: { id: "child", parentID: "session", location: { directory: "/workspace" } },
    running: { id: "running", parentID: "session", location: { directory: "/workspace" } },
  }
  const context = {
    location: { directory: "/workspace" },
    theme: { text: { base: color, muted: color } },
    keymap: {
      shortcuts: (id: string) => (id === "session.child.first" ? ["ctrl+j"] : []),
      dispatch: (id: string, input?: string) => dispatched.push([id, input]),
    },
    client: { rpc: () => ({ get: () => Promise.resolve(null), events: { on: () => () => {} } }) },
    data: {
      on: () => () => {},
      session: {
        family: () => ["session", "child", "running"],
        status: (id: string) => (id === "running" ? "running" : "idle"),
        get: (id: string) => sessions[id],
        cost: () => 0,
        message: { list: () => [] },
      },
      job: {
        list: () => [
          { kind: "codemode", id: "cm_main", sessionID: "session", status: "running", time: { started: 1 } },
          { kind: "codemode", id: "cm_child", sessionID: "child", status: "running", time: { started: 1 } },
        ],
      },
      shell: { list: () => [{ metadata: { sessionID: "session" } }, { metadata: { sessionID: "session" } }] },
      location: { model: { list: () => [] } },
    },
  } as unknown as Context
  const app = await testRender(
    () => <PromptFooter context={context} sessionID="session" mode="normal" showDetails={false} snapshot={null} />,
    { width: 80, height: 2 },
  )

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("ctrl+j 1 script · 2 subagents · 2 shells")
    await app.mockMouse.click(2, 0)
    expect(dispatched).toEqual([["session.child.first", "subagents"]])
  } finally {
    app.renderer.destroy()
  }
})
