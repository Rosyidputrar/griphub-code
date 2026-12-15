import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { measureFor } from "../design/tokens"

export function OnboardingHint(props: { compact?: boolean }) {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()

  return (
    <box width="100%" flexDirection="row" justifyContent="center" flexShrink={0}>
      <box width="100%" maxWidth={measureFor(dimensions().width)} flexDirection="column" flexShrink={0}>
        <text fg={theme.text.base}>Hubungkan GripHub</text>
        {props.compact ? (
          <text fg={theme.text.muted}>
            Jalankan <span style={{ fg: theme.text.action.primary.selected }}>/connect</span> lalu tempel API key
          </text>
        ) : (
          <>
            <text fg={theme.text.muted}>
              1. Jalankan <span style={{ fg: theme.text.action.primary.selected }}>/connect</span>
            </text>
            <text fg={theme.text.muted}>2. Tempel API key GripHub</text>
            <text fg={theme.text.muted}>3. Pilih model, lalu mulai</text>
            <text fg={theme.text.muted}>Saldo tampil otomatis setelah terhubung.</text>
          </>
        )}
      </box>
    </box>
  )
}

/** Shown after the GripHub connection exists but its catalog has not produced a model yet. */
export function CatalogPreparing() {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()

  return (
    <box width="100%" flexDirection="row" justifyContent="center" flexShrink={0}>
      <box width="100%" maxWidth={measureFor(dimensions().width)} flexShrink={0}>
        <text fg={theme.text.muted}>menyiapkan katalog…</text>
      </box>
    </box>
  )
}
