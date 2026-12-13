import { describe, expect, test } from "bun:test"
import { releaseBin } from "../script/pack"

describe("release manifest bin", () => {
  test("gives the main package the griphub alias after the primary command and legacy alias", () => {
    const bin = releaseBin("opencode", "opencode2", { alias: true })

    expect(bin).toEqual({
      opencode: "./bin/opencode.exe",
      opencode2: "./bin/opencode.exe",
      griphub: "./bin/opencode.exe",
    })
    expect(Object.keys(bin)).toEqual(["opencode", "opencode2", "griphub"])
  })

  test("leaves the alias off the node package so it does not claim the griphub command", () => {
    const bin = releaseBin("opencode2-node")

    expect(bin).toEqual({ "opencode2-node": "./bin/opencode2-node.exe" })
    expect(Object.keys(releaseBin("opencode", "opencode2"))).toEqual(["opencode", "opencode2"])
  })
})
