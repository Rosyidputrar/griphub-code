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
import {
  availableCredits,
  balanceAgeLabel,
  createGriphubUsage,
  discountLabel,
  expiryLabel,
  expiryNotice,
  expiryNoticeDue,
  formatCredits,
  formatRequestCharge,
  formatRupiah,
  health,
  isBalanceStale,
  portalError,
  type Snapshot,
} from "../griphub-usage"
import { stringWidth } from "../util/string-width"
import { useStorage } from "../context/storage"
import { Keymap } from "../context/keymap"
import { useToast } from "../ui/toast"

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
  const toast = useToast()
  const keymap = Keymap.use()
  const [expiryState, setExpiryState] = useStorage().store<{ day: string; expiresAt: string; stages: string[] }>(
    "griphub-expiry",
    { initial: { day: "", expiresAt: "", stages: [] } },
  )
  // The storage write lands a few milliseconds later, so this also blocks a second poll from repeating the toast.
  const notified = new Set<string>()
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

  // Warn about expiring credits at most once a day per stage, so the notice survives relaunches without nagging.
  createEffect(() => {
    const value = usage()
    if (!value) return
    const now = Date.now()
    const notice = expiryNotice(value, now)
    const date = new Date(now)
    const day = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
    if (!notice || !expiryNoticeDue(expiryState, notice, day)) return
    const key = `${day}:${notice.stage}`
    if (notified.has(key)) return
    notified.add(key)
    toast.show({
      title: notice.stage === "expired" ? "Kredit GripHub sudah hangus" : `Kredit hangus ${notice.days} hari lagi`,
      message: `${expiryLabel(value, now, true)} · lihat /usage`,
      variant: notice.stage === "expired" ? "error" : notice.stage === "soon" ? "warning" : "info",
      action: { label: "Lihat saldo", run: () => keymap.dispatch("usage.show") },
    })
    void setExpiryState((draft) => {
      if (draft.expiresAt !== notice.expiresAt) {
        draft.expiresAt = notice.expiresAt
        draft.stages = []
      }
      draft.day = day
      draft.stages = [...draft.stages, notice.stage].slice(-4)
    }).catch(() => undefined)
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
              providerID={selection()?.providerID}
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
              <Prompt
                ref={bind}
                placeholders={placeholders()}
                placeholder={connection() === "disconnected" ? disconnectedPlaceholder.normal[0] : undefined}
                disabled={forms().length > 0}
              />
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

type StatusKeep = {
  expiry: "full" | "short" | false
  discount: boolean
  age: boolean
  rupiah: boolean
  last: boolean
  tail: boolean
}

export function GriphubStatus(props: {
  usage?: Snapshot
  model?: string
  effort?: string
  connection?: Connection
  /** The selected model's provider, so a same-named model from another provider never borrows GripHub's health. */
  providerID?: string
}) {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  return (
    <Show when={props.usage} fallback={<StatusPlaceholder connection={props.connection} />}>
      {(usage) => {
        const state = () => health(usage().models, props.model, props.providerID)
        const balance = () => availableCredits(usage())
        const stale = () => isBalanceStale(usage(), Date.now())
        const icon = () => (state() === "up" ? "● up" : "○ down")
        const failure = () => portalError(usage().status)
        // No live reading yet: say we are waiting instead of presenting an unknown balance as final.
        const label = () => {
          const value = balance()
          if (value === null) return usage().balanceAt ? "saldo tidak tersedia" : "memuat saldo…"
          return stale() ? `saldo terakhir ${formatCredits(value)}` : `sisa ${formatCredits(value)}`
        }
        const last = () => {
          const request = usage().billing?.requests[0]
          return request ? `terakhir ${formatRequestCharge(request)}` : undefined
        }
        const age = () => balanceAgeLabel(usage(), Date.now())
        const expiry = () => expiryLabel(usage(), Date.now())
        const expiryCompact = () => expiryLabel(usage(), Date.now(), true)
        const discount = () => discountLabel(usage())
        const width = () => dimensions().width - (dimensions().width < 44 ? 2 : 4)
        const append = (keep: StatusKeep) => {
          const value = balance()
          // Stale rupiah is the last-known conversion, so only that part uses `/`; the rest stay a ` · ` list.
          const parts: Array<[string | undefined, "/" | "·"]> = [
            [keep.expiry === "full" ? expiry() : keep.expiry === "short" ? expiryCompact() : undefined, "·"],
            [keep.discount ? discount() : undefined, "·"],
            [keep.age ? age() : undefined, "·"],
            [keep.rupiah && value !== null ? formatRupiah(value) : undefined, stale() ? "/" : "·"],
            [keep.last ? last() : undefined, "·"],
            [keep.tail ? props.model : undefined, "·"],
            [keep.tail ? props.effort : undefined, "·"],
          ]
          return parts.flatMap(([text, mark]) => (text ? [` ${mark} ${text}`] : [])).join("")
        }
        // Expiry and discount outrank the rupiah conversion, then the age and request, then the model tail.
        // The compact expiry lets a 40-column line keep the warning after the countdown no longer fits.
        const shown = () => {
          const base: StatusKeep = {
            expiry: expiry() ? "full" : false,
            discount: !!discount(),
            age: !!age(),
            rupiah: balance() !== null,
            last: !!last(),
            tail: !!(props.model || props.effort),
          }
          const candidates: StatusKeep[] = [
            base,
            { ...base, tail: false },
            { ...base, tail: false, last: false },
            { ...base, tail: false, last: false, age: false },
            { ...base, tail: false, last: false, age: false, rupiah: false },
            { ...base, tail: false, last: false, age: false, rupiah: false, discount: false },
            {
              ...base,
              tail: false,
              last: false,
              age: false,
              rupiah: false,
              discount: false,
              expiry: expiryCompact() ? "short" : false,
            },
            { ...base, tail: false, last: false, age: false, rupiah: false, discount: false, expiry: false },
          ]
          return (
            candidates.find((option) => stringWidth(`${icon()} · ${label()}${append(option)}`) <= width()) ??
            candidates[candidates.length - 1]
          )
        }
        return (
          <>
            <Show when={failure()}>
              {(message) => (
                <text fg={theme.text.muted}>
                  <span style={{ fg: theme.text.feedback.error.base }}>○</span>
                  {` ${message()}`}
                </text>
              )}
            </Show>
            <Show when={!failure()}>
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
            </Show>
          </>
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
