// Industry page copy: every story has a menu page, and the copy stays honest.
import test from "node:test"
import assert from "node:assert/strict"
import { MENUS } from "../lib/marketing-nav.ts"
import { INDUSTRY_STORIES } from "../lib/industry-stories.ts"

const industryPages = MENUS.find((m) => m.key === "industries")!.items.filter((i) => i.page).map((i) => i.href)

test("the five positioning industries each have a story", () => {
  for (const href of ["/industries/coaches", "/industries/ecommerce", "/industries/real-estate", "/industries/salons", "/industries/education"]) {
    assert.ok(INDUSTRY_STORIES[href], `missing story for ${href}`)
    assert.ok(industryPages.includes(href), `no menu page for ${href}`)
  }
})

test("every story belongs to a real industry page", () => {
  for (const href of Object.keys(INDUSTRY_STORIES)) assert.ok(industryPages.includes(href), `orphan story ${href}`)
})

test("story copy has no invented results, approval claims, competitor names or cold-DM promises", () => {
  for (const [href, story] of Object.entries(INDUSTRY_STORIES)) {
    const copy = JSON.stringify(story)
    assert.ok(!/guarantee|100%|\bcure\b|best results|\d+x\b|\d+% (more|increase)/i.test(copy), `result claim in ${href}`)
    assert.ok(!/meta[- ]approved|approved by meta|official meta partner/i.test(copy), `approval claim in ${href}`)
    assert.ok(!/manychat|chatfuel|linkdm|creatorflow|wishlink|fluencify|instachamp/i.test(copy), `competitor name in ${href}`)
    assert.ok(!/cold dm|message anyone|dm every follower/i.test(copy), `cold DM wording in ${href}`)
    assert.ok(story.flow.length >= 3 && story.flow.length <= 6, `flow length in ${href}`)
  }
})

test("phone numbers are only collected with consent", () => {
  for (const [href, story] of Object.entries(INDUSTRY_STORIES)) {
    const copy = JSON.stringify(story)
    if (/phone|whatsapp/i.test(copy)) assert.ok(/consent/i.test(copy), `phone or WhatsApp without consent in ${href}`)
  }
})

test("clinic and salon copy sends medical questions to a person", () => {
  assert.ok(/team|staff|person/i.test(JSON.stringify(INDUSTRY_STORIES["/industries/salons"])))
})
