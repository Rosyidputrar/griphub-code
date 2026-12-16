import { bannerSegmentsFor, type BannerMode } from "../logo"

const reset = "\x1b[0m"
const bold = "\x1b[1m"
const dim = "\x1b[90m"

export type SessionEpilogue = { readonly title: string; readonly sessionID?: string }

const ansiColor = (value: string) => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value)
  if (!match) return ""
  return `\x1b[38;2;${Number.parseInt(match[1]!, 16)};${Number.parseInt(match[2]!, 16)};${Number.parseInt(match[3]!, 16)}m`
}

/** The banner in raw ANSI for the mode the TUI last used, so the light palette never prints dark colors. */
export function epilogueBanner(mode: BannerMode) {
  return bannerSegmentsFor(mode).map(
    (row) => row.map((segment) => `${segment.fg ? ansiColor(segment.fg) : ""}${segment.text}`).join("") + reset,
  )
}

// Printed after the TUI closes.
export function epilogue(input: {
  readonly session?: SessionEpilogue
  readonly updatedVersion?: string
  readonly mode?: BannerMode
}) {
  if (!input.session && !input.updatedVersion) return
  const row = (label: string, value: string) => `  ${dim}${label.padEnd(10, " ")}${reset}${bold}${value}${reset}`
  return [
    ...epilogueBanner(input.mode ?? "dark").map((line) => `  ${line}`),
    "",
    ...(input.updatedVersion
      ? [`  ${dim}Jalankan ${reset}${bold}griphub${reset}${dim} untuk memakai ${reset}${bold}${input.updatedVersion}${reset}`, ""]
      : []),
    ...(input.session
      ? [row("Sesi", input.session.title), row("Lanjutkan", `griphub -s ${input.session.sessionID}`), ""]
      : []),
  ].join("\n")
}
