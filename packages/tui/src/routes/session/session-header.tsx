import { createMemo, For, Show } from "solid-js"
import type { JSX } from "@opentui/solid"
import { useTheme } from "../../context/theme"
import { Locale } from "../../util/locale"

export function formatTokens(value: number) {
  if (!Number.isFinite(value) || value < 0) return
  const rounded = Math.round(value)
  if (rounded < 1_000) return String(rounded)
  const thousands = Math.round(rounded / 1_000)
  if (thousands < 1_000) return `${thousands}k`
  return `${(rounded / 1_000_000).toFixed(1).replace(/\.0$/, "").replace(".", ",")}M`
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
 */
export function SessionHeader(props: {
  model?: string
  reroute?: { from: string; to: string }
  effort?: string
  used?: number
  limit?: number
}) {
  const theme = useTheme()
  const model = createMemo(() => (props.reroute ? rerouteLabel(props.reroute.from, props.reroute.to) : props.model))
  const usage = createMemo(() => {
    if (props.used === undefined) return
    const used = formatTokens(props.used)
    if (used === undefined) return
    const limit = props.limit === undefined ? undefined : formatTokens(props.limit)
    return limit === undefined ? used : `${used}/${limit}`
  })
  const parts = createMemo<JSX.Element[]>(() => {
    const list: JSX.Element[] = []
    if (!model() && usage() === undefined) return list
    if (model()) {
      list.push(
        <>
          <span style={{ fg: theme.text.action.primary.selected }}>●</span>
          <span style={{ fg: theme.text.base }}> {model()}</span>
        </>,
      )
    }
    if (props.effort && !props.reroute) list.push(<span style={{ fg: theme.text.muted }}>{props.effort}</span>)
    if (usage()) list.push(<span style={{ fg: theme.text.muted }}>{usage()}</span>)
    return list
  })

  return (
    <Show when={parts().length > 0}>
      <box height={1} flexShrink={0} backgroundColor={theme.background.raised.base}>
        <text wrapMode="none" flexShrink={0}>
          <For each={parts()}>
            {(part, index) => (
              <>
                <Show when={index() > 0}>
                  <span style={{ fg: theme.text.muted }}> · </span>
                </Show>
                {part}
              </>
            )}
          </For>
        </text>
      </box>
    </Show>
  )
}
