import { Prompt, type PromptRef } from "../component/prompt"
import { createEffect, createMemo, createSignal, onMount, Show, untrack } from "solid-js"
import { Logo } from "../component/logo"
import { useArgs } from "../context/args"
import { useRouteData } from "../context/route"
import { usePromptRef } from "../context/prompt"
import { useLocal } from "../context/local"
import { useEditorContext } from "../context/editor"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { FormPrompt } from "./session/form"
import { CatalogPreparing, OnboardingHint } from "./onboarding-hint"
import { Slot } from "../plugin/render"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { useTheme } from "../context/theme"
import { useUpdateNotification } from "../context/update-notification"
import { useExit } from "../context/exit"
import { FadeInText } from "../component/fade-in-text"
import { Stack } from "../design/primitives"
import { densityFor, gap, measureFor, space } from "../design/tokens"
import { copy } from "../copy"
import { createGriphubUsage, formatCredits, formatRequestCharge, formatRupiah, health, isBalanceStale, type Snapshot } from "../griphub-usage"
import { stringWidth } from "../util/string-width"

type Connection = "connected" | "disconnected" | "checking"

const placeholder = {
  normal: copy.prompt.home,
  shell: copy.prompt.shell,
}

// Without a GripHub connection there is nothing to send, so the prompt says what to do instead of inviting a task.
const disconnectedPlaceholder = {
  normal: ["Hubungkan GripHub untuk mulai"],
  shell: copy.prompt.shell,
}

export function Home() {
  const route = useRouteData("home")
  const promptRef = usePromptRef()
  const [ref, setRef] = createSignal<PromptRef | undefined>()
  const [startup, setStartup] = createSignal<string>()
  const args = useArgs()
  const local = useLocal()
  const editor = useEditorContext()
  const data = useData()
  const location = useLocation()
  const dimensions = useTerminalDimensions()
  const theme = useTheme()
  const update = useUpdateNotification()
  const usage = createGriphubUsage()
  const [logoWidth, setLogoWidth] = createSignal(0)
  // Global MCP elicitations can arrive without a session route, so keep them reachable from Home.
  const currentLocation = () => route.location ?? data.location.default()
  const forms = createMemo(() => data.session.form.list("global", currentLocation()) ?? [])
  const models = createMemo(() => data.location.model.list(location.ref) ?? [])
  const integrations = createMemo(() => data.location.integration.list(location.ref))
  const selection = createMemo(() => local.model.selection())
  // A snapshot is written by an authenticated GripHub poller, so its presence proves a connection even before the
  // integration list arrives. Credentials, including an env key, are the connection itself; the model list is not.
  const griphubConnected = createMemo(
    () => (integrations()?.find((integration) => integration.id === "griphub")?.connections.length ?? 0) > 0,
  )
  const connection = createMemo<Connection>(() => {
    if (usage() || griphubConnected()) return "connected"
    if (integrations() === undefined) return "checking"
    return "disconnected"
  })
  const catalogReady = createMemo(() => models().some((model) => model.providerID === "griphub"))
  const placeholders = createMemo(() => (connection() === "disconnected" ? disconnectedPlaceholder : placeholder))

  let sent = false

  // Track only the route location and (when absent) the default location; location.set
  // reads other signals internally and tracking them would re-assert the route location
  // after the user overrides it with /cd. Copy the fields: navigating Home to Home reconciles
  // the route's location object in place, so tracking the object alone misses the change.
  createEffect(() => {
    const target = { ...currentLocation() }
    untrack(() => location.set(target))
  })

  onMount(() => {
    editor.clearSelection()
  })

  const bind = (r: PromptRef | undefined) => {
    setRef(r)
    promptRef.set(r)
    if (!r || route.prompt) return
    const text = args.takePrompt()
    if (!text) return
    r.set({ text, files: [], agents: [], pasted: [] })
    setStartup(text)
  }

  createEffect(() => {
    const composer = ref()
    const prompt = route.prompt
    if (!composer || prompt?.text === undefined) return
    untrack(() => composer.set(prompt))
  })

  // Wait for everything submit needs before auto-submitting --prompt; it runs once.
  createEffect(() => {
    const r = ref()
    const text = startup()
    if (sent) return
    if (!r || !text) return
    if (!local.model.ready || !local.model.catalogReady) return
    if (!local.agent.current() || !local.model.current()) return
    if (r.current.text !== text) return
    sent = true
    r.submit()
  })

  return (
    <>
      <box
        flexGrow={1}
        paddingLeft={dimensions().width < 44 ? 1 : 2}
        paddingRight={dimensions().width < 44 ? 1 : 2}
      >
        <box flexGrow={1} minHeight={0} />
        <box height={space[3]} minHeight={0} flexShrink={1} />
        <Stack gap={gap(densityFor(dimensions().height))}>
          <box flexDirection="column" alignItems="center" gap={space[1]} flexShrink={0}>
            <box
              onSizeChange={function () {
                setLogoWidth(this.width)
              }}
            >
              <Logo />
            </box>
            <text fg={theme.text.muted}>{copy.home.tagline}</text>
          </box>
          <box width="100%" flexDirection="row" justifyContent="center" flexShrink={0}>
            <GriphubStatus
              usage={usage()}
              model={selection()?.modelID}
              effort={selection()?.variant}
              connection={connection()}
            />
          </box>
          <Show when={update.notification()}>
            <box width="100%" flexDirection="row" justifyContent="center" flexShrink={0}>
              <UpdateNotification width={Math.max(logoWidth(), 40)} />
            </box>
          </Show>
          <box width="100%" flexDirection="row" justifyContent="center" flexShrink={0}>
            <box
              width="100%"
              maxWidth={measureFor(dimensions().width)}
              zIndex={1000}
              flexShrink={0}
              position="relative"
            >
              <Prompt ref={bind} placeholders={placeholders()} disabled={forms().length > 0} />
            </box>
          </box>
          <Show when={connection() === "disconnected"}>
            <OnboardingHint compact={dimensions().height < 30} />
          </Show>
          <Show when={connection() === "connected" && !catalogReady()}>
            <CatalogPreparing />
          </Show>
          <box width="100%" flexDirection="row" justifyContent="center" flexShrink={0}>
            <text fg={theme.text.muted}>{copy.empty.home}</text>
          </box>
        </Stack>
        <box flexGrow={1} minHeight={0} />
      </box>
      <box width="100%" flexShrink={0}>
        <Slot path="home.footer" />
      </box>
      <Show when={forms()[0]?.id} keyed>
        {(_) => {
          const form = forms()[0]
          return form ? (
            <box position="absolute" zIndex={2000} left={0} right={0} bottom={1} paddingLeft={2} paddingRight={2}>
              <box width="100%">
                <FormPrompt form={form} />
              </box>
            </box>
          ) : null
        }}
      </Show>
    </>
  )
}

export function GriphubStatus(props: {
  usage?: Snapshot
  model?: string
  effort?: string
  connection?: Connection
}) {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  return (
    <Show when={props.usage} fallback={<StatusPlaceholder connection={props.connection} />}>
      {(usage) => {
        const state = () => health(usage().models, props.model)
        const balance = () => usage().balance
        const stale = () => isBalanceStale(usage(), Date.now())
        const icon = () => (state() === "up" ? "● up" : "○ down")
        // No live reading yet: say we are waiting instead of presenting an unknown balance as final.
        const label = () => {
          const value = balance()
          if (value === null) return usage().balanceAt ? "saldo tidak diketahui" : "memuat saldo…"
          return stale() ? `saldo terakhir ${formatCredits(value)}` : `saldo ${formatCredits(value)}`
        }
        const last = () => {
          const request = usage().billing?.requests[0]
          return request ? `terakhir ${formatRequestCharge(request)}` : undefined
        }
        const width = () => dimensions().width - (dimensions().width < 44 ? 2 : 4)
        const append = (keep: { rupiah: boolean; last: boolean; tail: boolean }) => {
          const value = balance()
          const parts = [
            keep.rupiah && value !== null ? `${stale() ? "/" : "·"} ${formatRupiah(value)}` : undefined,
            keep.last ? last() : undefined,
            keep.tail ? props.model : undefined,
            keep.tail ? props.effort : undefined,
          ]
          return parts.flatMap((part) => (part ? [` ${part}`] : [])).join(" ·")
        }
        // The newest request goes first, then the rupiah conversion, then the model and effort.
        const candidates = [
          { rupiah: true, last: true, tail: true },
          { rupiah: true, last: false, tail: true },
          { rupiah: true, last: false, tail: false },
          { rupiah: false, last: false, tail: true },
          { rupiah: false, last: false, tail: false },
        ] as const
        const shown = () =>
          candidates.find((option) => stringWidth(`${icon()} · ${label()}${append(option)}`) <= width()) ??
          candidates[candidates.length - 1]
        return (
          <text fg={theme.text.muted}>
            <span
              style={{
                fg: state() === "up" ? theme.text.feedback.success.base : theme.text.feedback.error.base,
              }}
            >
              {icon()}
            </span>
            {/* The theme has no money role yet, so a live balance maps to warning; a stale one stays muted. */}
            {" · "}
            <span
              style={{
                fg: balance() !== null && !stale() ? theme.text.feedback.warning.base : theme.text.muted,
              }}
            >
              {label()}
            </span>
            {append(shown())}
          </text>
        )
      }}
    </Show>
  )
}

function StatusPlaceholder(props: { connection?: Connection }) {
  const theme = useTheme()
  return (
    <>
      <Show when={props.connection === "disconnected"}>
        <text fg={theme.text.muted}>○ belum terhubung</text>
      </Show>
      <Show when={props.connection === "checking"}>
        <text fg={theme.text.muted}>○ memeriksa GripHub…</text>
      </Show>
      <Show when={props.connection === "connected"}>
        <text fg={theme.text.muted}>
          <span style={{ fg: theme.text.feedback.success.base }}>● …</span>
          {" · memuat saldo…"}
        </text>
      </Show>
    </>
  )
}

function UpdateNotification(props: { width: number }) {
  const update = useUpdateNotification()
  const exit = useExit()
  const theme = useTheme()
  const [hovered, setHovered] = createSignal(false)
  const backdrop = () => (hovered() ? theme.background.action.primary.hovered : theme.background.base)
  createEffect(() => {
    update.notification()
    setHovered(false)
  })

  return (
    <Show when={update.notification()} keyed>
      {(state) => {
        const remote = state.source === "server" && state.remote
        return (
          <Show when={!remote || state.type === "available"}>
            <box
              flexShrink={0}
              flexDirection="row"
              justifyContent="center"
              width={props.width}
              maxWidth="100%"
              gap={1}
              backgroundColor={hovered() ? theme.background.action.primary.hovered : undefined}
              onMouseOver={() => setHovered(true)}
              onMouseOut={() => setHovered(false)}
              onMouseUp={() => {
                if (remote) return update.dismiss()
                if (state.type === "installed") return exit()
                update.open?.("notification")
              }}
            >
              <FadeInText fg={theme.text.muted} backdrop={backdrop()}>
                <Show when={!remote}>
                  <span style={{ fg: theme.text.action.primary.selected }}>
                    {state.type === "installed" ? "/exit" : "/update"}
                  </span>
                </Show>
                {remote
                  ? "remote server update available"
                  : state.type === "installed"
                    ? ` restart to use v${state.version}`
                    : ` to install v${state.version}`}
              </FadeInText>
            </box>
          </Show>
        )
      }}
    </Show>
  )
}
