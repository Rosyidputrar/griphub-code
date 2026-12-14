import { expect, test } from "bun:test"
import { permissionSemanticLabel } from "../../../src/routes/session/permission"

test("uses the permission action when a surface has no display title", () => {
  expect(permissionSemanticLabel("shell")).toBe("Izin diperlukan: shell")
  expect(permissionSemanticLabel("edit", "Edit fixture.txt")).toBe("Izin diperlukan: Edit fixture.txt")
})
