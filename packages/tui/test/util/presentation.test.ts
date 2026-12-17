import { expect, test } from "bun:test"
import { banner, bannerSegmentsFor } from "../../src/logo"
import { epilogue, epilogueBanner } from "../../src/util/presentation"

const rows = (text: string | undefined) =>
  Bun.stripANSI(text ?? "")
    .split("\n")
    .filter((line) => /^  (Sesi|Lanjutkan|Jalankan)\b/.test(line))

const art = (text: string | undefined) =>
  Bun.stripANSI(text ?? "")
    .split("\n")
    .filter((line) => /[▀▄█]/.test(line))

const ansi = (hex: string) => {
  const value = hex.slice(1)
  return `\x1b[38;2;${Number.parseInt(value.slice(0, 2), 16)};${Number.parseInt(value.slice(2, 4), 16)};${Number.parseInt(value.slice(4, 6), 16)}m`
}

test("prints nothing without a session or update", () => {
  expect(epilogue({})).toBeUndefined()
})

test("formats session continuation summary in Indonesian", () => {
  expect(rows(epilogue({ session: { title: "A session", sessionID: "ses_123" } }))).toEqual([
    "  Sesi      A session",
    "  Lanjutkan griphub -s ses_123",
  ])
})

test("tells the user to start GripHub again after an update", () => {
  expect(rows(epilogue({ updatedVersion: "2.0.0" }))).toEqual(["  Jalankan griphub untuk memakai 2.0.0"])
})

test("keeps the session continuation after an update", () => {
  expect(rows(epilogue({ session: { title: "A session", sessionID: "ses_123" }, updatedVersion: "2.0.0" }))).toEqual([
    "  Jalankan griphub untuk memakai 2.0.0",
    "  Sesi      A session",
    "  Lanjutkan griphub -s ses_123",
  ])
})

test("prints the final Griphub Router banner instead of the opencode one", () => {
  const output = Bun.stripANSI(epilogue({ session: { title: "A session", sessionID: "ses_123" } }) ?? "")
  const lines = output.split("\n")
  const expected = banner.map((line) => `  ${Bun.stripANSI(line)}`)

  for (const line of expected) expect(lines).toContain(line)
  expect(art(output)).toEqual(expected.filter((line) => /[▀▄█]/.test(line)))
  expect(output).toContain("Router")
  expect(output).toContain("─")
  expect(output.toLowerCase()).not.toContain("opencode")
  // The old wordmark drew four block letters in the left chunk.
  expect(output).not.toContain("█▀▀█ █▀▀█ █▀▀█")
})

test("the light epilogue prints the light banner palette, not the dark one", () => {
  const dark = epilogue({ session: { title: "A session", sessionID: "ses_123" } }) ?? ""
  const light = epilogue({ session: { title: "A session", sessionID: "ses_123" }, mode: "light" }) ?? ""
  const darkFirst = bannerSegmentsFor("dark")[0]!.find((segment) => segment.fg)!.fg!
  const lightFirst = bannerSegmentsFor("light")[0]!.find((segment) => segment.fg)!.fg!

  expect(dark).toContain(ansi(darkFirst))
  expect(dark).not.toContain(ansi(lightFirst))
  expect(light).toContain(ansi(lightFirst))
  expect(light).not.toContain(ansi(darkFirst))
  // The light palette's own colors are the ones that print, so the dark foreground never leaks through.
  expect(light).toContain(ansi("#0B1220"))
  expect(light).not.toContain(ansi("#F5F8FF"))
  // Both modes keep the same glyphs and text and only swap the colors.
  expect(Bun.stripANSI(light)).toBe(Bun.stripANSI(dark))
  expect(Bun.stripANSI(light)).toContain("  Sesi      A session")
  expect(Bun.stripANSI(light)).toContain("  Lanjutkan griphub -s ses_123")
  expect(epilogueBanner("light")).toHaveLength(banner.length)
})
