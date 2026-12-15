// Block wordmark for griphub. Four rows: a blank cap line plus three block rows,
// split into left/right chunks so the mark can be tinted and sized per terminal width.
export const logo = {
  left: ["                   ", "█▀▀█ █▀▀▄ _▄▄_ █▀▀█", "█__█ █_▀▀ _██_ █__█", "▀▀▀█ ▀▀▀▀ _▀▀_ █▀▀▀"],
  right: ["              ", "█___ █__█ █▀▀▄", "█▀▀█ █__█ █▀▀█", "▀▀▀▀ ▀▀▀▀ ▀▀▀▀"],
}

// Compact "GH" mark for the splash exit banner and very narrow terminals.
export const go = {
  left: ["         ", "█▀▀█ █__█", "█_▀▀ █▀▀█", "▀▀▀█ ▀__▀"],
  right: ["         ", "█▀▀█ █__█", "█_▀▀ █▀▀█", "▀▀▀█ ▀__▀"],
}
