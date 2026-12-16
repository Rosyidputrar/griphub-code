import * as fuzzysort from "fuzzysort"
import { createMemo, createSignal } from "solid-js"
import { useData } from "../context/data"
import { useLocal } from "../context/local"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { modelPreferenceKey } from "../model-preference"
import { DIALOG_LIST_INSET } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useGriphubConnected } from "./use-connected"
import { FavoriteMarker, ModelDetail, isFreeModel, prioritizeFavorites } from "./model-options"

/**
 * OpenCode's free models are not part of GripHub, so GripHub's pickers hide them once GripHub is connected. The
 * `opencode` provider itself stays installed for compatibility; `GRIPHUB_SHOW_FREE_MODELS=1` opts the free models
 * back into the pickers. Without a GripHub connection there is nothing to replace them with, so they stay listed.
 * The third argument is optional for callers outside the dialog, which keep the original environment-only behavior.
 */
export function isHiddenFreeOpenCodeModel(providerID: string, free: boolean, griphubConnected?: boolean) {
  if (!free || providerID !== "opencode") return false
  const optIn = (process.env.GRIPHUB_SHOW_FREE_MODELS ?? "").toLowerCase()
  if (optIn === "1" || optIn === "true") return false
  return griphubConnected ?? true
}

/** Model picker for users without a connected provider, under the "new-designs" experiment. */
export function DialogFreeModels(props: {
  onSelect: (providerID: string, modelID: string) => void
  onConnect: () => void
}) {
  const local = useLocal()
  const data = useData()
  const location = useLocation()
  const griphub = useGriphubConnected()
  const theme = useTheme().surface("dialog")
  const [query, setQuery] = createSignal("")
  // Favoriting does not reorder the list until the dialog is reopened.
  const favoritePriority = new Set(local.model.favorite().map(modelPreferenceKey))
  const recentRank = new Map(local.model.recent().map((item, index) => [modelPreferenceKey(item), index]))
  const isFavorite = (value: { providerID: string; modelID: string } | undefined) =>
    value !== undefined &&
    local.model.favorite().some((item) => item.providerID === value.providerID && item.modelID === value.modelID)

  const options = createMemo(() => {
    const all = (data.location.model.list(location.ref) ?? [])
      .filter((model) => {
        const free = isFreeModel(model)
        if (model.status === "deprecated" || !free) return false
        if (!isHiddenFreeOpenCodeModel(model.providerID, free, griphub())) return true
        // The model in use stays visible so a hidden list never makes the current choice disappear.
        const current = local.model.current()
        return current?.providerID === model.providerID && current.modelID === model.id
      })
      .map((model) => {
        const value = { providerID: model.providerID, modelID: model.id }
        const current = local.model.current()
        const hidden = isHiddenFreeOpenCodeModel(model.providerID, isFreeModel(model), griphub())
        return {
          value,
          title: model.name,
          description:
            hidden && current?.providerID === value.providerID && current.modelID === value.modelID
              ? "Aktif (disembunyikan dari daftar)"
              : undefined,
          footer: isFavorite(value) ? <FavoriteMarker /> : undefined,
          detail: () => <ModelDetail model={model} price={false} />,
          onSelect: () => props.onSelect(model.providerID, model.id),
        }
      })
    const needle = query().trim()
    if (needle)
      return prioritizeFavorites(
        fuzzysort.go(needle, all, { key: "title" }).map((item) => item.obj),
        favoritePriority,
      )
    // Favorites first, then most recently used, then the server's order.
    const rank = (option: (typeof all)[number]) => recentRank.get(modelPreferenceKey(option.value)) ?? Infinity
    return prioritizeFavorites(
      all.toSorted((a, b) => rank(a) - rank(b)),
      favoritePriority,
    )
  })

  return (
    <DialogSelect
      title="Model gratis"
      description="Hubungkan provider untuk akses ke lebih banyak model"
      options={options()}
      actions={[
        {
          command: "model.dialog.provider",
          title: "Hubungkan GripHub",
          selection: "none",
          onTrigger: props.onConnect,
        },
        {
          command: "model.dialog.favorite",
          title: (option) => (isFavorite(option?.value) ? "hapus favorit" : "favorit"),
          onTrigger: (option) => local.model.toggleFavorite(option.value),
        },
      ]}
      emptyView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted} wrapMode="word">
            Belum ada model gratis. Hubungkan GripHub dengan /connect untuk membuka katalog GripHub.
          </text>
        </box>
      }
      onFilter={setQuery}
      flat={true}
      skipFilter={true}
      current={local.model.current()}
    />
  )
}
