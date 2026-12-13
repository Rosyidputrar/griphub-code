import { describe, expect, test } from "bun:test"
import { GriphubChain } from "@opencode/core/plugin/provider/griphub-chain"

const model = (id: string, healthy?: boolean) => ({ id, healthy })

describe("griphub model chain", () => {
  test("keeps a healthy model", () => {
    expect(
      GriphubChain.resolve("glm-5.4", "primary", [model("glm-5.4", true), model("glm-5.3", true)]),
    ).toBe("glm-5.4")
  })

  test("keeps a model whose health is unknown", () => {
    expect(GriphubChain.resolve("glm-5.4", "primary", [model("glm-5.4"), model("glm-5.3", true)])).toBe("glm-5.4")
  })

  test("falls through to the first healthy model in chain order", () => {
    expect(
      GriphubChain.resolve("glm-5.4", "primary", [
        model("glm-5.4", false),
        model("kimi-k3", false),
        model("glm-5.3", true),
        model("glm-5.2", true),
      ]),
    ).toBe("glm-5.3")
  })

  test("keeps an unknown model", () => {
    expect(GriphubChain.resolve("mystery", "primary", [model("glm-5.4", true)])).toBe("mystery")
  })

  test("keeps the requested model when no candidate is healthy", () => {
    const catalog = GriphubChain.chain("glm-5.4").map((id) => model(id, false))
    expect(GriphubChain.resolve("glm-5.4", "primary", catalog)).toBe("glm-5.4")
  })

  test("does not reroute utility requests", () => {
    expect(
      GriphubChain.resolve("glm-5.4", "title", [model("glm-5.4", false), model("glm-5.3", true)]),
    ).toBe("glm-5.4")
    expect(
      GriphubChain.resolve("glm-5.4", "compaction", [model("glm-5.4", false), model("glm-5.3", true)]),
    ).toBe("glm-5.4")
    expect(
      GriphubChain.resolve("glm-5.4", "generate", [model("glm-5.4", false), model("glm-5.3", true)]),
    ).toBe("glm-5.4")
  })

  test("lists the requested model once when it already appears in the chain", () => {
    const ids = GriphubChain.chain("glm-5.3")
    expect(ids.filter((id) => id === "glm-5.3")).toHaveLength(1)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
