import fs from "node:fs"
import path from "node:path"
import { OPENCODE_CHANNEL } from "./version"

// SQLite keeps the write-ahead log and shared-memory index beside the database. A database move is
// only complete once these move with it, or the target would miss the tail of the old journal.
const SIDECARS = ["-wal", "-shm"] as const

function channelSuffix() {
  const stable =
    ["latest", "dev", "beta", "next", "prod"].includes(OPENCODE_CHANNEL) ||
    process.env.OPENCODE_DISABLE_CHANNEL_DB === "1" ||
    process.env.OPENCODE_DISABLE_CHANNEL_DB === "true"
  return stable ? "" : `-${OPENCODE_CHANNEL.replace(/[^a-zA-Z0-9._-]/g, "-")}`
}

function filename(base: string) {
  return `${base}${channelSuffix()}.db`
}

export function databasePath(data: string) {
  const file = process.env.OPENCODE_DB ?? filename("griphub")
  return file === ":memory:" ? file : path.resolve(data, file)
}

/**
 * Moves a pre-rename `opencode*.db` database to its `griphub*.db` name once, before the server opens
 * it. Files are renamed (never copied) inside the same directory, so the data stays intact.
 *
 * An explicit OPENCODE_DB is the user's choice and is left alone, as is an existing target. If the
 * rename fails, the already-moved files are rolled back and the legacy file keeps being used rather
 * than starting an empty database beside it — visible sessions matter more than the filename, and the
 * next start retries the move.
 */
export function migrateDatabasePath(data: string) {
  if (process.env.OPENCODE_DB) return databasePath(data)
  return migrate(path.resolve(data, filename("opencode")), path.resolve(data, filename("griphub")))
}

function migrate(legacy: string, target: string) {
  if (exists(target) || !exists(legacy)) return target

  // Sidecars move first and the database last, so a crash mid-migration leaves the commit marker
  // (the database itself) at the legacy name and the next start can simply finish the move.
  const moved: Array<readonly [from: string, to: string]> = []
  try {
    for (const suffix of [...SIDECARS, ""] as const) {
      if (!exists(legacy + suffix)) continue
      fs.renameSync(legacy + suffix, target + suffix)
      moved.push([legacy + suffix, target + suffix])
    }
    return target
  } catch (error) {
    for (const [from, to] of moved.reverse()) {
      try {
        fs.renameSync(to, from)
      } catch {
        // Rollback is best effort; the effective path below keeps whichever copy still holds the data.
      }
    }
    const effective = exists(target) ? target : legacy
    console.warn(
      `griphub: could not migrate database ${legacy} to ${target}: ${String(error)}; continuing with ${effective}`,
    )
    return effective
  }
}

function exists(file: string) {
  try {
    fs.accessSync(file)
    return true
  } catch {
    return false
  }
}
