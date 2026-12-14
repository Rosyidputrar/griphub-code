import { expect, test } from "bun:test"
import { copy, glossary } from "../src/copy"

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value]
  if (Array.isArray(value)) return value.flatMap(strings)
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(strings)
  return []
}

test("provides the Indonesian prompt and onboarding copy", () => {
  expect(copy.prompt.main).toBe("Tanya apa saja… / untuk command, @ untuk konteks")
  expect(copy.prompt.shellLabel).toBe("Jalankan command…")
  expect(copy.prompt.home).toEqual([
    "Apa yang mau dikerjakan?",
    "Refactor fungsi kecil",
    "Cari bug di test",
    "Jelaskan modul ini",
  ])
  expect(copy.empty.home).toBe("Mulai dengan satu tugas kecil.")
  expect(copy.onboarding.title).toBe("Mulai dengan GripHub")
  expect(copy.onboarding.steps).toEqual([
    "Tempel API key GripHub",
    "Pilih model (Seimbang disarankan)",
    "Tulis tugas pertama",
  ])
  expect(copy.onboarding.help).toBe("Biaya pemakaian tampil setelah tugas selesai.")
})

test("exports a complete glossary for GripHub terms", () => {
  expect(Object.keys(glossary)).toEqual([
    "sesi",
    "agen",
    "model",
    "tool",
    "konteks",
    "saldo",
    "kredit",
    "isi saldo",
    "pengalihan",
    "ringkas",
  ])
  for (const [term, definition] of Object.entries(glossary)) {
    expect(term.length).toBeGreaterThan(0)
    expect(definition.length).toBeGreaterThan(0)
  }
})

test("keeps copy free of brand references and emoji", () => {
  const text = strings({ copy, glossary }).join("\n")
  expect(text).not.toMatch(/opencode/i)
  expect(text).not.toMatch(/\p{Extended_Pictographic}/u)
})
