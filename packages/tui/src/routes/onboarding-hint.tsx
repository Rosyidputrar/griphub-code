import { Show } from "solid-js"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { measureFor } from "../design/tokens"

export function OnboardingHint(props: { connected: boolean; loaded: boolean; compact?: boolean }) {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()

  return (
    <Show when={!props.connected && props.loaded}>
      <box width="100%" flexDirection="row" justifyContent="center" flexShrink={0}>
        <box width="100%" maxWidth={measureFor(dimensions().width)} flexDirection="column" flexShrink={0}>
          <text fg={theme.text.feedback.info.base}>Hubungkan GripHub</text>
          <Show
            when={props.compact}
            fallback={
              <>
                <text fg={theme.text.muted}>
                  1. Jalankan <span style={{ fg: theme.text.action.primary.selected }}>/connect</span>
                </text>
                <text fg={theme.text.muted}>2. Tempel API key GripHub</text>
                <text fg={theme.text.muted}>3. Pilih model, lalu mulai</text>
                <text fg={theme.text.muted}>Saldo tampil otomatis setelah terhubung.</text>
              </>
            }
          >
            <text fg={theme.text.muted}>
              Jalankan <span style={{ fg: theme.text.action.primary.selected }}>/connect</span> lalu tempel API key
            </text>
          </Show>
        </box>
      </box>
    </Show>
  )
}
