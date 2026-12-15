import { expect, test } from "bun:test"
import { banner } from "../../src/logo"
import { epilogue } from "../../src/util/presentation"

const rows = (text: string | undefined) =>
  Bun.stripANSI(text ?? "")
    .split("\n")
    .filter((line) => /^  (Session|Continue|Run)\b/.test(line))

const art = (text: string | undefined) =>
  Bun.stripANSI(text ?? "")
    .split("\n")
    .filter((line) => /[▀▄█]/.test(line))

test("prints nothing without a session or update", () => {
  expect(epilogue({})).toBeUndefined()
})

test("formats session continuation summary", () => {
  expect(rows(epilogue({ session: { title: "A session", sessionID: "ses_123" } }))).toEqual([
    "  Session   A session",
    "  Continue  griphub -s ses_123",
  ])
})

test("tells the user to start GripHub again after an update", () => {
  expect(rows(epilogue({ updatedVersion: "2.0.0" }))).toEqual(["  Run griphub to use 2.0.0"])
})

test("keeps the session continuation after an update", () => {
  expect(rows(epilogue({ session: { title: "A session", sessionID: "ses_123" }, updatedVersion: "2.0.0" }))).toEqual([
    "  Run griphub to use 2.0.0",
    "  Session   A session",
    "  Continue  griphub -s ses_123",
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
