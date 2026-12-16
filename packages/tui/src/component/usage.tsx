import type { ModelInfo, SessionMessageAssistant } from "@opencode/client"
import { GoRefusal } from "@opencode/schema/go-refusal"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { useData } from "../context/data"
import { Keymap } from "../context/keymap"
import { useLocal } from "../context/local"
import { useLocation } from "../context/location"
import { useRoute } from "../context/route"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { truncateWidth } from "../util/locale"
import { stringWidth } from "../util/string-width"
import {
  availableCredits,
  balanceUpdatedLabel,
  createGriphubUsage,
  discountLabel,
  formatCredits,
  formatRupiah,
  isBalanceStale,
  portalError,
  type BillingRequest,
  type Snapshot,
} from "../griphub-usage"
import { SplitBorder } from "../ui/border"
import { Link } from "../ui/link"
import { DIALOG_INSET, DIALOG_LIST_INSET, DialogHeader, DialogLayout, dialogWidthFor, useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { hasGriphubConnection } from "../util/connected-provider"
import { DialogIntegration } from "./dialog-integration"
import {
  formatDollars,
  formatDay,
  formatReset,
  goActionLabel,
  goWindowName,
  limitScope,
  modelUsage,
  goLimitLink,
  goLimitName,
  refusalReset,
  retryReset,
  servedByConsole,
  usageLevel,
  type ModelUsage,
} from "../util/usage-limits"

/**
 * The OpenCode Console limits on this location's models. Limits load once; `refresh` reloads them, since spend moves
 * with every request, and keeps showing the ones already loaded meanwhile.
 */
export function useUsageLimits() {
  const data = useData()
  const location = useLocation()
  const ref = () => location.ref ?? data.location.default()
  const providers = createMemo(() => new Map((data.location.provider.list(ref()) ?? []).map((item) => [item.id, item])))
  const integrations = createMemo(() => data.location.integration.list(ref()) ?? [])
  const info = () => data.location.usage.limits(ref())
  const usage = (model: ModelInfo) => {
    const value = info()
    return value ? modelUsage(value, model, providers().get(model.providerID)) : undefined
  }
  return {
    /** Undefined until loaded, and null when the location isn't signed in to OpenCode Console. */
    info,
    load: (refresh = false) => {
      if (refresh) data.location.usage.invalidate(ref())
      void data.location.usage.sync(ref()).catch(() => undefined)
    },
    models: () => data.location.model.list(ref()) ?? [],
    usage,
    /** The workspace's Go allowance, shown at the top of `/usage`. */
    go: () => info()?.go,
    /** GripHub's own branch follows its connection, so its catalog can still be loading. */
    griphub: () => hasGriphubConnection(integrations()),
    served: (providerID: string) => servedByConsole(providers().get(providerID)),
    /** Whether OpenCode Console serves the provider, Go included. */
    fromConsole: (providerID: string) => providers().get(providerID)?.integrationID === "opencode",
    /** A paid model OpenCode Console serves without any limit on it. */
    unlimited: (model: ModelInfo) =>
      Boolean(info()) &&
      servedByConsole(providers().get(model.providerID)) &&
      !model.cost.every((cost) => cost.input === 0) &&
      usage(model) === undefined,
  }
}

/** How a model's limits read where they are short on space: nothing while there's plenty left. */
export function limitLabel(usage: ModelUsage | undefined, model: ModelInfo) {
  if (!usage) return undefined
  const level = usageLevel(usage, model)
  if (level === "plenty") return undefined
  if (level === "reached") return { text: "Limit tercapai", danger: true }
  return { text: `${formatDollars(usage.left)} tersisa`, danger: level === "out" }
}

/**
 * `/usage`: GripHub's own balance and billing when its provider is connected, otherwise the models the OpenCode
 * Console workspace limits. The two products are unrelated, so a GripHub user is never sent to Console.
 */
export function DialogUsage(props: { snapshot?: Snapshot | null } = {}) {
  const limits = useUsageLimits()
  const route = useRoute()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  onMount(() => limits.load(true))
  const griphub = createMemo(() => limits.griphub())
  const griphubModels = createMemo(() => limits.models().some((model) => model.providerID === "griphub"))
  const sessionID = () => (route.data.type === "session" ? route.data.sessionID : undefined)
  const key = (model: ModelInfo) => `${model.providerID}/${model.id}`
  const rows = createMemo(() =>
    limits
      .models()
      .flatMap((model) => {
        const usage = limits.usage(model)
        return usage ? [{ model, usage, level: usageLevel(usage, model) }] : []
      })
      .toSorted((a, b) => a.model.name.localeCompare(b.model.name)),
  )
  // The Go allowance comes first, above the Console limits.
  const go = createMemo(() => {
    const value = limits.go()
    if (!value) return []
    return GO_WINDOWS.map(([window, title]) => ({ title, value: `go:${window}`, meter: value[window] }))
  })
  // Spend shared between models would look counted twice on every row, so only the selected one shows it.
  const [active, setActive] = createSignal<string>()
  const selected = () => active() ?? go()[0]?.value ?? (rows()[0] ? key(rows()[0].model) : undefined)
  const resets = () => Math.min(...rows().map((row) => row.usage.resetsAt))

  return (
    <Switch>
      {/* GripHub bills its own account, so its section replaces the Console list instead of adding a login hint. */}
      <Match when={griphub() && griphubModels()}>
        <DialogGriphubUsage snapshot={props.snapshot} sessionID={sessionID()} />
      </Match>
      {/* The credential is stored but its catalog has not arrived yet: don't fall through to the Console branch. */}
      <Match when={griphub()}>
        <DialogGriphubPreparing />
      </Match>
      <Match when={limits.info()}>
        {(info) => (
          <DialogSelect
            title="Pemakaian"
            description={[
              info().workspace.name ? `Workspace: ${info().workspace.name}` : undefined,
              rows().length > 0
                ? `${go().length > 0 ? "Batas Console direset" : "Direset"} ${formatReset(resets())}`
                : undefined,
            ]
              .filter(Boolean)
              .join(" · ")}
            placeholder="Cari model"
            options={[
              ...go().map((row) => ({
                title: row.title,
                value: row.value,
                category: "OpenCode Go",
                description: `reset ${formatReset(row.meter.resetsAt)}`,
                footer: `${Math.round(row.meter.percent)}% terpakai`,
                footerColor: row.meter.limited ? theme.text.feedback.error.base : undefined,
              })),
              ...rows().map((row) => ({
                title: row.model.name,
                value: key(row.model),
                category: go().length > 0 ? "Batas Console" : undefined,
                footer: selected() === key(row.model) ? `${formatDollars(row.usage.left)} tersisa` : undefined,
                footerColor:
                  row.level === "out" || row.level === "reached" ? theme.text.feedback.error.base : undefined,
                onSelect: () => dialog.replace(() => <DialogUsageModel model={row.model} />),
              })),
            ]}
            onMove={(option) => setActive(option.value)}
            emptyView={
              <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
                <text fg={theme.text.muted} wrapMode="word">
                  Tidak ada batas untuk model Anda. Model berbayar berhenti hanya jika kredit workspace habis.
                </text>
              </box>
            }
          />
        )}
      </Match>
      <Match when={limits.info() === null}>
        <DialogLayout header={<DialogHeader title="Pemakaian" />}>
          <text fg={theme.text.muted} wrapMode="word">
            Masuk ke OpenCode Console dengan /connect untuk melihat batas pemakaian workspace Anda.
          </text>
        </DialogLayout>
      </Match>
      <Match when={true}>
        <DialogLayout header={<DialogHeader title="Pemakaian" />}>
          <text fg={theme.text.muted}>Memuat…</text>
        </DialogLayout>
      </Match>
    </Switch>
  )
}

/** GripHub is connected but its catalog is still empty, so offer a retry instead of sending the user to Console. */
function DialogGriphubPreparing() {
  const limits = useUsageLimits()
  const data = useData()
  const location = useLocation()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const retry = () => {
    limits.load(true)
    // The catalog is served by the provider/model endpoints, so retry those as well as the balance.
    data.location.provider.invalidate(location.ref)
    data.location.model.invalidate(location.ref)
    void Promise.all([
      data.location.provider.sync(location.ref),
      data.location.model.sync(location.ref),
    ]).catch(() => undefined)
  }
  return (
    <DialogSelect
      title="Pemakaian GripHub"
      options={[
        {
          title: "Coba lagi",
          value: "retry",
          description: "Muat ulang katalog GripHub",
          onSelect: retry,
        },
        {
          title: "Kembali ke /connect",
          value: "connect",
          description: "Periksa key GripHub",
          onSelect: () => dialog.replace(() => <DialogIntegration integrationID="griphub" />),
        },
      ]}
      footer={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted} wrapMode="word">
            Menyiapkan katalog GripHub…
          </text>
        </box>
      }
    />
  )
}

/** The GripHub dashboard, where the balance, key and invoices are managed. */
const GRIPHUB_PORTAL = "https://griphubrouter.web.id/portal"

const expiryFormat = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" })

/** GripHub's own balance, expiry, discount and recent requests, one line each so a short terminal still fits. */
function DialogGriphubUsage(props: { snapshot?: Snapshot | null; sessionID?: string }) {
  // Only mounts while GripHub is connected, so the shared file is not polled for Console-only workspaces.
  const polled = createGriphubUsage()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const usage = () => (props.snapshot === undefined ? polled() : (props.snapshot ?? undefined))
  // The dialog insets are not part of the scroll row, so the request lines get what is left of its width.
  const width = () => Math.max(16, dialogWidthFor("medium", dimensions().width) - DIALOG_INSET * 2)
  // The request list scrolls rather than growing the dialog past a short terminal.
  const listHeight = () => Math.max(3, Math.min(12, Math.floor(dimensions().height / 2) - 8))
  const requests = () => usage()?.billing?.requests ?? []
  const stale = () => {
    const value = usage()
    return value !== undefined && isBalanceStale(value, Date.now())
  }
  const balance = () => {
    const value = usage()
    if (!value) return "memuat saldo…"
    if (value.balance === null) return value.balanceAt ? "saldo tidak diketahui" : "memuat saldo…"
    return `${stale() ? "saldo terakhir" : "saldo"} ${formatCredits(value.balance)} · ${formatRupiah(value.balance)}`
  }
  const meta = () => {
    const value = usage()
    if (!value) return undefined
    const expiry = value.creditExpiresAt
    const at = expiry ? Date.parse(expiry) : Number.NaN
    return [
      Number.isFinite(at) ? `hangus ${expiryFormat.format(at)}` : undefined,
      discountLabel(value),
    ]
      .filter(Boolean)
      .join(" · ")
  }
  const session = () => {
    const id = props.sessionID
    const billing = id ? usage()?.billing?.sessions[id] : undefined
    return billing ? `sesi ini ${billing.exact ? "" : "≈"}${formatCredits(billing.credits)}` : undefined
  }
  const banner = () => portalError(usage()?.status)
  const detail = () => {
    const value = usage()
    if (!value) return undefined
    const net = value.available === undefined && value.reserved === undefined ? undefined : availableCredits(value)
    return [
      balanceUpdatedLabel(value, Date.now()),
      net == null ? undefined : `sisa ${formatCredits(net)}`,
      value.reserved === undefined || value.reserved <= 0 ? undefined : `${formatCredits(value.reserved)} direservasi`,
    ]
      .filter(Boolean)
      .join(" · ")
  }

  return (
    <DialogLayout header={<DialogHeader title="Pemakaian GripHub" />}>
      <box gap={1}>
        <Show when={banner()}>
          {(line) => (
            <box flexShrink={0}>
              <text fg={theme.text.feedback.error.base} wrapMode="word">
                ⚠ {line()}
              </text>
            </box>
          )}
        </Show>
        <box flexShrink={0}>
          <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="word">
            {balance()}
          </text>
          <Show when={meta()}>
            {(line) => (
              <text fg={theme.text.muted} wrapMode="word">
                {line()}
              </text>
            )}
          </Show>
          <Show when={session()}>
            {(line) => (
              <text fg={theme.text.muted} wrapMode="word">
                {line()}
              </text>
            )}
          </Show>
          <Show when={detail()}>
            {(line) => (
              <text fg={theme.text.muted} wrapMode="word">
                {line()}
              </text>
            )}
          </Show>
        </box>
        <Show
          when={requests().length > 0}
          fallback={
            <text fg={theme.text.muted} wrapMode="word">
              Belum ada request terbaru.
            </text>
          }
        >
          <box flexShrink={0}>
            <text fg={theme.text.muted}>{requests().length} terakhir</text>
            <scrollbox maxHeight={listHeight()} scrollbarOptions={{ visible: false }}>
              <For each={requests()}>
                {(request) => {
                  const row = () => requestRow(request, width())
                  return (
                    <text wrapMode="none">
                      <span style={{ fg: theme.text.muted }}>{row().time} </span>
                      <span style={{ fg: theme.text.base }}>{row().model}</span>
                      <span style={{ fg: theme.text.base }}> {row().charge}</span>
                      <Show when={row().floor}>
                        <span style={{ fg: theme.text.feedback.warning.base }}> {row().floor}</span>
                      </Show>
                      <Show when={row().status}>
                        <span
                          style={{ fg: row().failed ? theme.text.feedback.error.base : theme.text.muted }}
                        >
                          {" "}
                          {row().status}
                        </span>
                      </Show>
                    </text>
                  )
                }}
              </For>
            </scrollbox>
          </box>
        </Show>
      </box>
      <box paddingTop={1} flexShrink={0}>
        <text fg={theme.text.muted}>Dashboard GripHub</text>
        <Link href={GRIPHUB_PORTAL} fg={theme.text.base} wrapMode="word" />
      </box>
    </DialogLayout>
  )
}

/** One request as a single width-bounded line; the model is what shortens when space runs out. */
export function requestRow(request: BillingRequest, width: number) {
  const time = requestTime(request.timestamp)
  const charge = formatCredits(request.creditsCharged)
  const floor = request.atFloor ? "floor" : undefined
  const build = (badge: string | undefined, status: ReturnType<typeof requestStatus>) => {
    const fixed = [time, charge, ...(badge ? [badge] : []), ...(status ? [status.label] : [])]
    const room = width - fixed.reduce((sum, token) => sum + stringWidth(token), 0) - fixed.length
    const model = truncateWidth(request.model, Math.max(1, room))
    return {
      time,
      model,
      charge,
      floor: badge,
      status: status?.label,
      failed: status?.failed ?? false,
      text: [time, model, ...fixed.slice(1)].join(" "),
    }
  }
  // Keep the status and then the floor badge while the line fits; the time, model and charge never give way.
  const status = requestStatus(request.status)
  return (
    [build(floor, status), build(floor, undefined), build(undefined, undefined)].find(
      (row) => stringWidth(row.text) <= width,
    ) ?? build(undefined, undefined)
  )
}

function requestTime(timestamp: string) {
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return "--:--"
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

/** The portal's status in a few cells, with whether it is an outcome worth flagging in the row's color. */
function requestStatus(status: string) {
  const value = status.trim().toLowerCase()
  if (!value) return undefined
  if (value === "success" || value === "completed") return { label: "ok", failed: false }
  if (value === "error" || value === "failed" || value === "failure") return { label: "gagal", failed: true }
  if (value === "cancelled" || value === "canceled") return { label: "batal", failed: true }
  if (value === "timeout") return { label: "timeout", failed: true }
  if (value === "queued" || value === "pending") return { label: "antre", failed: false }
  if (value === "running" || value === "processing") return { label: "jalan", failed: false }
  return { label: truncateWidth(status.trim(), 7), failed: false }
}

/** Every limit on one model, the one setting what's left marked. */
export function DialogUsageModel(props: { model: ModelInfo }) {
  const limits = useUsageLimits()
  const theme = useTheme().surface("dialog")
  const usage = () => limits.usage(props.model)
  const short = () => {
    const value = usage()
    if (!value) return false
    const level = usageLevel(value, props.model)
    return level === "out" || level === "reached"
  }
  const workspace = () => limits.info()?.workspace.name

  return (
    <DialogLayout
      header={
        <DialogHeader
          titleView={
            <text fg={theme.text.base}>
              <span style={{ fg: theme.text.muted }}>Pemakaian › </span>
              {props.model.name}
            </text>
          }
        />
      }
    >
      <Show when={usage()} fallback={<text fg={theme.text.muted}>Tidak ada batas untuk {props.model.name}.</text>}>
        {(value) => (
          <box gap={1}>
            <box>
              <text fg={short() ? theme.text.feedback.error.base : theme.text.base} attributes={TextAttributes.BOLD}>
                {formatDollars(value().left)} tersisa
              </text>
              <text fg={theme.text.muted}>Reset {formatReset(value().resetsAt)}</text>
            </box>
            <box>
              <text fg={theme.text.muted}>Batas</text>
              <For each={value().limits}>
                {(item, index) => (
                  <box>
                    <text fg={theme.text.base}>
                      <span
                        style={{
                          fg:
                            index() > 0
                              ? theme.text.muted
                              : value().reached
                                ? theme.text.feedback.error.base
                                : theme.text.feedback.warning.base,
                        }}
                      >
                        {index() === 0 ? "•" : "-"}{" "}
                      </span>
                      {formatDollars(item.spent)} terpakai dari {formatDollars(item.budget.limit)}
                    </text>
                    <box paddingLeft={2}>
                      <text fg={theme.text.muted} wrapMode="word">
                        {limitScope(item.budget, workspace())}
                      </text>
                    </box>
                  </box>
                )}
              </For>
            </box>
          </box>
        )}
      </Show>
    </DialogLayout>
  )
}

const GO_WINDOWS = [
  ["rolling", "5 jam"],
  ["weekly", "Mingguan"],
  ["monthly", "Bulanan"],
] as const

// Each warning shows once per model while OpenCode runs, however many sessions use the model.
const warned = new Set<string>()

/** Reloads limits as the session's turns end, and warns once as the selected model runs low and once at its limit. */
export function useUsageAlerts(sessionID: () => string) {
  const data = useData()
  const local = useLocal()
  const toast = useToast()
  const keymap = Keymap.use()
  const limits = useUsageLimits()
  onCleanup(
    data.on("session.execution.succeeded", (event) => {
      if (event.data.sessionID === sessionID() && limits.info()) limits.load(true)
    }),
  )
  createEffect(() => {
    const selected = local.model.current()
    const model = limits
      .models()
      .find((item) => item.providerID === selected?.providerID && item.id === selected?.modelID)
    const usage = model && limits.usage(model)
    if (!model || !usage) return
    const level = usageLevel(usage, model)
    if (level === "plenty") return
    const key = `${model.providerID}/${model.id}:${level === "reached" ? "reached" : "low"}`
    if (warned.has(key)) return
    warned.add(key)
    if (level === "reached") {
      toast.show({
        title: `${model.name}: limit tercapai`,
        message: `Reset ${formatReset(usage.resetsAt)}`,
        variant: "error",
        action: { label: "Ganti model", run: () => keymap.dispatch("model.list") },
      })
      return
    }
    toast.show({
      title: `${model.name} hampir habis`,
      message: `sisa ${formatDollars(usage.left)} · reset ${formatReset(usage.resetsAt)}`,
      variant: "warning",
      action: { label: "Lihat pemakaian", run: () => keymap.dispatch("usage.show") },
    })
  })
}

/** Why a turn stopped at a usage limit or for lack of credits, and how to keep going; nothing for other errors. */
export function useLimitNotice(message: () => SessionMessageAssistant) {
  const limits = useUsageLimits()
  const shortcut = Keymap.useShortcut("model.list")
  return createMemo(() => {
    const value = message()
    const error = value.error
    if (!error) return
    const reset = refusalReset(error) ?? retryReset(error, value.time.completed ?? value.time.created)
    const resets = reset === undefined ? "" : `Resets ${formatReset(reset)}. `
    const name =
      limits.models().find((item) => item.providerID === value.model.providerID && item.id === value.model.id)?.name ??
      value.model.id
    const go = goNotice(error, resets, limits.fromConsole(value.model.providerID))
    if (go) return { ...go, key: shortcut() ?? "/models" }
    if (error.type === "provider.go-limit")
      return {
        title: `OpenCode Go ${[goLimitName(error), "usage limit reached"].filter(Boolean).join(" ")}`,
        body: `${resets}Switch to a free model with`,
        key: shortcut() ?? "/models",
        link: { label: "Or turn on Extra Usage on your Go page to keep going now:", href: goLimitLink(error) },
      }
    if (error.type === "provider.model-budget-limit")
      return { title: `${name} usage limit reached`, body: `${resets}Switch model with`, key: shortcut() ?? "/models" }
    if (error.type === "provider.budget-limit")
      return {
        title: "Usage limit reached",
        body: `${resets}Paid models are paused. Switch to a free model with`,
        key: shortcut() ?? "/models",
      }
    if (error.status === 402 && limits.served(value.model.providerID))
      return {
        title: `${limits.info()?.workspace.name ?? "Your workspace"} is out of credits`,
        body: "Paid models are paused until an admin adds credits in OpenCode Console.",
      }
    return undefined
  })
}

/**
 * A Go refusal, usage limit or empty balance says what happened, when Go comes back, and links the steps OpenCode
 * Console offers in its metadata. Without an offered step it is left to the notice or error line shown before, except
 * that a limit or empty balance names who can take the step.
 */
function goNotice(error: NonNullable<SessionMessageAssistant["error"]>, resets: string, fromConsole: boolean) {
  // Console's free limit says the workspace has Go while this client is still on a free model: the fix is to pick a
  // Go model, not a step in Console's metadata.
  if (error.type === "provider.go-active")
    return { title: "OpenCode Go is active", body: "Switch to an OpenCode Go model with" }
  // Any provider can answer 402 with a body, so only OpenCode Console's own gets Go's wording.
  const funding = error.status === 402 && fromConsole
  if (!funding && error.type !== "provider.go-limit" && error.type !== "provider.go-access") return
  const refusal = GoRefusal.decode(error.response?.body)
  if (!refusal) return
  const plan = GoRefusal.planName(refusal.product)
  const links = [refusal.action, refusal.secondary].flatMap((action) =>
    action ? [{ label: `${goActionLabel(action.kind, plan)}:`, href: action.url }] : [],
  )
  // Console offers no step to a plain member or a service key, only who can take it, so the notice says the same.
  const admin = (text: string) => (links.length > 0 ? "" : `${text} `)
  if (funding) {
    if (refusal.source === undefined || (links.length === 0 && refusal.workspace === undefined)) return
    const title = refusal.source === "go_balance" ? "OpenCode Go limit used up" : "Your balance is empty"
    const empty = refusal.source === "go_balance" ? "Your balance has run out. " : ""
    return {
      title,
      body: `${empty}${admin("An owner or admin can add balance.")}Switch to a free model with`,
      links,
    }
  }
  if (error.type === "provider.go-limit") {
    const title = `OpenCode ${plan} ${[goWindowName(refusal.limitName), "limit reached"].filter(Boolean).join(" ")}`
    if (links.length === 0 && refusal.workspace === undefined) return
    return {
      title,
      body: `${resets}${admin("An owner or admin can turn on Use balance.")}Switch to a free model with`,
      links,
    }
  }
  if (links.length === 0) return
  const body = (text: string) => ({ body: `${text} Switch to a free model with`, links })
  if (refusal.reason === "ended")
    return { title: `OpenCode ${plan} has ended`, ...body("Your sessions and settings are unchanged.") }
  if (refusal.reason === "paused")
    return refusal.resumesAt === undefined
      ? { title: `OpenCode ${plan} is paused`, ...body("It resumes on its own at the end of the pause.") }
      : {
          title: `OpenCode ${plan} is paused until ${formatDay(refusal.resumesAt)}`,
          ...body("It resumes on its own then."),
        }
  if (refusal.reason === "lapsed")
    return {
      title: `OpenCode ${plan} is waiting for its renewal`,
      ...body(
        refusal.action?.kind === "pay"
          ? `${plan} comes back as soon as next month is paid.`
          : `${plan} comes back once the payment method is updated.`,
      ),
    }
  return undefined
}

export function UsageLimitNotice(props: {
  notice: {
    title: string
    body: string
    key?: string
    link?: { label: string; href: string }
    links?: ReadonlyArray<{ label: string; href: string }>
  }
}) {
  const theme = useTheme()
  return (
    <box
      marginLeft={2}
      border={["left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <text fg={theme.text.base}>{props.notice.title}</text>
      <text fg={theme.text.muted} wrapMode="word">
        {props.notice.body}
        <Show when={props.notice.key}>
          {(key) => (
            <>
              {" "}
              <span style={{ fg: theme.text.base }}>{key()}</span> to continue.
            </>
          )}
        </Show>
      </text>
      <Show when={props.notice.link}>
        {(link) => (
          <box paddingTop={1}>
            <text fg={theme.text.muted} wrapMode="word">
              {link().label}
            </text>
            <Link href={link().href} fg={theme.text.base} />
          </box>
        )}
      </Show>
      <Show when={props.notice.links?.length}>
        <box paddingTop={1}>
          <For each={props.notice.links}>
            {(link, index) => (
              <box paddingTop={index() > 0 ? 1 : 0}>
                <text fg={theme.text.muted} wrapMode="word">
                  {link.label}
                </text>
                <Link href={link.href} fg={theme.text.base} />
              </box>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}
