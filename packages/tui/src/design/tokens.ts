// Minimal design tokens for the griphub code TUI spike. Values are the brand
// palette and layout scale from the design brainstorm, kept as plain numbers and
// strings so a story can render without touching the production theme surface.
// Production screens must still reach these roles through the theme schema.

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

export const breakpoint = { mark: 40, wordmark: 64 } as const

export const density = {
  compact: { gap: 0, inline: 1 },
  comfort: { gap: 1, inline: 2 },
  roomy: { gap: 2, inline: 3 },
} as const

export type Density = keyof typeof density

export const border = { subtle: "#1B2740", strong: "#26364B" } as const

export const motion = { sweepMs: 800, intervalMs: 50 } as const
