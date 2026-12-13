import { describe, expect, test } from "bun:test"
import { releaseBin } from "../script/pack"

describe("release manifest bin", () => {
  test("aliases griphub to the same executable", () => {
    const bin = releaseBin("opencode", "opencode2")

    expect(bin).toEqual({
      opencode: "./bin/opencode.exe",
      opencode2: "./bin/opencode.exe",
      griphub: "./bin/opencode.exe",
    })
  })

  test("keeps the primary command first so postinstall installs it", () => {
    expect(Object.keys(releaseBin("opencode", "opencode2"))).toEqual(["opencode", "opencode2", "griphub"])
  })

  test("omits the legacy alias when there is none", () => {
    expect(Object.keys(releaseBin("opencode2-node"))).toEqual(["opencode2-node", "griphub"])
  })
})
