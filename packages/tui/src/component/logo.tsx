import { RGBA, TextAttributes } from "@opentui/core"
import { createMemo, For } from "solid-js"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { useTheme, useThemes } from "../context/theme"
import { bannerSegmentsFor } from "../logo"

// The banner is 33 columns wide; below this terminal width it would clip, so fall back to text.
const BANNER_MIN_WIDTH = 38

export function Logo() {
  const theme = useTheme()
  const themes = useThemes()
  const dimensions = useTerminalDimensions()
  // Follow the active theme mode so a light theme gets the light palette without remounting the banner.
  const segments = createMemo(() => bannerSegmentsFor(themes.mode()))

  if (dimensions().height < 12) return null

  if (dimensions().width < BANNER_MIN_WIDTH) {
    return (
      <box>
        <text fg={theme.text.muted} attributes={TextAttributes.BOLD} selectable={false}>
          griphub
        </text>
      </box>
    )
  }

  return (
    <box>
      <For each={segments()}>
        {(row) => (
          <box flexDirection="row">
            <For each={row}>
              {(segment) => (
                <text fg={segment.fg ? RGBA.fromHex(segment.fg) : undefined} selectable={false}>
                  {segment.text}
                </text>
              )}
            </For>
          </box>
        )}
      </For>
    </box>
  )
}
