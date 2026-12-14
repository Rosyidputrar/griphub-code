import type { ModelInfo } from "@opencode/client"
import { For, Show } from "solid-js"
import { useTheme } from "../context/theme"
import { modelPreferenceKey } from "../model-preference"

export function prioritizeFavorites<T extends { value: { providerID: string; modelID: string } }>(
  options: T[],
  favorites: Set<string>,
) {
  return options.toSorted(
    (a, b) => Number(favorites.has(modelPreferenceKey(b.value))) - Number(favorites.has(modelPreferenceKey(a.value))),
  )
}

// The server owns model order (`Model.available()`: preferred free models first when signed out, newest first
// otherwise). This only applies the picker's grouping and keeps the server's order for everything else.
export function sortModelOptions<
  T extends {
    providerID?: string
    providerName?: string
    free?: boolean
  },
>(options: T[], grouped = true) {
  return options.toSorted((a, b) => {
    const provider = grouped
      ? Number(b.providerID === "opencode-go") - Number(a.providerID === "opencode-go") ||
        Number(b.providerID === "opencode") - Number(a.providerID === "opencode")
      : 0
    if (provider !== 0) return provider

    const name = grouped ? (a.providerName ?? "").localeCompare(b.providerName ?? "") : 0
    if (name !== 0) return name

    return Number(b.free === true) - Number(a.free === true)
  })
}

export function isFreeModel(model: { cost: ReadonlyArray<{ input: number }> }) {
  return model.cost.length > 0 && model.cost.every((cost) => cost.input === 0)
}

const CREDIT_RUPIAH = 300
const DEFAULT_USD_IDR = 16_500
const rupiah = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 })

/** A griphub model's credits per million tokens, with the per-request floor when the portal reports one. */
export type ModelPrice = {
  readonly creditsPerMillion: number | null
  readonly floorCredits: number | null
}

/** The exchange rate the provider plugin used to turn credits into USD: `GRIPHUB_USD_IDR`, or Rp16.500 per USD. */
function usdIDR() {
  const value = Number(process.env.GRIPHUB_USD_IDR)
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_USD_IDR
}

/** A rupiah amount per million tokens, such as `Rp1.200/M`. */
export function formatRupiahPerMillion(amount: number) {
  return `Rp${rupiah.format(Math.round(amount))}/M`
}

/** The per-request minimum, such as `min Rp3` for a 0.01-credit floor. */
export function formatFloor(floorCredits: number) {
  return `min Rp${rupiah.format(Math.round(floorCredits * CREDIT_RUPIAH))}`
}

/**
 * The selected model's price per million tokens, from its griphub credit rate when there is one and otherwise from
 * the USD cost the plugin filled in. The credit rate is exact; converting the rounded USD cost only estimates it.
 */
export function formatModelPrice(model: { cost: ReadonlyArray<{ input: number }> }, price?: ModelPrice): string {
  const cost = model.cost[0]
  if (!cost && price?.creditsPerMillion == null) return ""
  const amount =
    price?.creditsPerMillion != null ? price.creditsPerMillion * CREDIT_RUPIAH : (cost?.input ?? 0) * usdIDR()
  const text = amount === 0 ? "Free" : formatRupiahPerMillion(amount)
  if (price?.floorCredits != null && price.floorCredits > 0) return `${text} · ${formatFloor(price.floorCredits)}`
  return text
}

/** The favorite marker. A styled span keeps its color on the highlighted row, where plain trailing text turns secondary. */
export function FavoriteMarker() {
  const theme = useTheme().surface("dialog")
  return <span style={{ fg: theme.text.formfield.selected }}>*</span>
}

/**
 * Price, input modalities, context window and reasoning support for the selected model, after what its usage limits
 * leave when `usage` says so.
 */
export function ModelDetail(props: {
  model: ModelInfo
  price?: boolean | ModelPrice
  usage?: { readonly text: string; readonly danger?: boolean }
}) {
  const theme = useTheme().surface("dialog")
  const price = () => {
    if (props.price === false) return ""
    const quote = typeof props.price === "object" ? props.price : undefined
    if (!quote && isFreeModel(props.model)) return "Free"
    return formatModelPrice(props.model, quote)
  }
  const facts = () => {
    const context = props.model.limit?.context
    return [
      props.model.capabilities.input.map(modality).join(", "),
      ...(context === undefined ? [] : [tokens(context)]),
      ...(props.model.variants.length > 0 ? ["Reasoning"] : []),
    ].filter(Boolean)
  }
  const list = (items: string[]) => (
    <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
      <For each={items}>
        {(fact, index) => (
          <>
            {index() > 0 && <span style={{ fg: theme.hue.neutral[400] }}> · </span>}
            {fact}
          </>
        )}
      </For>
    </text>
  )
  return (
    <Show
      when={props.usage}
      fallback={
        <box flexDirection="row" justifyContent={props.price === false ? "flex-start" : "space-between"} gap={2}>
          <Show when={props.price !== false}>
            <text fg={theme.text.muted} wrapMode="none">
              {price()}
            </text>
          </Show>
          {list(facts())}
        </box>
      }
    >
      {(usage) => (
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={usage().danger ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none">
            {usage().text}
          </text>
          {list([price(), ...facts()].filter(Boolean))}
        </box>
      )}
    </Show>
  )
}

function modality(value: string) {
  if (value === "pdf") return "PDF"
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function tokens(value: number) {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(value)
}
