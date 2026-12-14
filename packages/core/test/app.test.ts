import { expect, test } from "bun:test"
import { App } from "@opencode/core/app"

test("defaults to the griphub app name", () => {
  expect(App.make().name).toBe("griphub")
})

test("formats app metadata as a user agent", () => {
  expect(App.useragent(App.make({ name: "sdk", version: "1.2.3", channel: "beta" }))).toBe("griphub/beta/1.2.3/sdk")
})
