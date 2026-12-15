import { Effect } from "effect"
import net from "node:net"
import { ServiceConfig } from "./service-config"

export * as ServicePort from "./service-port"

// Deciding where the managed background service listens. A configured port may belong to another
// program (another channel's service, a leftover daemon), so a busy port moves the service to the
// next free one instead of failing every CLI command with "port in use".

// A bind test tells us whether `port` is available on `host`. Only a busy port (EADDRINUSE) or a
// denied bind (EACCES) count as occupied; anything else (for example a host the machine cannot bind)
// is reported free so a different port is never chosen for a problem a different port cannot fix.
export const isPortFree = Effect.fn("cli.service-port.is-port-free")(function* (host: string, port: number) {
  return yield* Effect.callback<boolean>((resume) => {
    const server = net.createServer()
    const close = () => {
      server.removeAllListeners()
      try {
        server.close()
      } catch {
        // Not listening yet or already closed.
      }
    }
    server.once("error", (cause: NodeJS.ErrnoException) => {
      close()
      resume(Effect.succeed(cause.code !== "EADDRINUSE" && cause.code !== "EACCES"))
    })
    server.listen({ host, port, exclusive: true }, () => {
      close()
      resume(Effect.succeed(true))
    })
    return Effect.sync(close)
  })
})

// Candidate ports after `start`, bounded by the valid range and by `attempts`.
export function nextPort(start: number, attempts = 100) {
  const ports: number[] = []
  for (let offset = 1; offset <= attempts; offset++) {
    const port = start + offset
    if (port > 65_535) break
    if (port >= 1) ports.push(port)
  }
  return ports
}

export const nextFreePort = Effect.fn("cli.service-port.next-free-port")(function* (
  host: string,
  start: number,
  attempts = 100,
) {
  for (const port of nextPort(start, attempts)) {
    if (yield* isPortFree(host, port)) return port
  }
  return undefined
})

// What the managed service should do with its configured port.
export type Choice =
  | { readonly action: "keep"; readonly host: string; readonly port: number }
  | { readonly action: "move"; readonly host: string; readonly from: number; readonly port: number }
  | { readonly action: "unavailable"; readonly host: string; readonly from: number }

// Mirrors how server-process resolves a managed service address from the config file.
export const chooseManagedPort = Effect.fn("cli.service-port.choose-managed-port")(function* (
  config: ServiceConfig.Info,
  attempts = 100,
) {
  const host = config.hostname ?? "127.0.0.1"
  const desired = config.port ?? ServiceConfig.defaultPort()
  if (yield* isPortFree(host, desired)) return { action: "keep", host, port: desired } satisfies Choice
  const port = yield* nextFreePort(host, desired, attempts)
  if (port === undefined) return { action: "unavailable", host, from: desired } satisfies Choice
  return { action: "move", host, from: desired, port } satisfies Choice
})
