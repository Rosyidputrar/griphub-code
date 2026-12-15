import { expect, test } from "bun:test"
import { Effect } from "effect"
import net from "node:net"
import { ServicePort } from "../src/services/service-port"

function listen(host = "127.0.0.1") {
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve, reject) => {
    const server = net.createServer()
    server.once("error", reject)
    server.listen({ host, port: 0 }, () => {
      const address = server.address()
      if (address === null || typeof address === "string") return reject(new Error("Expected an internet address"))
      resolve({
        port: address.port,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

test("a bound port is occupied and becomes free after the listener closes", async () => {
  const blocker = await listen()
  try {
    expect(await Effect.runPromise(ServicePort.isPortFree("127.0.0.1", blocker.port))).toBe(false)
  } finally {
    await blocker.close()
  }
  expect(await Effect.runPromise(ServicePort.isPortFree("127.0.0.1", blocker.port))).toBe(true)
})

test("nextFreePort finds a free port other than the occupied one", async () => {
  const blocker = await listen()
  try {
    const port = await Effect.runPromise(ServicePort.nextFreePort("127.0.0.1", blocker.port))
    expect(port).toBeDefined()
    expect(port).not.toBe(blocker.port)
    if (port === undefined) throw new Error("Expected a free port")
    expect(port).toBeGreaterThan(blocker.port)
    expect(await Effect.runPromise(ServicePort.isPortFree("127.0.0.1", port))).toBe(true)
  } finally {
    await blocker.close()
  }
})

test("nextPort never leaves the valid TCP port range", () => {
  expect(ServicePort.nextPort(65_534, 100)).toEqual([65_535])
  expect(ServicePort.nextPort(65_535, 100)).toEqual([])
  expect(ServicePort.nextPort(65_530, 3)).toEqual([65_531, 65_532, 65_533])
  expect(ServicePort.nextPort(4_000, 0)).toEqual([])
})

test("chooseManagedPort leaves a free port alone", async () => {
  const probe = await listen()
  const free = probe.port
  await probe.close()
  const choice = await Effect.runPromise(ServicePort.chooseManagedPort({ port: free }))
  expect(choice).toEqual({ action: "keep", host: "127.0.0.1", port: free })
})

test("chooseManagedPort moves off a busy port and reports exhaustion", async () => {
  const blocker = await listen()
  try {
    const choice = await Effect.runPromise(ServicePort.chooseManagedPort({ port: blocker.port }))
    expect(choice.action).toBe("move")
    if (choice.action !== "move") throw new Error("Expected a move")
    expect(choice.from).toBe(blocker.port)
    expect(choice.port).toBeGreaterThan(blocker.port)
    expect(await Effect.runPromise(ServicePort.isPortFree(choice.host, choice.port))).toBe(true)

    const exhausted = await Effect.runPromise(ServicePort.chooseManagedPort({ port: blocker.port }, 0))
    expect(exhausted).toEqual({ action: "unavailable", host: "127.0.0.1", from: blocker.port })
  } finally {
    await blocker.close()
  }
})
