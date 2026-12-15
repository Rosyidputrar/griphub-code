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

// Compact "GH" mark for the splash exit banner and very narrow terminals.
export const go = {
  left: ["         ", "█▀▀█ █__█", "█_▀▀ █▀▀█", "▀▀▀█ ▀__▀"],
  right: ["         ", "█▀▀█ █__█", "█_▀▀ █▀▀█", "▀▀▀█ ▀__▀"],
}
