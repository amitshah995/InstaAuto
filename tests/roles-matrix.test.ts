// Agency mode: role matrix (lib/roles/matrix.ts), audit meta cleaning, the access decision and the route guard coverage.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import {
  ROLES, PERMISSIONS, can, assignableRoles, canManageMember, canChangeRole, effectiveTokenScopes, defaultRoleForExistingMember, permissionsOf,
} from "../lib/roles/matrix.ts"
import { cleanMeta } from "../lib/roles/audit-events.ts"
import { memberRoleOf } from "../lib/roles/member-role.ts"

test("full role matrix", () => {
  const expected: Record<string, string[]> = {
    owner: [...PERMISSIONS],
    admin: PERMISSIONS.filter((p) => p !== "billing.manage"),
    editor: ["dashboard.read", "inbox.read", "inbox.reply", "automations.write", "contacts.write", "contacts.export", "broadcasts.send", "content.write", "ai_agent.write", "tokens.create", "tokens.write_scope"],
    viewer: ["dashboard.read", "inbox.read", "tokens.create"],
    agent: ["inbox.read", "inbox.reply"],
  }
  for (const r of ROLES) for (const p of PERMISSIONS) assert.equal(can(r, p), expected[r].includes(p), `${r} ${p}`)
  assert.deepEqual(permissionsOf("viewer"), expected.viewer)
})

test("unknown roles get nothing; billing is owner-only", () => {
  for (const p of PERMISSIONS) assert.equal(can("superuser", p), false)
  assert.equal(can(null, "dashboard.read"), false)
  assert.deepEqual(ROLES.filter((r) => can(r, "billing.manage")), ["owner"])
})

test("who can manage whom", () => {
  assert.deepEqual(assignableRoles("owner"), ["admin", "editor", "viewer", "agent"])
  assert.deepEqual(assignableRoles("admin"), ["editor", "viewer", "agent"])
  assert.deepEqual(assignableRoles("editor"), [])
  assert.equal(canManageMember("owner", "admin"), true)
  assert.equal(canManageMember("admin", "admin"), false)
  assert.equal(canManageMember("admin", "viewer"), true)
  assert.equal(canManageMember("editor", "viewer"), false)
  assert.equal(canManageMember("owner", "owner"), false)
  assert.equal(canChangeRole("admin", "viewer", "editor"), true)
  assert.equal(canChangeRole("admin", "viewer", "admin"), false, "admin cannot promote to admin")
  assert.equal(canChangeRole("owner", "editor", "admin"), true)
  assert.equal(canChangeRole("owner", "editor", "owner"), false)
})

test("tokens never exceed the creator's role", () => {
  assert.deepEqual(effectiveTokenScopes("owner", ["read", "write"]), ["read", "write"])
  assert.deepEqual(effectiveTokenScopes("editor", ["read", "write"]), ["read", "write"])
  assert.deepEqual(effectiveTokenScopes("viewer", ["read", "write"]), ["read"])
  assert.deepEqual(effectiveTokenScopes("agent", ["read", "write"]), [])
  assert.deepEqual(effectiveTokenScopes("bogus", ["read"]), [])
})

test("migration default: existing members become admin", () => {
  assert.equal(defaultRoleForExistingMember(null), "admin")
  assert.equal(defaultRoleForExistingMember("viewer"), "viewer")
  assert.equal(defaultRoleForExistingMember("owner"), "admin")
  const sql = fs.readFileSync("migrations/61-team-roles-audit.sql", "utf8")
  assert.match(sql, /ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'admin'/)
  assert.ok(sql.indexOf("DEFAULT 'admin'") < sql.indexOf("SET DEFAULT 'editor'"), "backfill admin before switching the default")
})

test("memberRoleOf: owner, stored role, removed, pre-migration fallback", async () => {
  const q = (rows: any[] | Error) => (async () => { if (rows instanceof Error) throw rows; return rows }) as any
  assert.equal(await memberRoleOf(q([]), "1", "1"), "owner")
  assert.equal(await memberRoleOf(q([{ role: "viewer" }]), "1", "2"), "viewer")
  assert.equal(await memberRoleOf(q([]), "1", "2"), null)
  let n = 0
  const pre = (async () => { if (n++ === 0) throw new Error('column "role" does not exist'); return [{}] }) as any
  assert.equal(await memberRoleOf(pre, "1", "2"), "admin")
  await assert.rejects(memberRoleOf(q(new Error("connection reset")), "1", "2"))
})

test("audit meta never stores secrets or big values", () => {
  const m = cleanMeta({ name: "x".repeat(500), token: "celra_pat_abc", secret: "s", prefix: "celra_pat_Ab", nested: { a: 1 }, active: true, n: 3 })
  assert.equal((m.name as string).length, 120)
  assert.equal("token" in m, false)
  assert.equal("secret" in m, false)
  assert.equal(m.prefix, "celra_pat_Ab")
  assert.equal("nested" in m, false)
  assert.equal(m.active, true)
})

test("static: every mutating dashboard route calls requireRole (or is a documented exception)", () => {
  const list = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${d}/${e.name}`) : e.name === "route.ts" ? [`${d}/${e.name}`] : []))
  // Exceptions: external webhooks/crons/hooks (own secrets), public tools/audit funnel, session/login flows,
  // team join/switch (any signed-in person), Celra's own lead form, the MCP endpoint (token auth + scopes),
  // kb/search (read-only), and the api-tokens / team routes (their own role checks, asserted separately).
  const EXEMPT = [/\/cron\//, /\/hooks\//, /instagram\/(webhook|callback|deauthorize|delete-data|logout)/, /billing\/webhook/, /payments\/webhook\//, /\/tools\//, /\/audit\//, /team\/(join|switch)/, /api\/leads\//, /api\/mcp\//, /kb\/search/, /links\/report/]
  const missing: string[] = []
  for (const f of list("app/api")) {
    if (EXEMPT.some((r) => r.test(f))) continue
    const src = fs.readFileSync(f, "utf8")
    for (const m of src.matchAll(/export async function (POST|PUT|PATCH|DELETE)\b[\s\S]*?(?=\nexport async function|$)/g)) {
      if (!/requireRole\(/.test(m[0]) && !/leave/.test(m[0])) missing.push(`${f} ${m[1]}`)
    }
  }
  assert.deepEqual(missing, [])
})
