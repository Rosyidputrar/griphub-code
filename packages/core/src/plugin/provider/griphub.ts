import { define } from "@opencode/plugin/effect/plugin"
import { Money } from "@opencode/schema/money"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Clock, Duration, Effect, Option, Result, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { App } from "../../app.js"
import { Integration } from "../../integration.js"
import { IntegrationConnection } from "../../integration/connection.js"
import { Model } from "../../model.js"
import { Provider } from "../../provider.js"
import { SharedCache } from "../../shared-cache.js"
import { Variant } from "../../variant.js"
import type { PluginInternal } from "../internal.js"
import { GriphubBudget } from "./griphub-budget.js"
import { GriphubChain } from "./griphub-chain.js"
import { GriphubUsage } from "./griphub-usage.js"
import { ProviderRefresh } from "./refresh.js"

const providerID = Provider.ID.make("griphub")
const integrationID = Integration.ID.make("griphub")
const modelPackage = "@opencode/ai/providers/openai-compatible"
const cloud = "https://griphubrouter.web.id"
const keyEnv = "GRIPHUB_API_KEY"
// 1 credit is Rp300. OpenCode prices in USD per million tokens, so credits per million become USD per million.
const defaultUSDIDR = 16_500
const healthySuccessRate = 90

const Count = Schema.optional(Schema.NullOr(Schema.Number))
const Bool = Schema.optional(Schema.NullOr(Schema.Boolean))
const Listed = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  capabilities: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        tools: Bool,
        vision: Bool,
        reasoning: Bool,
        imageOutput: Bool,
        contextWindow: Count,
        maxOutput: Count,
      }),
    ),
  ),
  context_length: Count,
  max_completion_tokens: Count,
  pricing: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        unit: Schema.optional(Schema.NullOr(Schema.String)),
        credits: Count,
      }),
    ),
  ),
})
const decodeListed = Schema.decodeUnknownOption(Listed)
const List = Schema.Struct({ data: Schema.Array(Schema.Unknown) })
const Status = Schema.Struct({ models: Schema.Array(Schema.Unknown) })
const StatusItem = Schema.Struct({
  model: Schema.NonEmptyString,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  state: Schema.optional(Schema.NullOr(Schema.String)),
  successRate: Count,
  recentSuccessRate: Count,
})
const decodeStatus = Schema.decodeUnknownOption(StatusItem)
const Usage = Schema.Struct({
  quota: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        remaining: Count,
      }),
    ),
  ),
  pricing: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        rates: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
      }),
    ),
  ),
  loyalty: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        discountRate: Count,
      }),
    ),
  ),
  account: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        creditExpiresAt: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
})
const Rate = Schema.Struct({
  target: Schema.NonEmptyString,
  creditsPerMillion: Count,
  floorCredits: Count,
  stockStatus: Schema.optional(Schema.NullOr(Schema.String)),
})
const decodeRate = Schema.decodeUnknownOption(Rate)

type Discovered = {
  readonly id: string
  readonly name: string
  readonly context: number | undefined
  readonly output: number | undefined
  readonly tools: boolean
  readonly vision: boolean
  readonly reasoning: boolean
  readonly image: boolean
  readonly healthy: boolean
  readonly cost: Model.Info["cost"][number] | undefined
  readonly creditsPerMillion: number | undefined
  readonly floorCredits: number | undefined
}

type Catalog = {
  readonly key: string
  readonly baseURL: string
  readonly models: readonly Discovered[]
}

export const GriphubPlugin = define({
  id: "opencode.provider.griphub",
  effect: Effect.fn(function* (ctx) {
    const cache = yield* SharedCache.Service
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)

    // A key can also be saved through /connect; the env method keeps a plain environment setup working.
    yield* ctx.integration.transform((editor) => {
      editor.update(integrationID, (integration) => {
        integration.name = "GripHub"
      })
      editor.method.update({
        integrationID,
        method: { type: "key", label: "GripHub API key" },
      })
      editor.method.update({ integrationID, method: { type: "env", names: [keyEnv] } })
    })

    const discovered = { value: undefined as Catalog | undefined }
    const active = Effect.fnUntraced(function* () {
      const connection = yield* ctx.integration.connection.active(integrationID)
      const credential = connection
        ? yield* ctx.integration.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
        : undefined
      return { connection, apiKey: credential?.type === "key" ? credential.key : process.env[keyEnv] }
    })
    // The cold seed, the background enrichment, and the interval refresh must agree on this key so a loaded catalog
    // is recognized as the same source instead of being discarded as a previous account.
    const catalogKey = (
      connection: Parameters<typeof IntegrationConnection.key>[0],
      apiKey: string,
    ) =>
      `griphub:${IntegrationConnection.key(connection) ?? "settings"}:${SharedCache.fingerprint(apiKey)}:${cloud}`

    const fs = yield* FSUtil.Service
    const global = yield* Global.Service

    // Credit balance goes stale quickly, so it is cached briefly instead of fetched on every step. A failed read keeps
    // the last known value, and an unknown value never blocks a request.
    const usage = { value: undefined as GriphubUsage.Usage | undefined, at: 0 }
    // The local snapshot is a best-effort mirror for clients that cannot reach the plugin protocol: a write failure
    // never fails a refresh, and unknown account fields stay null.
    const publish = Effect.fnUntraced(function* () {
      const catalog = discovered.value
      if (!catalog || catalog.models.length === 0) return
      yield* GriphubUsage.write(fs, {
        directory: global.data,
        snapshot: GriphubUsage.snapshot({
          now: yield* Clock.currentTimeMillis,
          usage: usage.value ?? { balance: null, discountRate: null, creditExpiresAt: null },
          models: catalog.models,
        }),
      }).pipe(Effect.ignore)
    })
    const readUsage = Effect.fnUntraced(function* () {
      const now = yield* Clock.currentTimeMillis
      if (usage.at !== 0 && now - usage.at < 30_000) return usage.value
      const { apiKey } = yield* active()
      if (!apiKey) return usage.value
      // Back off to the next interval even when the portal is down.
      usage.at = now
      usage.value = yield* get(http, `${cloud}/api/user-usage`, apiKey, ctx.app).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Usage)),
        Effect.map(usageFrom),
        Effect.timeout("4 seconds"),
        Effect.orElseSucceed(() => usage.value),
      )
      yield* publish()
      return usage.value
    })
    // Fills the local snapshot in the background. The quota gate keeps its own short read, so this slower call never
    // delays a request and can wait longer for the portal.
    const refreshSnapshot = Effect.fnUntraced(function* () {
      const { apiKey } = yield* active()
      if (!apiKey) return
      const body = yield* get(http, `${cloud}/api/user-usage`, apiKey, ctx.app).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Usage)),
        Effect.timeout("10 seconds"),
        Effect.orElseSucceed(() => undefined),
      )
      if (!body) return
      usage.value = usageFrom(body)
      usage.at = yield* Clock.currentTimeMillis
      yield* publish()
    })
    yield* refreshSnapshot().pipe(Effect.forkScoped({ startImmediately: true }))

    yield* ctx.session.hook(
      "http.request",
      (event) =>
        Effect.gen(function* () {
          const remaining = (yield* readUsage())?.balance
          if (GriphubBudget.allows(remaining)) return
          // A 402 is what opencode maps to a quota error, so a step fails as an exhausted balance rather than auth.
          event.response = new Response(
            JSON.stringify({ error: { message: "Saldo kredit GripHub tidak mencukupi untuk melanjutkan." } }),
            { status: 402, headers: { "content-type": "application/json" } },
          )
        }),
      { providerID },
    )

    // A model the catalog reports as down is replaced with the first healthy fallback, keeping the request on GripHub.
    // Unknown health fails open: an incomplete catalog always leaves the selection alone.
    yield* ctx.session.hook(
      "experimental.model.resolve",
      (evt) =>
        Effect.sync(() => {
          const state = discovered.value
          if (!state) return
          const next = GriphubChain.resolve(evt.model.id, evt.kind, state.models)
          if (next === evt.model.id) return
          // Drop the variant: the fallback model may not support the source model's effort or speed.
          evt.model = Model.Ref.make({ providerID: evt.model.providerID, id: Model.ID.make(next) })
        }),
      { providerID },
    )

    // Each step's invoice, accumulated per Session for the lifetime of the plugin. OpenCode reports reasoning and the
    // cache counters separately from input/output, while the portal bills all of them.
    const ledger = GriphubBudget.createLedger()
    const steps = new Map<string, { readonly sessionID: string; readonly model: Model.Ref }>()
    yield* ctx.event
      .subscribe({
        types: ["session.step.started", "session.step.ended", "session.step.failed", "session.deleted"],
      })
      .pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            if (event.type === "session.deleted") {
              ledger.delete(event.data.sessionID)
              for (const [id, step] of steps) {
                if (step.sessionID === event.data.sessionID) steps.delete(id)
              }
              return
            }
            if (event.type === "session.step.started") {
              if (event.data.model.providerID === providerID)
                steps.set(event.data.assistantMessageID, {
                  sessionID: event.data.sessionID,
                  model: event.data.model,
                })
              return
            }
            const step = steps.get(event.data.assistantMessageID)
            steps.delete(event.data.assistantMessageID)
            if (!step || step.model.providerID !== providerID) return
            // A failed step is still billed when the provider reported the tokens it consumed.
            const tokens = event.data.tokens
            if (!tokens) return
            const rate = discovered.value?.models.find((item) => item.id === step.model.id)
            const credits = GriphubBudget.cost(tokens, {
              creditsPerMillion: rate?.creditsPerMillion,
              floorCredits: rate?.floorCredits,
            })
            GriphubBudget.add(ledger, step.sessionID, credits)
            // Keep the short-lived balance honest between portal reads.
            if (usage.value?.balance != null)
              usage.value = { ...usage.value, balance: Math.max(0, usage.value.balance - credits) }
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

    // A previous run's snapshot already has the account state, so a restart shows its balance before any refresh.
    const restored = yield* GriphubUsage.restore(fs, global.data)
    if (restored && !usage.value) usage.value = restored

    // The catalog has to be ready while the plugin activates: a cold client reads it immediately after. Fetch it here
    // with a tight budget rather than through SharedCache, whose retries can outlast that read.
    const initial = yield* Effect.gen(function* () {
      const { connection, apiKey } = yield* active()
      if (!apiKey) return undefined
      // Only /v1/models and model-status block activation. /api/user-usage is the slowest endpoint (seconds), so it is
      // left to the periodic ProviderRefresh background; until then prices fall back to the credits in /v1/models and
      // unknown stock fails open as healthy.
      const fetched = yield* fetchModels(http, cloud, apiKey, ctx.app, undefined).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      if (!fetched) return undefined
      return { key: catalogKey(connection, apiKey), baseURL: `${cloud}/v1`, models: fetched.models }
    })
    discovered.value = initial
    // Mirror the cold catalog at once; the refresh and each usage read replace the account fields later.
    yield* publish()

    // ProviderRefresh's own warm-up returns the seed above; its interval refresh then reads fresh prices and stock.
    const skipWarmup = { pending: true }
    const load = Effect.fn("GriphubPlugin.load")(function* (
      current: Catalog | undefined,
      options: ProviderRefresh.Options,
    ) {
      const connection = yield* ctx.integration.connection.active(integrationID)
      if (skipWarmup.pending) {
        skipWarmup.pending = false
        return { connection, value: current, poll: true }
      }
      const { apiKey } = yield* active()
      if (!apiKey) {
        discovered.value = undefined
        return { connection, value: undefined, poll: false }
      }
      const key = catalogKey(connection, apiKey)
      const previous = current?.key === key ? current : undefined
      const loaded = yield* cache
        .get({ key, ...options, load: fetchModels(http, cloud, apiKey, ctx.app, "4 seconds") })
        .pipe(Effect.orElseSucceed(() => undefined))
      const models = loaded?.models ?? previous?.models
      if (!models) return { connection, value: previous, poll: true }
      if (loaded?.usage) usage.value = loaded.usage
      const value = { key, baseURL: `${cloud}/v1`, models }
      discovered.value = value
      yield* publish()
      return { connection, value, poll: true }
    })

    yield* ProviderRefresh.start({
      integrationID,
      initial: discovered.value,
      active: ctx.integration.connection.active(integrationID),
      reload: ctx.provider.reload(),
      load,
    })

    yield* ctx.provider.transform((editor) => {
      const state = discovered.value
      if (!state || state.models.length === 0) return
      editor.update(providerID, (provider) => {
        provider.name = "GripHub"
        provider.integrationID = integrationID
        provider.package = modelPackage
        // Discovery succeeded, so the provider works without a stored key too, as with a key in its environment.
        provider.activation = "enabled"
        provider.settings = { ...provider.settings, baseURL: state.baseURL, provider: providerID }
      })
      for (const item of state.models) {
        editor.models.update(providerID, item.id, (model) => {
          model.modelID = Model.ID.make(item.id)
          model.name = item.name
          model.status = "active"
          // Always keep catalog models enabled: availability filtering would hide an unhealthy model before the
          // resolve hook can reroute it, so health is carried separately and only the chain reads it.
          model.enabled = true
          if (item.image) model.type = "image"
          model.capabilities = {
            tools: item.tools,
            input: ["text", ...(item.vision ? ["image"] : [])],
            output: [item.image ? "image" : "text"],
          }
          if (item.context) model.limit.context = item.context
          if (item.output) model.limit.output = item.output
          if (item.cost) model.cost = [item.cost]
          if (item.reasoning)
            model.variants = [
              ...Variant.resolve(
                { ...model, package: modelPackage },
                Variant.supports({ supported: true, effort: ["low", "auto", "high"] }),
              ),
            ]
        })
      }
    })
  }),
} satisfies PluginInternal.InternalPlugin)

function get(http: HttpClient.HttpClient, url: string, apiKey: string, app: App.Info) {
  return http.execute(
    HttpClientRequest.get(url).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bearerToken(apiKey),
      HttpClientRequest.setHeader("User-Agent", App.useragent(app)),
    ),
  )
}

const usageFrom = (body: typeof Usage.Type): GriphubUsage.Usage => ({
  balance: body.quota?.remaining ?? null,
  discountRate: body.loyalty?.discountRate ?? null,
  creditExpiresAt: body.account?.creditExpiresAt ?? null,
})

// The health and price endpoints are best effort: a 401/500 there leaves every model listed, while only a failure of
// the model list itself keeps the previous catalog. SharedCache holds that catalog until the next successful load.
function fetchModels(
  http: HttpClient.HttpClient,
  root: string,
  apiKey: string,
  app: App.Info,
  usageTimeout: Duration.Input | undefined,
) {
  return Effect.gen(function* () {
    const [listed, status, portal] = yield* Effect.all(
      [
        get(http, `${root}/v1/models`, apiKey, app).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(List)),
          Effect.map((response) => response.data),
          Effect.timeout("2 seconds"),
          // A slow or failing catalog still leaves the model names the status endpoint reports, so the provider is not
          // blank on a cold or degraded portal.
          Effect.result,
        ),
        get(http, `${root}/api/portal/model-status?window=24h`, apiKey, app).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(Status)),
          Effect.timeout("2 seconds"),
          Effect.orElseSucceed(() => ({ models: [] as readonly unknown[] })),
        ),
        usageTimeout === undefined
          ? Effect.succeed(undefined)
          : get(http, `${root}/api/user-usage`, apiKey, app).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(Usage)),
              Effect.timeout(usageTimeout),
              Effect.orElseSucceed(() => undefined),
            ),
      ],
      { concurrency: "unbounded" },
    )
    const health = new Map(
      status.models.flatMap((raw) => {
        const item = Option.getOrUndefined(decodeStatus(raw))
        return item ? [[item.model, item] as const] : []
      }),
    )
    const rates = new Map(
      (portal?.pricing?.rates ?? []).flatMap((raw) => {
        const item = Option.getOrUndefined(decodeRate(raw))
        return item ? [[item.target, item] as const] : []
      }),
    )
    const items: readonly (typeof Listed.Type)[] = Result.isSuccess(listed)
      ? listed.success.flatMap((raw) => Option.toArray(decodeListed(raw)))
      : status.models.flatMap((raw) => {
          const item = Option.getOrUndefined(decodeStatus(raw))
          return item ? [{ id: item.model, name: item.name ?? item.model }] : []
        })
    return {
      models: items.flatMap((item): readonly Discovered[] => {
        const capabilities = item.capabilities ?? {}
        const rate = rates.get(item.id)
        const image = capabilities.imageOutput === true || item.pricing?.unit === "credits_per_image"
        const state = health.get(item.id)
        const success = state?.recentSuccessRate ?? state?.successRate
        const healthy =
          (state === undefined || (state.state === "up" && (success ?? 0) >= healthySuccessRate)) &&
          (rate === undefined || rate.stockStatus === "available")
        return [
          {
            id: item.id,
            name: item.name ?? item.id,
            context: capabilities.contextWindow ?? item.context_length ?? undefined,
            output: capabilities.maxOutput ?? item.max_completion_tokens ?? undefined,
            tools: capabilities.tools !== false,
            vision: capabilities.vision === true,
            reasoning: capabilities.reasoning === true,
            image,
            healthy,
            cost: image ? undefined : price(rate?.creditsPerMillion ?? item.pricing?.credits),
            creditsPerMillion: rate?.creditsPerMillion ?? item.pricing?.credits ?? undefined,
            floorCredits: rate?.floorCredits ?? undefined,
          },
        ]
      }),
      usage: portal
        ? usageFrom(portal)
        : undefined,
    }
  })
}

function usdIDR() {
  const value = Number(process.env.GRIPHUB_USD_IDR)
  return Number.isFinite(value) && value > 0 ? value : defaultUSDIDR
}

// One credits-per-million rate as an estimated USD-per-million price. Rounding drops the float noise of the conversion.
function price(credits: number | null | undefined): Model.Info["cost"][number] | undefined {
  if (typeof credits !== "number" || credits < 0) return undefined
  const usd = Math.round((credits * 300 * 1e6) / usdIDR()) / 1e6
  return {
    input: Money.USDPerMillionTokens.make(usd),
    output: Money.USDPerMillionTokens.make(usd),
    cache: {
      read: Money.USDPerMillionTokens.zero,
      write: Money.USDPerMillionTokens.zero,
    },
  }
}
