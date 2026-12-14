export * as GriphubUsage from "./griphub-usage.js"

import path from "path"
import { Effect, FileSystem, Option, Schema, Semaphore } from "effect"
import { GriphubBudget } from "./griphub-budget.js"

/** The account usage the portal reports, reduced to what the local snapshot carries. */
export type Usage = {
  readonly balance: number | null
  readonly discountRate: number | null
  readonly creditExpiresAt: string | null
}

/** One balance reading: `live` is true only when the portal answered in this process. */
export type Reading = {
  readonly balance: number | null | undefined
  readonly live: boolean
}

/**
 * Refuse a request only on a portal reading; a restored or failed read must fail open. `required` is the floor of the
 * requested model, so a balance below the shared minimum but above the model floor still proceeds.
 */
export const blocks = (reading: Reading, required?: number) =>
  reading.live && !GriphubBudget.allows(reading.balance, required)

/** A live balance keeps gating this long after its portal read, even while refreshes fail. */
export const LIVE_MAX_AGE_MS = 5 * 60_000

export type LiveState = {
  readonly live: boolean
  readonly liveAt: number
}

/** Whether a previous live reading is recent enough to keep gating after a failed refresh. */
export const stillLive = (live: LiveState, now: number) =>
  live.live && live.liveAt !== 0 && now - live.liveAt < LIVE_MAX_AGE_MS

/** The reading a failed refresh leaves behind: its value may display, and a recent live read may still gate. */
export const failed = (usage: Usage | undefined, live: LiveState, now: number): Reading => ({
  balance: usage?.balance,
  live: stillLive(live, now),
})

/** Whether a cached balance still belongs to the active account. */
export const sameAccount = (cached: string | undefined, current: string) => cached === current

/** A cached balance is usable only for the same account and inside the quota cache interval. */
export const cacheValid = (input: {
  readonly at: number
  readonly now: number
  readonly keyHash: string | undefined
  readonly currentKeyHash: string
}) => input.at !== 0 && input.now - input.at < 30_000 && sameAccount(input.keyHash, input.currentKeyHash)

/**
 * Keeps portal reads from overlapping. Background work waits for the permit; the request gate uses `now`, so it can
 * fall back to its cached reading instead of queuing behind a slow background refresh.
 */
export const fetchGate = () => {
  const permits = Semaphore.makeUnsafe(1)
  return {
    wait: <A, E, R>(self: Effect.Effect<A, E, R>) => permits.withPermit(self),
    now: <A, E, R>(self: Effect.Effect<A, E, R>) => permits.withPermitsIfAvailable(1)(self),
  }
}

/** Minimum interval between best-effort snapshot writes triggered by per-step balance decrements. */
export const PUBLISH_INTERVAL_MS = 20_000

/** Whether the local snapshot may be rewritten yet; `0` means nothing has been published in this process. */
export const publishDue = (lastAt: number, now: number) =>
  lastAt === 0 || now - lastAt >= PUBLISH_INTERVAL_MS

/** The catalog fields the snapshot keeps. Unknown prices stay null so the file shape is stable. */
export type CatalogModel = {
  readonly id: string
  readonly healthy: boolean
  readonly creditsPerMillion: number | null | undefined
  readonly floorCredits: number | null | undefined
}

export type Model = {
  readonly id: string
  readonly healthy: boolean
  readonly creditsPerMillion: number | null
  readonly floorCredits: number | null
}

/** A restored balance plus when the portal last read it live; `null` means an older file did not record it. */
export type Restored = Usage & {
  readonly balanceAt: string | null
}

/** The bridge the TUI reads: balances and model health, never credentials. */
export type Snapshot = {
  /** When this snapshot was written; it is not the age of the balance. */
  readonly updatedAt: string
  /** When the portal last read the balance live, or null when unknown. */
  readonly balanceAt: string | null
  /** A fingerprint of the API key that produced this account state. */
  readonly keyHash: string
  readonly balance: number | null
  readonly discountRate: number | null
  readonly creditExpiresAt: string | null
  readonly models: readonly Model[]
}

const FILE = "usage.json"
const encoder = new TextEncoder()

// Only the account fields are read back: a previous file may be older than the current catalog.
const Stored = Schema.Struct({
  updatedAt: Schema.optional(Schema.NullOr(Schema.String)),
  keyHash: Schema.optional(Schema.NullOr(Schema.String)),
  balanceAt: Schema.optional(Schema.NullOr(Schema.String)),
  balance: Schema.optional(Schema.NullOr(Schema.Number)),
  discountRate: Schema.optional(Schema.NullOr(Schema.Number)),
  creditExpiresAt: Schema.optional(Schema.NullOr(Schema.String)),
})
const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(Stored))

/** The local snapshot for one catalog and account state. */
export const snapshot = (input: {
  readonly now: number
  readonly keyHash: string
  /** Milliseconds of the last live portal read; 0 or absent when unknown. */
  readonly balanceAt?: number
  readonly usage: Usage
  readonly models: readonly CatalogModel[]
}): Snapshot => ({
  updatedAt: new Date(input.now).toISOString(),
  keyHash: input.keyHash,
  // Only a live portal read advances this; a restore keeps the time the balance was actually read.
  balanceAt: input.balanceAt !== undefined && input.balanceAt > 0 ? new Date(input.balanceAt).toISOString() : null,
  balance: input.usage.balance,
  discountRate: input.usage.discountRate,
  creditExpiresAt: input.usage.creditExpiresAt,
  models: input.models.map((model) => ({
    id: model.id,
    healthy: model.healthy,
    creditsPerMillion: model.creditsPerMillion ?? null,
    floorCredits: model.floorCredits ?? null,
  })),
})

type Files = Pick<
  FileSystem.FileSystem,
  "makeDirectory" | "open" | "chmod" | "rename" | "remove" | "readFileString"
>

/** Deletes the snapshot; logout and key switches must not leave another account's balance behind. */
export const remove = (fs: Files, directory: string) =>
  fs.remove(path.join(directory, FILE), { force: true }).pipe(Effect.ignore)

/** The account fields a previous run left, so a restart keeps showing the balance until the next read lands. */
export const restore = (fs: Files, directory: string, keyHash: string) =>
  Effect.gen(function* () {
    const text = yield* fs
      .readFileString(path.join(directory, FILE))
      .pipe(Effect.orElseSucceed(() => undefined))
    if (text === undefined) return undefined
    const stored = Option.getOrUndefined(decodeStored(text))
    if (!stored) return undefined
    // Another account's balance must never outlive a key change, even before the next portal read.
    if (stored.keyHash !== keyHash) {
      yield* remove(fs, directory)
      return undefined
    }
    return {
      balance: stored.balance ?? null,
      discountRate: stored.discountRate ?? null,
      creditExpiresAt: stored.creditExpiresAt ?? null,
      // A file written before this field existed reports an unknown balance time rather than guessing from updatedAt.
      balanceAt: stored.balanceAt ?? null,
    } satisfies Restored
  })

/**
 * Writes the snapshot atomically: a private temporary file beside it, then a rename. The caller treats a failure as
 * best effort, so a read-only data directory never fails a refresh.
 */
export const write = (fs: Files, input: { readonly directory: string; readonly snapshot: Snapshot }) =>
  Effect.gen(function* () {
    yield* fs.makeDirectory(input.directory, { recursive: true })
    const target = path.join(input.directory, FILE)
    // Best effort across processes: another process may have written a newer snapshot while this one was preparing
    // its own. Re-reading just before the rename shrinks that window but cannot close it, so a later writer can still
    // win between this check and the rename. Never move `updatedAt` backwards; the write itself stays atomic and 0600.
    const previous = yield* fs.readFileString(target).pipe(Effect.orElseSucceed(() => undefined))
    if (previous !== undefined) {
      const stored = Option.getOrUndefined(decodeStored(previous))
      const before = stored?.updatedAt ? Date.parse(stored.updatedAt) : Number.NaN
      const after = Date.parse(input.snapshot.updatedAt)
      if (Number.isFinite(before) && Number.isFinite(after) && before >= after) return
    }
    const temporary = path.join(input.directory, `.${FILE}-${crypto.randomUUID()}.tmp`)
    yield* Effect.gen(function* () {
      const handle = yield* fs.open(temporary, { flag: "wx", mode: 0o600 })
      yield* handle.writeAll(encoder.encode(JSON.stringify(input.snapshot, null, 2) + "\n"))
      yield* handle.sync
      if (process.platform !== "win32") yield* fs.chmod(temporary, 0o600)
    }).pipe(
      Effect.scoped,
      Effect.andThen(fs.rename(temporary, target)),
      Effect.onError(() => fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
    )
  })
