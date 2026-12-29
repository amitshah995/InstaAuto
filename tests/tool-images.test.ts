// Feature images for tools are picked up from public/tools/<slug>.<ext> when present.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { toolImage } from "../lib/tools/images.ts"

test("tool image is found by slug and ignored when missing or unsafe", () => {
  const file = path.join(process.cwd(), "public", "tools", "zz-test-tool.png")
  fs.writeFileSync(file, "x")
  try {
    assert.equal(toolImage("zz-test-tool"), "/tools/zz-test-tool.png")
    assert.equal(toolImage("zz-missing-tool"), null)
    assert.equal(toolImage("../package"), null)
  } finally {
    fs.unlinkSync(file)
  }
})
