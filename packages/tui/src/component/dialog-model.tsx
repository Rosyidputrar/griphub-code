import type { ModelInfo } from "@opencode/client"
import { useRenderer } from "@opentui/solid"
import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useLocal } from "../context/local"
import { DialogSelect } from "../ui/dialog-select"
import { DIALOG_LIST_INSET, useDialog } from "../ui/dialog"
import { DialogIntegration } from "./dialog-integration"
import { DialogVariant } from "./dialog-variant"
import * as fuzzysort from "fuzzysort"
import { useConnected, useGriphubConnected } from "./use-connected"
import { useData } from "../context/data"
import { modelPreferenceKey } from "../model-preference"
import { useLocation } from "../context/location"
import { useNewDesigns } from "../config"
import { useTheme } from "../context/theme"
import { read, type Snapshot } from "../griphub-usage"
import { DialogFreeModels, isHiddenFreeOpenCodeModel } from "./dialog-model-free"
import {
  FavoriteMarker,
  ModelDetail,
  isFreeModel,
  modelBadges,
  modelSearchWords,
  prioritizeFavorites,
  sortModelOptions,
} from "./model-options"
import { Spinner } from "./spinner"

const signInDefaults = new Map([["google-ai-plan", { modelID: "gemini-4-hydrogen", variant: "high" }]])

/** After a sign-in: selects the provider's recommended model, or lists the models the integration just connected. */
export function openAfterSignIn(
  local: ReturnType<typeof useLocal>,
  dialog: ReturnType<typeof useDialog>,
  integrationID?: string,
) {
  const preset = integrationID ? signInDefaults.get(integrationID) : undefined
  const model = integrationID && preset ? { providerID: integrationID, modelID: preset.modelID } : undefined
  if (!preset || !model || !local.model.available(model)) {
    dialog.replace(() => <DialogModel integrationID={integrationID} />)
    return
  }
  local.model.set(model, { recent: true })
  if (local.model.variant.list().includes(preset.variant)) local.model.variant.set(preset.variant)
  dialog.clear()
}

export function DialogModel(props: { integrationID?: string }) {
  const local = useLocal()
  const dialog = useDialog()
  const newDesigns = useNewDesigns()
  const connected = useConnected()

  function select(providerID: string, modelID: string) {
    local.model.set({ providerID, modelID }, { recent: true })
    const list = local.model.variant.list()
    const cur = local.model.variant.current()
    if (cur && list.includes(cur)) {
      dialog.clear()
      return
    }
    if (list.length > 0) {
      dialog.replace(() => <DialogVariant />)
      return
    }
    dialog.clear()
  }

  function connect() {
    dialog.replace(() => (
      <DialogIntegration onConnected={(integrationID) => openAfterSignIn(local, dialog, integrationID)} />
    ))
  }

  return (
    <Show
      when={newDesigns() && !connected() && !props.integrationID}
      fallback={<DialogConnectedModels integrationID={props.integrationID} onSelect={select} onConnect={connect} />}
    >
      <DialogFreeModels onSelect={select} onConnect={connect} />
    </Show>
  )
}

function DialogConnectedModels(props: {
  // Lists only the models of this integration's providers, such as OpenCode's workspace and OpenCode Go.
  integrationID?: string
  onSelect: (providerID: string, modelID: string) => void
  onConnect: () => void
}) {
  const local = useLocal()
  const newDesigns = useNewDesigns()
  const data = useData()
  const location = useLocation()
  const theme = useTheme().surface("dialog")
  const [query, setQuery] = createSignal("")
  // The usage snapshot is written by the provider plugin's own poll. Read it once here; the dialog is short-lived.
  const [usage, setUsage] = createSignal<Snapshot>()
  onMount(() => {
    void read().then(setUsage)
  })
  // Only griphub prices are quoted in rupiah. Its snapshot holds the credit rate the USD cost only approximates.
  const detailFor = (model: ModelInfo) => {
    if (model.providerID !== "griphub") return undefined
    return () => {
      const snapshot = usage()
      const entry = snapshot?.models.find((item) => item.id === model.id)
      return (
        <ModelDetail
          model={model}
          price={entry ? { creditsPerMillion: entry.creditsPerMillion, floorCredits: entry.floorCredits } : undefined}
          badges={modelBadges({
            model,
            healthy: entry?.healthy,
            discountRate: snapshot?.discountRate,
            creditsPerMillion: entry?.creditsPerMillion,
          })}
        />
      )
    }
  }
  // The badges are also searchable, so "vision", "gambar", "murah" or "down" find the same facts they show.
  const searchText = (model: ModelInfo) => {
    if (model.providerID !== "griphub") return undefined
    const snapshot = usage()
    const entry = snapshot?.models.find((item) => item.id === model.id)
    const words = modelSearchWords({
      model,
      healthy: entry?.healthy,
      discountRate: snapshot?.discountRate,
      creditsPerMillion: entry?.creditsPerMillion,
    })
    return words || undefined
  }
  // Under new designs, favoriting does not reorder the list until the dialog is reopened.
  const favoritesAtOpen = [...local.model.favorite()]
  const favoritePriority = new Set(favoritesAtOpen.map(modelPreferenceKey))
  const isFavorite = (value: { providerID: string; modelID: string } | undefined) =>
    value !== undefined &&
    local.model.favorite().some((item) => item.providerID === value.providerID && item.modelID === value.modelID)
  // Under new designs the detail row shows the price, so the trailing slot only marks favorites.
  const trailing = (model: ModelInfo, favorite: boolean) => {
    if (newDesigns()) return favorite ? <FavoriteMarker /> : undefined
    return isFreeModel(model) ? "Gratis" : undefined
  }
  // OpenCode's own free models get their own group at the end of the list instead of joining "OpenCode".
  const freeGroup = (model: ModelInfo) =>
    newDesigns() && !props.integrationID && model.providerID === "opencode" && isFreeModel(model)

  const connected = useConnected()
  const griphub = useGriphubConnected()
  const providers = createMemo(
    () => new Map((data.location.provider.list(location.ref) ?? []).map((item) => [item.id, item])),
  )
  // A hidden free model stays listed while it is the one in use, so the picker never loses the current choice.
  const hiddenCurrent = createMemo(() => {
    const current = local.model.current()
    if (!current) return
    const model = (data.location.model.list(location.ref) ?? []).find(
      (item) => item.providerID === current.providerID && item.id === current.modelID,
    )
    if (!model || model.status === "deprecated") return
    return isHiddenFreeOpenCodeModel(model.providerID, isFreeModel(model), griphub()) ? model : undefined
  })
  const models = createMemo(() => {
    const list = (data.location.model.list(location.ref) ?? []).filter(
      (model) => !isHiddenFreeOpenCodeModel(model.providerID, isFreeModel(model), griphub()),
    )
    const current = hiddenCurrent()
    if (!current || list.some((model) => model.providerID === current.providerID && model.id === current.id))
      return list
    return [...list, current]
  })

  const showExtra = createMemo(() => connected() && !props.integrationID)

  // Right after a sign-in, some providers are still discovering their models, such as a LiteLLM proxy's deployments,
  // so an empty list says it is loading for a while before saying it is empty.
  const renderer = useRenderer()
  const [discovering, setDiscovering] = createSignal(props.integrationID !== undefined)
  if (props.integrationID) {
    const timer = renderer.clock.setTimeout(() => setDiscovering(false), 10_000)
    onCleanup(() => renderer.clock.clearTimeout(timer))
  }

  // GripHub's catalog arrives after its key, so the picker follows the provider/model events instead of a timer.
  // When the events settle without any model, the dialog keeps waiting with a retry and the reason it can see.
  const [catalogEvents, setCatalogEvents] = createSignal(0)
  onMount(() => {
    const offs = [
      data.on("model.updated", () => setCatalogEvents((value) => value + 1)),
      data.on("provider.updated", () => setCatalogEvents((value) => value + 1)),
    ]
    onCleanup(() => offs.forEach((off) => off()))
  })

  // Built apart from the query so that typing reuses the same options and the list keeps its rows instead of
  // rebuilding one per model on every key.
  const modelOptions = createMemo(() =>
    sortModelOptions(
      models()
        .filter((model) => model.status !== "deprecated")
        .filter(
          (model) =>
            !props.integrationID ||
            model.providerID === props.integrationID ||
            providers().get(model.providerID)?.integrationID === props.integrationID,
        )
        .map((model) => {
          const provider = providers().get(model.providerID)
          const value = { providerID: model.providerID, modelID: model.id }
          const favorite = isFavorite(value)
          const current = hiddenCurrent()
          const hidden = current?.providerID === model.providerID && current.id === model.id
          return {
            value,
            providerID: model.providerID,
            providerName: provider?.name ?? model.providerID,
            title: model.name,
            releaseDate: model.time.released,
            description: hidden
              ? "Aktif (disembunyikan dari daftar)"
              : newDesigns()
                ? undefined
                : favorite
                  ? "(Favorit)"
                  : undefined,
            category: connected() ? (freeGroup(model) ? "Gratis" : (provider?.name ?? model.providerID)) : undefined,
            footer: trailing(model, favorite),
            // Search results name the provider inline. The trailing slot keeps the favorite marker instead of
            // falling back to the provider name.
            searchText: searchText(model),
            searchDescription: newDesigns() ? (provider?.name ?? model.providerID) : undefined,
            searchFooter: newDesigns() ? (trailing(model, favorite) ?? "") : undefined,
            detail: detailFor(model),
            free: isFreeModel(model),
            onSelect() {
              props.onSelect(model.providerID, model.id)
            },
          }
        }),
      connected(),
    ),
  )

  const options = createMemo(() => {
    const needle = query().trim()
    if (needle)
      return prioritizeFavorites(
        sortModelOptions(
          fuzzysort.go(needle, modelOptions(), { keys: ["title", "category", "searchText"] }).map((item) => item.obj),
          false,
        ),
        favoritePriority,
      )

    const showSections = showExtra()
    const favorites = connected() ? (newDesigns() ? favoritesAtOpen : local.model.favorite()) : []
    const recents = local.model.recent()

    function toOptions(items: typeof favorites, category: string) {
      if (!showSections) return []
      return items.flatMap((item) => {
        const model = models().find((model) => model.providerID === item.providerID && model.id === item.modelID)
        if (!model) return []
        const provider = providers().get(model.providerID)
        return [
          {
            key: item,
            value: { providerID: model.providerID, modelID: model.id },
            title: model.name,
            releaseDate: model.time.released,
            description: provider?.name ?? model.providerID,
            category,
            footer: trailing(model, isFavorite(item)),
            detail: detailFor(model),
            onSelect: () => {
              props.onSelect(model.providerID, model.id)
            },
          },
        ]
      })
    }

    const favoriteOptions = toOptions(favorites, "Favorit")
    const recentOptions = toOptions(
      recents.filter(
        (item) => !favorites.some((fav) => fav.providerID === item.providerID && fav.modelID === item.modelID),
      ),
      "Terbaru",
    )

    const listed = modelOptions().filter((option) => {
      if (!showSections) return true
      if (
        favorites.some((item) => item.providerID === option.value.providerID && item.modelID === option.value.modelID)
      )
        return false
      if (recents.some((item) => item.providerID === option.value.providerID && item.modelID === option.value.modelID))
        return false
      return true
    })

    if (!connected()) return prioritizeFavorites(listed, favoritePriority)

    return [
      ...favoriteOptions,
      ...recentOptions,
      ...listed.filter((option) => option.category !== "Gratis"),
      ...listed.filter((option) => option.category === "Gratis"),
    ]
  })

  const title = createMemo(
    () =>
      (props.integrationID &&
        data.location.integration.list(location.ref)?.find((item) => item.id === props.integrationID)?.name) ||
      "Pilih model",
  )

  const griphubPicker = createMemo(
    () => props.integrationID === "griphub" || (griphub() && props.integrationID === undefined),
  )
  const waiting = createMemo(() => griphubPicker() && modelOptions().length === 0)
  const waitingReason = createMemo(() => {
    // Touching the event counter makes the reason update when a provider/model event arrives.
    catalogEvents()
    const provider = (data.location.provider.list(location.ref) ?? []).some(
      (item) => item.id === "griphub" || item.integrationID === "griphub",
    )
    if (!provider) return "Provider GripHub belum siap. Coba lagi atau kembali ke /connect."
    if (catalogEvents() > 0) return "Katalog GripHub kosong setelah pembaruan. Coba lagi atau kembali ke /connect."
    return "Katalog GripHub belum tersedia. Coba lagi atau kembali ke /connect."
  })
  const retryCatalog = () => {
    data.location.provider.invalidate(location.ref)
    data.location.model.invalidate(location.ref)
    void Promise.all([
      data.location.provider.sync(location.ref),
      data.location.model.sync(location.ref),
    ]).catch(() => undefined)
  }
  const waitingOptions = [
    {
      title: "Coba lagi",
      value: "retry",
      description: "Muat ulang katalog GripHub",
      onSelect: retryCatalog,
    },
    {
      title: "Kembali ke /connect",
      value: "connect",
      description: "Periksa key GripHub",
      onSelect: props.onConnect,
    },
  ]

  return (
    <DialogSelect<string | { providerID: string; modelID: string }>
      searchInTitle={!waiting()}
      renderFilter={!waiting()}
      titlePlaceholder="Cari model"
      options={waiting() ? waitingOptions : options()}
      actions={
        waiting()
          ? []
          : [
              {
                command: "model.dialog.provider",
                title: newDesigns()
                  ? connected()
                    ? "hubungkan integrasi"
                    : "lihat semua integrasi"
                  : connected()
                    ? "Hubungkan integrasi"
                    : "Lihat semua integrasi",
                selection: "none",
                onTrigger: props.onConnect,
              },
              {
                command: "model.dialog.favorite",
                title: newDesigns()
                  ? (option) => {
                      const value = typeof option?.value === "object" ? option.value : undefined
                      return isFavorite(value) ? "hapus favorit" : "favorit"
                    }
                  : "Favorit",
                onTrigger: (option) => {
                  if (typeof option.value === "string") return
                  local.model.toggleFavorite(option.value)
                },
              },
            ]
      }
      onFilter={setQuery}
      footer={
        waiting() ? (
          <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
            <text fg={theme.text.muted} wrapMode="word">
              {waitingReason()}
            </text>
          </box>
        ) : undefined
      }
      emptyView={
        discovering() ? (
          <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
            <Spinner>Memuat model…</Spinner>
          </box>
        ) : undefined
      }
      flat={true}
      skipFilter={true}
      title={waiting() ? "Menunggu katalog GripHub…" : title()}
      current={waiting() ? undefined : local.model.current()}
    />
  )
}
