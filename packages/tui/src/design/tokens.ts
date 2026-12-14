// Design tokens for the griphub code TUI. Layout values are plain numbers so the
// production primitives and the design spike can share one scale. Colors are not
// part of the production token set: components must read semantic colors from
// `useTheme()`.

// Spike-only palette. Kept so the standalone design spike can render without a
// theme provider; production primitives must never import this.
export const color = {
  bg: "#05070D",
  surface: "#0A0F1A",
  raised: "#102035",
  text: "#F3F6FC",
  muted: "#9BAAC4",
  signal: "#31D3E6",
  model: "#7C5CF5",
  money: "#FFC24B",
  up: "#3DDC97",
  down: "#F2557A",
} as const

export const space = [0, 1, 2, 3, 4, 6, 8] as const

export const measure = { narrow: 48, standard: 72, wide: 96 } as const

export type Measure = keyof typeof measure

export const breakpoint = { mark: 40, wordmark: 64 } as const

export const density = {
  compact: { gap: 0, inline: 1 },
  comfort: { gap: 1, inline: 2 },
  roomy: { gap: 2, inline: 3 },
} as const

export type Density = keyof typeof density

// Spike-only border colors, like `color` above.
export const border = { subtle: "#1B2740", strong: "#26364B" } as const

export const motion = { sweepMs: 800, intervalMs: 50 } as const

/** Readable line width for a terminal width. */
export function measureFor(width: number): number {
  if (width < 64) return measure.narrow
  if (width < 100) return measure.standard
  return measure.wide
}

/** Vertical rhythm for a terminal height. */
export function densityFor(height: number): Density {
  if (height < 24) return "compact"
  if (height < 40) return "comfort"
  return "roomy"
}

/** Stack gap for a density. */
export function gap(level: Density): number {
  return density[level].gap
}
