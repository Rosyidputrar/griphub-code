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
    const fast = GriphubChain.chain("glm-5.3-flashx")
    expect(fast.filter((id) => id === "glm-5.3-flashx")).toHaveLength(1)
    expect(new Set(fast).size).toBe(fast.length)
  })

  test("knows which list a model belongs to", () => {
    expect(GriphubChain.tier("glm-5.4")).toBe("primary")
    expect(GriphubChain.tier("qwen-4-max")).toBe("primary")
    expect(GriphubChain.tier("deepseek-v4.1-flash")).toBe("fast")
    expect(GriphubChain.tier("glm-5.3-flash")).toBe("fast")
    expect(GriphubChain.tier("claude-x")).toBeUndefined()
  })

  test("orders primary candidates before fast ones when the requested model is primary", () => {
    expect(GriphubChain.chain("glm-5.4")).toEqual([
      "glm-5.4",
      ...GriphubChain.primary.slice(1),
      ...GriphubChain.fast,
    ])
  })

  test("orders the other fast candidates before primary ones when the requested model is fast", () => {
    expect(GriphubChain.chain("deepseek-v4.1-flash")).toEqual(["deepseek-v4.1-flash", ...GriphubChain.fast.slice(1), ...GriphubChain.primary])
  })

  test("orders primary candidates before fast ones for an unknown model", () => {
    expect(GriphubChain.chain("claude-x")).toEqual([...GriphubChain.primary, ...GriphubChain.fast])
  })

  test("a down fast model falls through to another fast model before a primary one", () => {
    const catalog = GriphubChain.chain("deepseek-v4.1-flash").map((id) =>
      model(id, id === "glm-5.3-flashx" || id === "glm-5.4"),
    )
    expect(GriphubChain.resolve("deepseek-v4.1-flash", "primary", catalog)).toBe("glm-5.3-flashx")
  })

  test("keeps the requested fast model when no candidate is healthy", () => {
    const catalog = GriphubChain.chain("deepseek-v4.1-flash").map((id) => model(id, false))
    expect(GriphubChain.resolve("deepseek-v4.1-flash", "primary", catalog)).toBe("deepseek-v4.1-flash")
  })

  test("falls through to a primary model when no fast model is healthy", () => {
    const catalog = GriphubChain.chain("deepseek-v4.1-flash").map((id) =>
      model(id, id === "glm-5.4"),
    )
    expect(GriphubChain.resolve("deepseek-v4.1-flash", "primary", catalog)).toBe("glm-5.4")
  })
})
