import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { contextUsage, formatContextUsage } from "../../util/session"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { TextAttributes } from "@opentui/core"
import { useInteractivity } from "../../context/interactivity"
import { stringWidth } from "../../util/string-width"
import { createGoal, GoalStatus } from "./goal"
import { busyCounts, busyTab } from "../../routes/session/composer/tabs"
import { useConfig } from "../../config"
import { usdIDR } from "../../util/griphub-rate"
import {
  availableCredits,
  createGriphubUsage,
  CREDIT_RUPIAH,
  findModel,
  formatCredits,
  formatRequestCharge,
  isBalanceStale,
  type Snapshot,
} from "../../griphub-usage"

const GRIPHUB_USD_IDR = usdIDR()
const rupiah = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 })

export function PromptFooter(props: {
  context: Plugin.Context
  sessionID?: string
  mode: "normal" | "shell"
  showDetails: boolean
  hints?: boolean
  /** Pins the usage line in tests and stories; null means "no snapshot" while production polls the shared file. */
  snapshot?: Snapshot | null
}) {
  const dimensions = useTerminalDimensions()
  const usage = createGriphubUsage()
  const currentUsage = () => (props.snapshot === undefined ? usage() : (props.snapshot ?? undefined))
  const [liveHovered, setLiveHovered] = createSignal(false)
  const counts = createMemo(() =>
    props.sessionID
      ? busyCounts({ data: props.context.data, sessionID: props.sessionID, location: props.context.location })
      : { scripts: 0, subagents: 0, shells: 0 },
  )
  const scripts = createMemo(() => label(counts().scripts, "script"))
  const subagents = createMemo(() => label(counts().subagents, "subagent"))
  const shells = createMemo(() => label(counts().shells, "shell"))
  const status = createMemo(() => {
    if (!props.sessionID) return []
    const session = props.context.data.session.get(props.sessionID)
    if (!session) return []
    const context = contextUsage(
      props.context.data.session.message.list(props.sessionID),
      props.context.data.location.model.list(session.location),
      session.revert?.messageID,
    )
    const cost = props.context.data.session.cost(props.sessionID)
    const snapshot = currentUsage()
    // Billing carries the portal's own session total and last request; the cost estimate stays as the fallback.
    const billing = snapshot?.billing?.sessions[props.sessionID]
    // GripHub's numbers must never leak into another provider's session; a billing entry proves the session is GripHub's.
    const griphub = session.model?.providerID === "griphub" || billing !== undefined
    const providerID = session.model?.providerID ?? "griphub"
    const last = billing?.last
    const model = griphub ? findModel(snapshot?.models ?? [], session.model?.id, providerID) : undefined
    const floor = model?.floorCredits ?? undefined
    const credits = (cost * GRIPHUB_USD_IDR) / CREDIT_RUPIAH
    const remaining = snapshot ? availableCredits(snapshot) : null
    const stale = snapshot ? isBalanceStale(snapshot, Date.now()) : false
    // A rejected key or unreachable portal means the balance is unknown right now, not a live `sisa` value.
    const failed = snapshot?.status !== undefined && snapshot.status.state !== "ok"
    return promptFooterStatus({
      width: dimensions().width,
      context: context ? formatContextUsage(context.tokens, context.percent) : undefined,
      // A session total is exact only once every estimate in it was replaced by a final portal invoice.
      credits: !griphub
        ? undefined
        : billing
          ? `sesi ${billing.exact ? "" : "≈"}${formatCredits(billing.credits)}`
          : cost > 0
            ? `≈${formatCredits(credits)}${floor !== undefined && credits < floor ? " (floor)" : ""}`
            : undefined,
      last: griphub && last ? `terakhir ${formatRequestCharge(last)}` : undefined,
      // The floor is per request in billing mode; the old estimate only knows the session's model floor.
      floor: griphub && !billing && floor !== undefined ? `min ${formatCredits(floor, false)}/req` : undefined,
      balance: !griphub
        ? undefined
        : failed
          ? "sisa ?"
          : remaining == null
            ? undefined
            : stale
              ? // The unit is already clear from the session total, and `(basi)` keeps the narrow footer honest.
                `sisa ${formatCredits(remaining, false)} (basi)`
              : `sisa ${formatCredits(remaining)}`,
      // Credits supersede the rupiah estimate when a snapshot priced the session; without one it is all we have.
      rupiah: griphub
        ? snapshot || cost <= 0
          ? undefined
          : `≈Rp${rupiah.format(cost * GRIPHUB_USD_IDR)}`
        : cost > 0
          ? `≈Rp${rupiah.format(cost * GRIPHUB_USD_IDR)}`
          : undefined,
    })
  })
  const live = createMemo(() => [scripts(), subagents(), shells()].filter((item): item is string => Boolean(item)))
  const goal = createGoal(props.context, () => props.sessionID)
  // Prompt hints read as disabled while the session does not own input, e.g. while a side panel is focused.
  const interactive = useInteractivity()
  const shortcut = (id: string) => props.context.keymap.shortcuts(id)[0]
  const layout = createMemo(() => {
    const hints = props.hints !== false
    const command = hints ? shortcut("command.palette.show") : undefined
    if (status().length === 0) return { usage: false, shortcuts: hints && dimensions().width >= 44 }
    return promptFooterLayout({
      width: Math.max(0, dimensions().width - 8),
      usage: status(),
      shortcuts: command ? [`${command} command`] : [],
    })
  })

  return (
    <Switch>
      <Match when={props.mode === "normal"}>
        <Switch>
          <Match when={goal() || live().length > 0 || status().length > 0}>
            <box flexDirection="row" flexShrink={props.showDetails && layout().usage ? 0 : 1} minWidth={0}>
              <Show when={live().length > 0}>
                <box
                  flexShrink={0}
                  onMouseOver={() => setLiveHovered(true)}
                  onMouseOut={() => setLiveHovered(false)}
                  onMouseUp={() => props.context.keymap.dispatch("session.child.first", busyTab(counts()))}
                >
                  <text
                    fg={liveHovered() ? props.context.theme.text.base : props.context.theme.text.muted}
                    wrapMode="none"
                  >
                    <Show when={shortcut("session.child.first")}>
                      {(value) => <span style={{ fg: props.context.theme.text.base }}>{value()} </span>}
                    </Show>
                    {live().join(" · ")}
                  </text>
                </box>
              </Show>
              <Show when={props.sessionID && goal()}>
                <Show when={live().length > 0}>
                  <text fg={props.context.theme.text.muted} wrapMode="none" flexShrink={0}>
                    {" · "}
                  </text>
                </Show>
                <GoalStatus context={props.context} sessionID={props.sessionID ?? ""} goal={goal} />
              </Show>
              <Show when={props.showDetails && layout().usage && status().length > 0}>
                <text fg={props.context.theme.text.muted} wrapMode="none" flexShrink={0}>
                  <Show when={live().length > 0 || goal()}> · </Show>
                  {status().join(" · ")}
                </text>
              </Show>
            </box>
          </Match>
          <Match when={props.showDetails && layout().shortcuts}>
            <text
              fg={interactive() ? props.context.theme.text.base : props.context.theme.text.action.primary.disabled}
              attributes={interactive() ? 0 : TextAttributes.DIM}
              flexShrink={0}
            >
              {shortcut("agent.cycle")}{" "}
              <span style={interactive() ? { fg: props.context.theme.text.muted } : {}}>agen</span>
            </text>
          </Match>
        </Switch>
        <Show when={props.showDetails && layout().shortcuts}>
          <text
            fg={interactive() ? props.context.theme.text.base : props.context.theme.text.action.primary.disabled}
            attributes={interactive() ? 0 : TextAttributes.DIM}
            wrapMode="none"
            flexShrink={0}
          >
            {shortcut("command.palette.show")}{" "}
            <span style={interactive() ? { fg: props.context.theme.text.muted } : {}}>command</span>
          </text>
        </Show>
      </Match>
      <Match when={props.mode === "shell"}>
        <text fg={props.context.theme.text.base} flexShrink={0}>
          esc{" "}
          <span style={{ fg: props.context.theme.text.muted }}>
            {dimensions().width < 44 ? "shell" : "keluar mode shell"}
          </span>
        </text>
      </Match>
    </Switch>
  )
}

export default Plugin.define({
  id: "opencode.prompt.footer",
  setup(context) {
    context.ui.slot({
      append: "prompt.footer",
      render: (props) => {
        const config = useConfig().data
        return (
          <PromptFooter
            context={context}
            sessionID={props.sessionID}
            mode={props.mode}
            showDetails={props.showDetails}
            hints={config.prompt?.hints}
          />
        )
      },
    })
  },
})

function promptFooterLayout(input: { width: number; usage: string[]; shortcuts: string[] }) {
  const usage = input.usage.join(" · ")
  const shortcuts = input.shortcuts.join(" · ")
  if (usage && shortcuts && stringWidth(`${usage} · ${shortcuts}`) <= input.width) {
    return { usage: true, shortcuts: true }
  }
  // A long usage line still owns the row; it only costs the shortcut hints.
  if (usage && stringWidth(usage) <= input.width) return { usage: true, shortcuts: false }
  if (!usage && shortcuts && stringWidth(shortcuts) <= input.width) return { usage: false, shortcuts: true }
  return { usage: false, shortcuts: false }
}

/**
 * The session total and the remaining balance outrank the context, the last request and the model floor when the footer
 * is narrow; the last request and the rupiah estimate fill whatever width is left.
 */
function promptFooterStatus(input: {
  width: number
  context?: string
  credits?: string
  last?: string
  floor?: string
  balance?: string
  rupiah?: string
}) {
  const parts = {
    context: input.context,
    credits: input.credits,
    last: input.last,
    floor: input.floor,
    balance: input.balance,
    rupiah: input.rupiah,
  }
  const order = ["context", "credits", "last", "floor", "balance", "rupiah"] as const
  const kept = new Set<(typeof order)[number]>()
  if (parts.credits) kept.add("credits")
  if (!kept.size && parts.context) kept.add("context")
  const fits = () =>
    stringWidth(
      order.flatMap((key) => (kept.has(key) && parts[key] ? [parts[key]] : [])).join(" · "),
    ) <= Math.max(0, input.width - 8)
  for (const key of ["balance", "context", "last", "floor", "rupiah"] as const) {
    if (!parts[key]) continue
    kept.add(key)
    if (!fits()) kept.delete(key)
  }
  return order.flatMap((key) => (kept.has(key) && parts[key] ? [parts[key]] : []))
}

function label(count: number, noun: string) {
  return count ? `${count} ${noun}${count === 1 ? "" : "s"}` : undefined
}
