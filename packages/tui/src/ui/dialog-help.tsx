import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "./dialog"
import { Link } from "./link"

export function DialogHelp() {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const shortcuts = Keymap.useShortcuts()

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "Tutup bantuan", group: "Dialog", run: () => dialog.clear() },
      { bind: "escape", title: "Tutup bantuan", group: "Dialog", run: () => dialog.clear() },
    ],
  }))

  return (
    <DialogLayout
      header={<DialogHeader title="Bantuan" closeLabel="esc/enter" />}
      footer={{ actions: { primary: [{ title: "tutup", key: "enter", onTrigger: () => dialog.clear() }] } }}
      legacyFooter={
        <box flexDirection="row" justifyContent="flex-end">
          <box
            paddingLeft={3}
            paddingRight={3}
            backgroundColor={theme.background.action.primary.focused}
            onMouseUp={() => dialog.clear()}
          >
            <text fg={theme.text.action.primary.focused}>tutup</text>
          </box>
        </box>
      }
    >
      <box flexDirection="column" gap={1}>
        <text fg={theme.text.muted} wrapMode="word">
          Mulai: <span style={{ fg: theme.text.base }}>/new</span> sesi baru ·{" "}
          <span style={{ fg: theme.text.base }}>/sessions</span> ganti sesi ·{" "}
          <span style={{ fg: theme.text.base }}>/models</span> ganti model
        </text>
        <text fg={theme.text.muted} wrapMode="word">
          Biaya & kredit: <span style={{ fg: theme.text.base }}>/usage</span> menampilkan sisa saldo, harga per model,
          dan floor tiap request
        </text>
        <box>
          <text fg={theme.text.muted} wrapMode="word">
            Saldo & top-up: buka <span style={{ fg: theme.text.base }}>/usage</span>, lalu top up di portal
          </text>
          <Link href="https://griphubrouter.web.id/portal" fg={theme.text.base}>
            griphubrouter.web.id/portal
          </Link>
        </box>
        <text fg={theme.text.muted} wrapMode="word">
          Pintasan: tekan {shortcuts.get("command.palette.show") ?? "ctrl+p"} untuk melihat semua aksi dan perintah di
          konteks mana pun.
        </text>
      </box>
    </DialogLayout>
  )
}
