import { expect, test } from "bun:test"
import { GriphubPlugin } from "@opencode/core/plugin/provider/griphub"

test("registers the griphub router plugin id", () => {
  expect(GriphubPlugin.id).toBe("griphub.provider.router")
})
