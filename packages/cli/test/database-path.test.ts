import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { databasePath, migrateDatabasePath } from "../src/database-path"

let directory: string
let savedDatabase: string | undefined

beforeEach(async () => {
  savedDatabase = process.env.OPENCODE_DB
  delete process.env.OPENCODE_DB
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "griphub-database-path-"))
})

afterEach(async () => {
  if (savedDatabase === undefined) delete process.env.OPENCODE_DB
  else process.env.OPENCODE_DB = savedDatabase
  await fs.rm(directory, { recursive: true, force: true })
})

function target() {
  return databasePath(directory)
}

function legacy() {
  return path.join(directory, path.basename(target()).replace(/^griphub/, "opencode"))
}

function exists(file: string) {
  return fs.access(file).then(
    () => true,
    () => false,
  )
}

describe("databasePath", () => {
  test("names the database after griphub", () => {
    expect(path.basename(target()).startsWith("griphub")).toBe(true)
    expect(path.dirname(target())).toBe(directory)
  })

  test("keeps an explicit OPENCODE_DB path", () => {
    process.env.OPENCODE_DB = path.join(directory, "custom.db")
    expect(target()).toBe(path.join(directory, "custom.db"))
    expect(migrateDatabasePath(directory)).toBe(path.join(directory, "custom.db"))
  })
})

describe("database migration", () => {
  test("renames the legacy database and its sidecars", async () => {
    const old = legacy()
    await fs.writeFile(old, "database")
    await fs.writeFile(old + "-wal", "write-ahead log")
    await fs.writeFile(old + "-shm", "shared memory")

    expect(migrateDatabasePath(directory)).toBe(target())
    expect(await fs.readFile(target(), "utf8")).toBe("database")
    expect(await fs.readFile(target() + "-wal", "utf8")).toBe("write-ahead log")
    expect(await fs.readFile(target() + "-shm", "utf8")).toBe("shared memory")
    expect(await exists(old)).toBe(false)
    expect(await exists(old + "-wal")).toBe(false)
    expect(await exists(old + "-shm")).toBe(false)
  })

  test("does not overwrite an existing target", async () => {
    await fs.writeFile(legacy(), "old database")
    await fs.writeFile(target(), "current database")

    expect(migrateDatabasePath(directory)).toBe(target())
    expect(await fs.readFile(target(), "utf8")).toBe("current database")
    expect(await fs.readFile(legacy(), "utf8")).toBe("old database")
  })

  test("does nothing when there is no legacy database", async () => {
    const expected = target()

    expect(migrateDatabasePath(directory)).toBe(expected)
    expect(await exists(expected)).toBe(false)
    expect(await fs.readdir(directory)).toEqual([])
  })

  test("keeps using the legacy database when a rename fails", async () => {
    const warn = console.warn
    console.warn = () => {}
    try {
      await fs.writeFile(legacy(), "old database")
      await fs.writeFile(legacy() + "-wal", "write-ahead log")
      // A non-empty directory at the destination sidecar makes the rename fail.
      await fs.mkdir(target() + "-wal")
      await fs.writeFile(path.join(target() + "-wal", "blocker"), "")

      expect(migrateDatabasePath(directory)).toBe(legacy())
      expect(await fs.readFile(legacy(), "utf8")).toBe("old database")
      expect(await fs.readFile(legacy() + "-wal", "utf8")).toBe("write-ahead log")
      expect(await exists(target())).toBe(false)
    } finally {
      console.warn = warn
    }
  })
})
