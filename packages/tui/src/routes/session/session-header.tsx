import { createMemo, For, Show } from "solid-js"
import { useTheme } from "../../context/theme"
import { Locale } from "../../util/locale"
import { stringWidth } from "../../util/string-width"
import { useTerminalDimensions } from "../../util/terminal-dimensions"

/**
 * "nearest" is right for a context limit, which is a fixed capacity. Usage rounds "down" instead so a
 * nearly full context never looks full: 199.600 of 200.000 shows as 199,6k/200k, not 200k/200k.
 */
export function formatTokens(value: number, mode: "down" | "nearest" = "nearest") {
  if (!Number.isFinite(value) || value < 0) return
  if (mode === "down") {
    if (value < 1_000) return String(Math.floor(value))
    if (value < 1_000_000) return `${tenths(value / 1_000)}k`
    return `${tenths(value / 1_000_000)}M`
  }
  const rounded = Math.round(value)
  if (rounded < 1_000) return String(rounded)
  const thousands = Math.round(rounded / 1_000)
  if (thousands < 1_000) return `${thousands}k`
  return `${(rounded / 1_000_000).toFixed(1).replace(/\.0$/, "").replace(".", ",")}M`
}

function tenths(value: number) {
  return (Math.floor(value * 10) / 10).toFixed(1).replace(/\.0$/, "").replace(".", ",")
}

/**
 * Usage may only be shown against a context limit from the same model. After `/model` the latest
 * assistant step still belongs to the previous model, so its tokens must not be paired with the new
 * model's limit.
 */
export function headerUsage(input: {
  used?: number
  limit?: number
  usedModel?: { providerID: string; id: string }
  selectedModel?: { providerID: string; id: string }
}) {
  if (input.used === undefined) return { used: undefined, limit: undefined }
  const same =
    input.usedModel !== undefined &&
    input.selectedModel !== undefined &&
    input.usedModel.providerID === input.selectedModel.providerID &&
    input.usedModel.id === input.selectedModel.id
  return { used: input.used, limit: same ? input.limit : undefined }
}

/**
 * The configured model and the model actually running, joined by an arrow. The running model is what the user is
 * billed for, so it is shortened last. Equal models render without an arrow.
 */
export function rerouteLabel(from: string, to: string, width = 80) {
  if (from === to) return Locale.truncateWidth(from, width)
  const arrow = " → "
  const label = `${from}${arrow}${to}`
  if (Locale.truncateWidth(label, width) === label) return label
  const room = width - arrow.length - to.length
  if (room >= 4) return `${Locale.truncateWidth(from, room)}${arrow}${to}`
  return Locale.truncateWidth(label, width)
}

/**
 * The one-line session header: model, effort and context usage. Unknown parts are omitted rather
 * than guessed, so a session without a model or usage renders nothing. A rerouted step shows the
 * actual model instead of the configured one, and drops effort because the fallback discards it.
 *
 * Width priority is model, then usage, then effort: a narrow terminal drops effort before usage and
 * ellipsizes the model only when even the model alone no longer fits. Usage is never cut in half.
 */
export function headerSegments(
  input: {
    model?: string
    reroute?: { from: string; to: string }
    effort?: string
    used?: number
    limit?: number
  },
  width: number,
): { kind: "model" | "effort" | "usage"; text: string }[] {
  const label = input.reroute ? rerouteLabel(input.reroute.from, input.reroute.to) : input.model
  const used = input.used === undefined ? undefined : formatTokens(input.used, "down")
  const limit = input.limit === undefined ? undefined : formatTokens(input.limit)
  const usage = used === undefined ? undefined : limit === undefined ? used : `${used}/${limit}`
  if (!label && usage === undefined) return []

  const segments = [
    ...(label ? [{ kind: "model" as const, text: `● ${label}` }] : []),
    ...(input.effort && !input.reroute ? [{ kind: "effort" as const, text: input.effort }] : []),
    ...(usage ? [{ kind: "usage" as const, text: usage }] : []),
  ]
  const fits = (parts: typeof segments) => stringWidth(parts.map((part) => part.text).join(" · ")) <= width
  if (fits(segments)) return segments

  const withoutEffort = segments.filter((segment) => segment.kind !== "effort")
  if (fits(withoutEffort)) return withoutEffort

  const modelOnly = withoutEffort.filter((segment) => segment.kind === "model")
  if (modelOnly.length === 0) return []
  if (fits(modelOnly)) return modelOnly

  const room = width - stringWidth("● ")
  const truncated = input.reroute
    ? rerouteLabel(input.reroute.from, input.reroute.to, room)
    : Locale.truncateWidth(label ?? "", room)
  return [{ kind: "model", text: Locale.truncateWidth(`● ${truncated}`, width) }]
}

export function SessionHeader(props: {
  model?: string
  reroute?: { from: string; to: string }
  effort?: string
  used?: number
  limit?: number
  width?: number
}) {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const segments = createMemo(() => headerSegments(props, props.width ?? dimensions().width))

  return (
    <Show when={segments().length > 0}>
      <box height={1} flexShrink={0} backgroundColor={theme.background.raised.base}>
        <text wrapMode="none" flexShrink={0}>
          <For each={segments()}>
            {(segment, index) => (
              <>
                <Show when={index() > 0}>
                  <span style={{ fg: theme.text.muted }}> · </span>
                </Show>
                <Show
                  when={segment.kind === "model"}
                  fallback={<span style={{ fg: theme.text.muted }}>{segment.text}</span>}
                >
                  <span style={{ fg: theme.text.action.primary.selected }}>●</span>
                  <span style={{ fg: theme.text.base }}>{segment.text.slice(1)}</span>
                </Show>
              </>
            )}
          </For>
        </text>
      </box>
    </Show>
  )
}
