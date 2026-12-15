import { expect, test } from "bun:test"
import { logo } from "../../src/logo"
import { epilogue } from "../../src/util/presentation"

const rows = (text: string | undefined) =>
  Bun.stripANSI(text ?? "")
    .split("\n")
    .filter((line) => line.trim() && !/[▀▄█]/.test(line))

const art = (text: string | undefined) =>
  Bun.stripANSI(text ?? "")
    .split("\n")
    .filter((line) => /[▀▄█]/.test(line))

const plain = (line: string) =>
  [...line]
    .map((char) => {
      if (char === "_") return " "
      if (char === "^" || char === "~") return "▀"
      if (char === ",") return "▄"
      return char
    })
    .join("")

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

test("prints the griphub block wordmark instead of the opencode one", () => {
  const output = Bun.stripANSI(epilogue({ session: { title: "A session", sessionID: "ses_123" } }) ?? "")
  const expected = logo.left
    .map((line, index) => `  ${plain(line)} ${plain(logo.right[index] ?? "")}`)
    .filter((line) => /[▀▄█]/.test(line))

  expect(art(output)).toEqual(expected)
  expect(art(output).every((line) => line.length <= 40)).toBe(true)
  expect(output).toContain("griphub")
  expect(output.toLowerCase()).not.toContain("opencode")
  // The old wordmark drew four block letters in the left chunk.
  expect(output).not.toContain("█▀▀█ █▀▀█ █▀▀█")
})
