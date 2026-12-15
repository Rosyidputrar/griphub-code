// Final GripHub Router banner. The raw ANSI lines are the single source of truth: the TUI parses
// them into bannerSegments below, and the terminal epilogue prints the same bytes.
export const banner = [
  "\x1b[38;2;245;248;255m█▀▀▀ █▀▀█ \x1b[38;2;0;215;255m▀█▀ \x1b[38;2;245;248;255m█▀▀█ █\x1b[38;2;76;91;173m░\x1b[38;2;79;90;175m░\x1b[38;2;245;248;255m█ █\x1b[38;2;90;86;184m░\x1b[38;2;93;85;186m░\x1b[38;2;245;248;255m█ █▀▀▄\x1b[0m",
  "\x1b[38;2;245;248;255m█\x1b[38;2;22;109;132m░\x1b[38;2;245;248;255m▀█ █▀▀▄ \x1b[38;2;48;100;151m░\x1b[38;2;0;215;255m█\x1b[38;2;53;98;156m░ \x1b[38;2;245;248;255m█▀▀▀ █▀▀█ █\x1b[38;2;90;86;184m░\x1b[38;2;93;85;186m░\x1b[38;2;245;248;255m█ █▀▀▄\x1b[0m",
  "\x1b[38;2;245;248;255m▀▀▀▀ ▀  ▀ \x1b[38;2;0;215;255m▀▀▀ \x1b[38;2;245;248;255m▀    ▀  ▀ ▀▀▀▀ ▀▀▀▀\x1b[0m",
  "    \x1b[38;2;170;170;215m─────────────────────────────\x1b[0m",
  "               \x1b[38;2;235;240;255mRouter\x1b[0m",
] as const

export type BannerSegment = { readonly text: string; readonly fg?: string }
export type BannerMode = "dark" | "light"

const sgr = /\x1b\[([0-9;]*)m/g
const hex = (value: string) => Number(value).toString(16).padStart(2, "0")

// Only truecolor SGR is part of the banner. Unknown codes (for example 38;5) keep the current
// color instead of leaking escape text or a misleading palette index into the frame.
function parse(line: string): BannerSegment[] {
  const segments: BannerSegment[] = []
  let fg: string | undefined
  let start = 0

  for (const match of line.matchAll(sgr)) {
    if (match.index > start) {
      const text = line.slice(start, match.index)
      segments.push(fg ? { text, fg } : { text })
    }

    const [kind, mode, r, g, b] = match[1]!.split(";")
    if (kind === "0") fg = undefined
    else if (kind === "38" && mode === "2" && r && g && b) {
      fg = `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase()
    }

    start = match.index + match[0].length
  }

  if (start < line.length) {
    const text = line.slice(start)
    segments.push(fg ? { text, fg } : { text })
  }

  return segments
}

export const bannerSegments = banner.map(parse)

// The dark palette is unreadable on a light terminal background, so light mode keeps every glyph and only swaps the
// foreground colors for equivalents that stay above 4.5:1 against #F7F9FC and #EDF2F9. The `░` shades keep their
// relative order, from darkest to lightest, instead of flattening into one color.
const lightColors: Record<string, string> = {
  "#F5F8FF": "#0B1220",
  "#00D7FF": "#08707C",
  "#AAAAD7": "#5E6D82",
  "#EBF0FF": "#0B1220",
  "#35629C": "#3A5074",
  "#306497": "#3C5478",
  "#4C5BAD": "#40567B",
  "#4F5AAF": "#42597E",
  "#5A56B8": "#465B80",
  "#5D55BA": "#4A5F85",
  "#166D84": "#4E6388",
}

const lightBannerSegments = bannerSegments.map((row) =>
  row.map((segment) => (segment.fg ? { text: segment.text, fg: lightColors[segment.fg] ?? segment.fg } : segment)),
)

/** The parsed banner for a theme mode. The epilogue keeps printing the raw dark `banner`. */
export function bannerSegmentsFor(mode: BannerMode): readonly BannerSegment[][] {
  return mode === "light" ? lightBannerSegments : bannerSegments
}

// Compact "GH" mark for the splash exit banner and very narrow terminals.
export const go = {
  left: ["         ", "█▀▀█ █__█", "█_▀▀ █▀▀█", "▀▀▀█ ▀__▀"],
  right: ["         ", "█▀▀█ █__█", "█_▀▀ █▀▀█", "▀▀▀█ ▀__▀"],
}
