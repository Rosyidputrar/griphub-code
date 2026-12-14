import { createMemo, createSignal } from "solid-js"
import { useConfig, useNewDesigns } from "../config"
import { useRichMedia } from "../config/flag"
import { useThemes } from "../context/theme"
import { useDialog, type DialogContext } from "../ui/dialog"
import { DialogSelect, DialogSelectChoice } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { DialogThemeList } from "./dialog-theme-list"

type Setting = {
  title: string
  category: string
  path: string[]
  /** Shown below the list while the setting is selected, under the "new-designs" experiment. */
  description: string
  default: unknown
  /** The default under the `rich_media` flag, when it differs. */
  richMediaDefault?: unknown
  values?: readonly unknown[]
  labels?: readonly string[]
  step?: number
  min?: number
  max?: number
  format?: (value: unknown) => string
  keywords?: readonly string[]
  /** Under the "new-designs" experiment, enter opens this picker instead of cycling. ←/→ still cycle. */
  open?: (dialog: DialogContext) => void
}

export const settings: Setting[] = [
  {
    title: "Tema",
    category: "Tampilan",
    path: ["theme", "name"],
    description: "Skema warna yang dipakai di seluruh antarmuka",
    default: "opencode",
    keywords: ["color scheme", "colors"],
    open: (dialog) =>
      dialog.replace(() => (
        <DialogThemeList onClose={() => dialog.replace(() => <DialogConfig current="theme.name" />)} />
      )),
  },
  {
    title: "Mode warna",
    category: "Tampilan",
    path: ["theme", "mode"],
    description: "Varian gelap atau terang, atau ikuti sistem",
    default: "system",
    values: ["system", "dark", "light"],
    keywords: ["dark mode", "light mode", "system theme"],
  },
  {
    title: "Animasi",
    category: "Tampilan",
    path: ["animations"],
    description: "Apakah spinner dan transisi beranimasi",
    default: false,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["motion", "effects"],
  },
  {
    title: "Panel samping",
    category: "Session",
    path: ["session", "sidebar"],
    description: "Apakah sidebar tampil saat ada ruang",
    default: "auto",
    values: ["hide", "auto"],
    keywords: ["side panel"],
  },
  {
    title: "Bilah scroll",
    category: "Session",
    path: ["session", "scrollbar"],
    description: "Apakah scrollbar tampil di samping chat",
    default: false,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["scroll bar"],
  },
  {
    title: "Scroll saat kirim",
    category: "Session",
    path: ["session", "submit_scroll"],
    description: "Apakah mengirim prompt langsung ke pesan terbaru",
    default: "bottom",
    values: ["bottom", "keep"],
    labels: ["ke pesan terbaru", "tetap di posisi"],
    keywords: ["submit", "scroll position", "jump to latest", "follow"],
  },
  {
    title: "Proses berpikir",
    category: "Session",
    path: ["session", "thinking"],
    description: "Apakah proses berpikir model ditampilkan di chat",
    default: "hide",
    values: ["hide", "show"],
    keywords: ["reasoning", "chain of thought"],
  },
  {
    title: "Markdown",
    category: "Session",
    path: ["session", "markdown"],
    description: "Apakah markdown chat dirender atau ditampilkan sebagai sumber",
    default: "rendered",
    values: ["source", "rendered"],
    keywords: ["syntax", "concealment", "rendering"],
  },
  {
    title: "Pengelompokan tool",
    category: "Session",
    path: ["session", "grouping"],
    description: "Apakah baca dan pencarian berurutan dikelompokkan",
    default: "auto",
    values: ["none", "auto"],
    keywords: ["transcript", "messages", "reads", "searches"],
  },
  {
    title: "Tingkat detail",
    category: "Session",
    path: ["session", "verbosity"],
    description: "Seberapa banyak aktivitas tool yang ditampilkan di chat",
    default: "low",
    values: ["low", "medium", "high"],
    keywords: ["detail", "activity", "summary", "transcript"],
  },
  {
    title: "Gambar transkrip",
    category: "Session",
    path: ["session", "image_preview"],
    description: "Apakah gambar ditampilkan di chat",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["attachments", "images", "tool output"],
  },
  {
    title: "TPS",
    category: "Session",
    path: ["session", "tps"],
    description: "Apakah token per detik ditampilkan untuk respons",
    default: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["tokens per second", "throughput"],
  },
  {
    title: "Lokasi session baru",
    category: "Session",
    path: ["session", "new_location"],
    description: "Direktori tempat session baru dimulai",
    default: "launch",
    values: ["launch", "inherit"],
    labels: ["direktori peluncuran", "session aktif"],
    keywords: ["directory", "cwd", "inherit"],
  },
  {
    title: "Izin",
    category: "Session",
    path: ["session", "permissions"],
    description: "Apakah permintaan izin bertanya atau langsung diterima",
    default: "prompt",
    values: ["prompt", "autoaccept"],
    labels: ["tanya", "terima otomatis"],
    keywords: ["approve", "accept", "permission requests"],
  },
  {
    title: "Mode",
    category: "Tab",
    path: ["tabs", "mode"],
    description: "Apakah session dibuka dalam tab",
    default: "auto",
    values: ["off", "on", "auto"],
  },
  {
    title: "Cakupan",
    category: "Tab",
    path: ["tabs", "scope"],
    description: "Apakah tab per direktori atau dibagi di semua tempat",
    default: "cwd",
    values: ["cwd", "global"],
    labels: ["direktori saat ini", "global"],
  },
  {
    title: "Tata letak",
    category: "Tab",
    path: ["tabs", "layout"],
    description: "Apakah tab berjalan di atas atau di samping",
    default: "horizontal",
    values: ["horizontal", "vertical"],
    keywords: ["sidebar", "orientation", "left"],
  },
  {
    title: "Indikator",
    category: "Tab",
    path: ["tabs", "indicators"],
    description: "Apakah tab menampilkan ikon status atau selalu angka",
    default: "status",
    values: ["status", "numbers"],
    labels: ["ikon status", "selalu angka"],
    keywords: ["tab numbers", "number mode", "status icons"],
  },
  {
    title: "Tata letak",
    category: "Diff",
    path: ["diffs", "view"],
    description: "Apakah diff berdampingan atau satu kolom",
    default: "auto",
    values: ["auto", "split", "unified"],
    keywords: ["diff layout", "split diff", "unified diff"],
  },
  {
    title: "Pembungkusan",
    category: "Diff",
    path: ["diffs", "wrap"],
    description: "Apakah baris panjang di diff dibungkus",
    default: "word",
    values: ["none", "word"],
    keywords: ["diff wrap", "word wrap", "line wrap"],
  },
  {
    title: "Pohon file",
    category: "Diff",
    path: ["diffs", "tree"],
    description: "Apakah pohon file ditampilkan di samping diff",
    default: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["diff files"],
  },
  {
    title: "Patch tunggal",
    category: "Diff",
    path: ["diffs", "single"],
    description: "Apakah diff menampilkan satu file sekaligus",
    default: false,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["one file", "selected file"],
  },
  {
    title: "Kecepatan scroll",
    category: "Input",
    path: ["scroll", "speed"],
    description: "Seberapa jauh tiap langkah scroll bergerak",
    default: 3,
    step: 0.25,
    min: 0.25,
    max: 10,
    format: (value) => Number(value).toFixed(2),
    keywords: ["scrolling"],
  },
  {
    title: "Akselerasi",
    category: "Input",
    path: ["scroll", "acceleration"],
    description: "Apakah scroll makin cepat saat diputar lebih cepat",
    default: false,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["scroll acceleration"],
  },
  {
    title: "Mouse",
    category: "Input",
    path: ["mouse"],
    description: "Apakah antarmuka merespons mouse",
    default: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["mouse capture"],
  },
  {
    title: "Konteks editor",
    category: "Input",
    path: ["prompt", "editor"],
    description: "Apakah pilihan di editor ditambahkan ke prompt",
    default: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["file context", "prompt context", "editor selection"],
  },
  {
    title: "Tempelan besar",
    category: "Input",
    path: ["prompt", "paste"],
    description: "Apakah tempelan besar diringkas atau ditampilkan penuh",
    default: "compact",
    values: ["compact", "full"],
    keywords: ["paste summary", "clipboard", "pasted content"],
  },
  {
    title: "Pratinjau gambar",
    category: "Input",
    path: ["prompt", "image_preview"],
    description: "Apakah gambar terlampir dipratinjau di prompt",
    default: false,
    richMediaDefault: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["attachments", "clipboard", "images", "prompt"],
  },
  {
    title: "Petunjuk pintasan",
    category: "Input",
    path: ["prompt", "hints"],
    description: "Apakah pintasan agent dan command ditampilkan di bawah prompt",
    default: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["footer hints", "keybind hints", "tab agents", "ctrl+p commands", "prompt"],
  },
  {
    title: "Timeout leader",
    category: "Input",
    path: ["leader", "timeout"],
    description: "Berapa lama tombol leader menunggu tombol berikutnya",
    default: 2000,
    step: 250,
    min: 250,
    max: 10000,
    format: (value) => `${value} ms`,
    keywords: ["leader key", "shortcut timeout"],
  },
  {
    title: "Notifikasi",
    category: "Notifikasi",
    path: ["attention", "notifications"],
    description: "Apakah ada notifikasi saat session butuh perhatian",
    default: false,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["system notifications", "desktop notifications", "alerts"],
  },
  {
    title: "Suara",
    category: "Notifikasi",
    path: ["attention", "sound"],
    description: "Apakah suara diputar saat session butuh perhatian",
    default: false,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["audio", "sound effects", "alerts"],
  },
  {
    title: "Volume",
    category: "Notifikasi",
    path: ["attention", "volume"],
    description: "Volume suara notifikasi",
    default: 0.4,
    step: 0.1,
    min: 0,
    max: 1,
    format: (value) => `${Math.round(Number(value) * 100)}%`,
    keywords: ["sound volume", "audio volume"],
  },
  {
    title: "Sorotan rilis",
    category: "Notifikasi",
    path: ["highlights"],
    description: "Apakah sorotan rilis ditampilkan setelah pembaruan",
    default: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["what's new", "changelog", "release notes"],
  },
  {
    title: "Judul jendela",
    category: "Terminal",
    path: ["terminal", "title"],
    description: "Apakah judul jendela menampilkan session saat ini",
    default: true,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["terminal title", "tab title"],
  },
  {
    title: "Perilaku salin",
    category: "Terminal",
    path: ["terminal", "copy"],
    description: "Apakah memilih teks menyalinnya",
    default: process.platform === "win32" ? "manual" : "select",
    values: ["manual", "select"],
    keywords: ["selection", "clipboard"],
  },
  {
    title: "Alat developer",
    category: "Debug",
    path: ["debug", "devtools"],
    description: "Apakah bilah developer tools ditampilkan",
    default: false,
    values: [false, true],
    labels: ["mati", "nyala"],
    keywords: ["debug bar", "developer tools"],
  },
]

export function settingID(setting: Setting) {
  return setting.path.join(".")
}

export function DialogConfig(props: { current?: string }) {
  const config = useConfig()
  const newDesigns = useNewDesigns()
  const richMedia = useRichMedia()
  const dialog = useDialog()
  const toast = useToast()
  const themes = useThemes()
  const current = Math.max(
    0,
    settings.findIndex((setting) => settingID(setting) === props.current),
  )
  const [selected, setSelected] = createSignal(current)
  const [saving, setSaving] = createSignal(false)

  const value = (setting: Setting) => {
    const current = setting.path.reduce<unknown>((result, key) => {
      if (!result || typeof result !== "object") return undefined
      return (result as Record<string, unknown>)[key]
    }, config.data)
    // The theme context resolves aliases and missing themes, so it names what is actually shown.
    if (setting.path.join(".") === "theme.name") return themes.selected
    return current ?? (richMedia() && "richMediaDefault" in setting ? setting.richMediaDefault : setting.default)
  }
  const values = (setting: Setting) =>
    setting.path.join(".") === "theme.name"
      ? Object.keys(themes.all()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      : setting.values
  const display = (setting: Setting) => {
    const current = value(setting)
    if (setting.format) return setting.format(current)
    const index = setting.values?.indexOf(current)
    return index === undefined || index < 0 ? String(current) : (setting.labels?.[index] ?? String(current))
  }
  const options = createMemo(() =>
    settings.map((setting, index) => ({
      title: setting.title,
      category: setting.category,
      searchText: setting.keywords?.join(" "),
      footer: newDesigns() ? (
        <DialogSelectChoice value={display(setting)} active={selected() === index} open={setting.open !== undefined} />
      ) : (
        display(setting)
      ),
      footerOverhang: newDesigns() ? 2 : undefined,
      detail: newDesigns() ? setting.description : undefined,
      value: index,
    })),
  )

  async function change(direction: number, index = selected()) {
    if (saving()) return
    const setting = settings[index]
    const current = value(setting)
    const choices = values(setting)
    const next = choices
      ? choices[(choices.indexOf(current) + direction + choices.length) % choices.length]
      : Math.min(setting.max!, Math.max(setting.min!, Number(current) + direction * setting.step!))
    if (next === current) return
    setSaving(true)
    await config
      .update((draft) => {
        const parent = setting.path.slice(0, -1).reduce<Record<string, unknown>>((result, key) => {
          if (!result[key] || typeof result[key] !== "object") result[key] = {}
          return result[key] as Record<string, unknown>
        }, draft)
        parent[setting.path.at(-1)!] = next
      })
      .catch(toast.error)
      .finally(() => setSaving(false))
  }

  return (
    <DialogSelect
      title="Pengaturan"
      searchInTitle
      titlePlaceholder="Cari pengaturan"
      options={options()}
      // Under new designs the opening setting is focused without the current-item marker; changing a value keeps the
      // selection where it is.
      current={newDesigns() ? undefined : current}
      focusTarget={newDesigns() ? current : undefined}
      preserveSelection={newDesigns()}
      filterThreshold={0.7}
      onMove={(option) => setSelected(option.value)}
      onSelect={(option) => {
        const open = settings[option.value].open
        if (newDesigns() && open) return open(dialog)
        void change(1, option.value)
      }}
      footerHints={newDesigns() ? [] : [{ title: "ubah", label: "←/→" }]}
      bindings={[
        {
          bind: "left",
          title: "Nilai sebelumnya",
          group: "Pengaturan",
          run: () => void change(-1),
        },
        {
          bind: "right",
          title: "Nilai berikutnya",
          group: "Pengaturan",
          run: () => void change(1),
        },
      ]}
    />
  )
}
