import { RGBA } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useTheme, useThemes } from "../context/theme"
import {
  RASTER_GLYPHS,
  RASTER_MARK,
  RASTER_SWEEP_DURATION_MS,
  RASTER_SWEEP_INTERVAL_MS,
  RASTER_TEXT,
  RASTER_WORDMARK,
  rasterLayout,
  rasterMonochrome,
  rasterPalette,
  rasterSweepProgress,
  type RasterImage,
} from "../logo-raster"
import { useTerminalDimensions } from "../util/terminal-dimensions"

export function RasterLogo(props: { animate?: boolean }) {
  const theme = useTheme()
  const themes = useThemes()
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()
  const monochrome = rasterMonochrome()
  const layout = createMemo(() => rasterLayout(dimensions().width, dimensions().height))
  const image = createMemo(() => (layout() === "wordmark" ? RASTER_WORDMARK : RASTER_MARK))
  const colors = createMemo(() => rasterPalette(themes.mode()).map((color) => (color ? RGBA.fromHex(color) : undefined)))

  // The sweep is one overlay column, so the raster rows never re-render while it moves. A timeout
  // chain stops itself at the end; an interval would keep firing after cleanup on injected clocks.
  const [progress, setProgress] = createSignal(monochrome ? 1 : 0)
  onMount(() => {
    if (monochrome || props.animate === false) {
      setProgress(1)
      return
    }
    const started = renderer.clock.now()
    let timer: ReturnType<typeof renderer.clock.setTimeout> | undefined
    const tick = () => {
      const value = rasterSweepProgress(renderer.clock.now() - started, RASTER_SWEEP_DURATION_MS)
      setProgress(value)
      if (value < 1) timer = renderer.clock.setTimeout(tick, RASTER_SWEEP_INTERVAL_MS)
    }
    timer = renderer.clock.setTimeout(tick, RASTER_SWEEP_INTERVAL_MS)
    onCleanup(() => {
      if (timer !== undefined) renderer.clock.clearTimeout(timer)
    })
  })
  const column = createMemo(() => Math.min(image().width - 1, Math.floor(progress() * image().width)))
  const highlight = createMemo(() => {
    const color = RGBA.clone(theme.text.base)
    color.a = 0.22
    return color
  })

  const rows = (source: RasterImage) => (
    <box flexDirection="column">
      <For each={source.rows}>
        {(row) => (
          <box flexDirection="row">
            <For each={row}>
              {(run) => {
                const [count, glyph, fg, bg] = run
                return (
                  <text
                    fg={monochrome ? theme.text.base : colors()[fg]}
                    bg={monochrome ? undefined : colors()[bg]}
                    selectable={false}
                  >
                    {RASTER_GLYPHS[glyph].repeat(count)}
                  </text>
                )
              }}
            </For>
          </box>
        )}
      </For>
    </box>
  )

  return (
    <box flexDirection="column" alignItems="center" position="relative">
      <Show when={layout() !== "text"}>{rows(image())}</Show>
      <Show when={layout() !== "wordmark"}>
        <text fg={theme.text.base}>{RASTER_TEXT}</text>
      </Show>
      <Show when={!monochrome && layout() !== "text" && progress() < 1}>
        <box
          position="absolute"
          top={0}
          left={column()}
          width={1}
          height={image().height}
          backgroundColor={highlight()}
          zIndex={1}
        />
      </Show>
    </box>
  )
}
