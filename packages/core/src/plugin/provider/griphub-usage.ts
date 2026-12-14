export * as GriphubUsage from "./griphub-usage.js"

import path from "path"
import { Effect, FileSystem, Option, Schema } from "effect"

/** The account usage the portal reports, reduced to what the local snapshot carries. */
export type Usage = {
  readonly balance: number | null
  readonly discountRate: number | null
  readonly creditExpiresAt: string | null
}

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

/** The bridge the TUI reads: balances and model health, never credentials. */
export type Snapshot = {
  readonly updatedAt: string
  readonly balance: number | null
  readonly discountRate: number | null
  readonly creditExpiresAt: string | null
  readonly models: readonly Model[]
}

const FILE = "usage.json"
const encoder = new TextEncoder()

// Only the account fields are read back: a previous file may be older than the current catalog.
const Stored = Schema.Struct({
  balance: Schema.optional(Schema.NullOr(Schema.Number)),
  discountRate: Schema.optional(Schema.NullOr(Schema.Number)),
  creditExpiresAt: Schema.optional(Schema.NullOr(Schema.String)),
})
const decodeStored = Schema.decodeUnknownOption(Schema.fromJsonString(Stored))

/** The local snapshot for one catalog and account state. */
export const snapshot = (input: {
  readonly now: number
  readonly usage: Usage
  readonly models: readonly CatalogModel[]
}): Snapshot => ({
  updatedAt: new Date(input.now).toISOString(),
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

/** The account fields a previous run left, so a restart keeps showing the balance until the next read lands. */
export const restore = (fs: Files, directory: string) =>
  Effect.gen(function* () {
    const text = yield* fs
      .readFileString(path.join(directory, FILE))
      .pipe(Effect.orElseSucceed(() => undefined))
    if (text === undefined) return undefined
    const stored = Option.getOrUndefined(decodeStored(text))
    if (!stored) return undefined
    return {
      balance: stored.balance ?? null,
      discountRate: stored.discountRate ?? null,
      creditExpiresAt: stored.creditExpiresAt ?? null,
    } satisfies Usage
  })

/**
 * Writes the snapshot atomically: a private temporary file beside it, then a rename. The caller treats a failure as
 * best effort, so a read-only data directory never fails a refresh.
 */
export const write = (fs: Files, input: { readonly directory: string; readonly snapshot: Snapshot }) =>
  Effect.gen(function* () {
    yield* fs.makeDirectory(input.directory, { recursive: true })
    const target = path.join(input.directory, FILE)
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
