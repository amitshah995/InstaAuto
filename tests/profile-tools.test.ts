// Logic for the profile tools: username rules, bio builder, SEO checks and grid maths.
import test from "node:test"
import assert from "node:assert/strict"
import { BIO_MAX, buildBios, checkProfileSeo, checkUsername, gridCrop, gridTiles, usernameIdeas } from "../lib/tools/profile.ts"
import { TOOLS } from "../lib/tools/registry.ts"

const bad = (u: string) => checkUsername(u).checks.filter((c) => c.state === "bad").map((c) => c.id)

test("username rules", () => {
  assert.equal(checkUsername("asha.yoga").valid, true)
  assert.equal(checkUsername("@Asha_Yoga").username, "asha_yoga")
  assert.deepEqual(bad(".asha"), ["dot-edge"])
  assert.deepEqual(bad("asha."), ["dot-edge"])
  assert.ok(bad("asha..yoga").includes("dot-double"))
  assert.ok(bad("asha yoga").includes("chars"))
  assert.ok(bad("a".repeat(31)).includes("length"))
  assert.ok(bad("12345").includes("letters"))
  assert.equal(checkUsername("").valid, false)
})

test("username ideas are valid and unique", () => {
  const ideas = usernameIdeas("Asha Yoga", "pune")
  assert.ok(ideas.length >= 4)
  assert.equal(new Set(ideas).size, ideas.length)
  for (const i of ideas) assert.ok(checkUsername(i).valid, i)
  assert.ok(ideas.includes("asha.yoga"))
  assert.deepEqual(usernameIdeas(""), [])
})

test("bios use only the user's words and respect the limit flag", () => {
  const bios = buildBios({ who: "busy women", offer: "online yoga", proof: "", place: "Pune", keyword: "yoga!", lang: "en" })
  assert.ok(bios.length >= 2)
  for (const b of bios) {
    assert.ok(b.text.includes("online yoga"))
    assert.ok(b.text.includes("YOGA"))
    assert.equal(b.fits, [...b.text].length <= BIO_MAX)
    assert.ok(!/\d/.test(b.text), "no invented numbers")
  }
  assert.deepEqual(buildBios({ who: "", offer: "", lang: "en" }), [])
  assert.ok(buildBios({ who: "", offer: "योग", keyword: "YOGA", lang: "hi" })[0].text.includes("कमेंट"))
  assert.ok(buildBios({ who: "x", offer: "y".repeat(200), lang: "en" }).every((b) => !b.fits))
})

test("SEO checker finds the keyword in the right places", () => {
  const r = checkProfileSeo({ keyword: "yoga pune", name: "Asha | Yoga Teacher Pune", username: "asha.yoga", bio: "Yoga classes in Pune for beginners", caption: "Yoga in Pune: 3 morning poses\n#yoga" })
  assert.equal(r.passed, r.total)
  const miss = checkProfileSeo({ keyword: "yoga", name: "Asha", username: "asha", bio: "Hello", caption: "Morning\n#a #b #c #d #e #f" })
  const state = Object.fromEntries(miss.checks.map((c) => [c.id, c.state]))
  assert.equal(state.name, "bad")
  assert.equal(state.caption, "bad")
  assert.equal(state.hashtags, "warn")
  assert.equal(checkProfileSeo({ keyword: "", name: "", username: "", bio: "", caption: "" }).total, 0)
})

test("grid crop keeps the grid shape and post order starts bottom right", () => {
  const c = gridCrop(4000, 3000, 3, "3:4")
  assert.ok(Math.abs(c.sw / c.sh - (3 * 1080) / (3 * 1440)) < 1e-9)
  assert.ok(c.sw <= 4000 && c.sh <= 3000 && c.sx >= 0 && c.sy >= 0)
  const wide = gridCrop(6000, 1000, 1, "1:1")
  assert.ok(Math.abs(wide.sw / wide.sh - 3) < 1e-9 && wide.sh === 1000)
  const tiles = gridTiles(3)
  assert.equal(tiles.length, 9)
  assert.equal(tiles[8].postOrder, 1)
  assert.equal(tiles[0].postOrder, 9)
})

test("new tools are registered with honest copy", () => {
  for (const slug of ["instagram-grid-maker", "instagram-username-checker", "instagram-bio-generator", "reels-safe-zone-checker", "instagram-seo-checker"]) {
    const t = TOOLS.find((x) => x.slug === slug)
    assert.ok(t, slug)
    const copy = JSON.stringify(t)
    assert.ok(!/guarantee|meta[- ]approved|viral|100%/i.test(copy), `claim in ${slug}`)
  }
  assert.equal(new Set(TOOLS.map((t) => t.slug)).size, TOOLS.length)
})
