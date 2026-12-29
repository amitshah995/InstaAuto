// Real-SQL checks for Celra Creators (lib/creators/store.ts) on a throwaway Postgres with migration 70 applied.
// Skipped unless QA_PG_HOST is set (same convention as tests/qa-agent-store-pg.test.ts). The users table must exist.
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { createCreatorsStore } from "../lib/creators/store.ts"
import { sanitizeCampaign, sanitizeProfile } from "../lib/creators/model.ts"

const host = process.env.QA_PG_HOST
const skip = host ? false : "set QA_PG_HOST (and QA_PG_PORT) to run the real-SQL tests"

test("creators store on real Postgres: scoping, state changes, payouts and clicks", { skip }, async () => {
  const require = createRequire(import.meta.url)
  const { Pool } = require("pg")
  const pool = new Pool({ host, port: Number(process.env.QA_PG_PORT || 5432), user: process.env.QA_PG_USER || "postgres", database: process.env.QA_PG_DB || "postgres" })
  const q = async (text: string, values: any[] = []) => (await pool.query(text, values)).rows
  const s = createCreatorsStore(q as any)
  const BRAND = 920001, OTHER_BRAND = 920002, CREATOR = 920003, CREATOR2 = 920004
  try {
    await q(`DELETE FROM creator_campaigns WHERE brand_user_id IN ($1,$2)`, [BRAND, OTHER_BRAND])
    await q(`DELETE FROM creator_profiles WHERE user_id IN ($1,$2)`, [CREATOR, CREATOR2])
    for (const id of [BRAND, OTHER_BRAND, CREATOR, CREATOR2]) await q(`INSERT INTO users (id) VALUES ($1) ON CONFLICT DO NOTHING`, [id])

    // profiles: UPI keep / replace / clear
    const prof = sanitizeProfile({ niches: ["beauty"], city: "Pune", rateReel: "2,500" })
    assert.ok(prof.ok)
    if (!prof.ok) return
    await s.upsertProfile(CREATOR, prof.value, "enc:upi1", { username: "riya", pictureUrl: null })
    assert.equal((await s.getProfile(CREATOR))?.hasUpi, true)
    await s.upsertProfile(CREATOR, prof.value, undefined, { username: "riya", pictureUrl: null })
    assert.equal((await s.getProfile(CREATOR))?.hasUpi, true, "undefined keeps the UPI id")
    await s.upsertProfile(CREATOR, prof.value, null, { username: "riya", pictureUrl: null })
    assert.equal((await s.getProfile(CREATOR))?.hasUpi, false, "null clears it")
    await s.upsertProfile(CREATOR, prof.value, "enc:upi2", { username: "riya", pictureUrl: null })
    assert.equal((await s.getProfile(CREATOR))?.ratePostPaise, null)
    assert.equal((await s.getProfile(CREATOR))?.rateReelPaise, 250000)

    // directory hides creators who have not accepted the terms
    assert.equal((await s.listCreators({ niche: "beauty" })).filter((c) => c.userId === String(CREATOR)).length, 0)
    await s.acceptTerms(CREATOR)
    await s.updateStats(CREATOR, { followers: 12000, mediaCount: 40, avgLikes: 500, avgComments: 20, engagementPct: 4.33, reelsSharePct: 60, postsPerWeek: 3 }, { username: "riya", pictureUrl: null })
    const listed = await s.listCreators({ niche: "beauty", city: "pune", minFollowers: 10000 })
    assert.equal(listed.filter((c) => c.userId === String(CREATOR)).length, 1)
    assert.equal(JSON.stringify(listed).includes("enc:upi2"), false, "the UPI id never leaves through the directory")
    assert.equal((await s.listCreators({ q: "%" })).length >= 0, true)

    // campaigns are scoped to their brand
    const camp = sanitizeCampaign({ title: "Diwali glow", deliverables: { reel: 1 }, payInr: 3000, landingUrl: "https://shop.example.com/glow", requiredHashtags: ["glowup"] })
    assert.ok(camp.ok)
    if (!camp.ok) return
    const cid = await s.createCampaign(BRAND, camp.value)
    assert.equal(await s.updateCampaign(OTHER_BRAND, cid, camp.value), false)
    assert.equal(await s.getCampaignForBrand(OTHER_BRAND, cid), null)
    assert.equal(await s.getCampaignForCreator(CREATOR, cid), null, "a draft campaign is not visible to creators")
    assert.equal((await s.apply(CREATOR, cid, "hi", null, 50)).ok, false, "cannot apply to a draft")
    assert.ok(await s.setCampaignStatus(BRAND, cid, "open"))
    assert.equal((await s.listOpenCampaigns(CREATOR)).some((c) => c.id === cid), true)
    assert.equal((await s.listOpenCampaigns(BRAND)).some((c) => c.id === cid), false, "a brand does not see its own campaign as a creator")

    // apply once
    const a1 = await s.apply(CREATOR, cid, "I love this", 250000, 70)
    assert.ok(a1.ok)
    assert.equal((await s.apply(CREATOR, cid, "again", null, 70)).ok, false)
    if (!a1.ok) return
    const collab = await s.getCollab(a1.id)
    assert.equal(collab?.status, "applied")
    assert.equal(collab?.brandUserId, String(BRAND))
    assert.equal(collab?.campaign.status, "open")
    assert.equal(collab?.campaign.title, "Diwali glow")

    // invite needs a visible creator and the brand's own campaign
    assert.equal((await s.invite(OTHER_BRAND, cid, CREATOR2, 10)).ok, false)

    // state change is compare-and-set
    assert.ok(await s.transition(a1.id, "applied", "accepted", { agreedPaise: 300000, trackingCode: "abcd2345" }))
    assert.equal(await s.transition(a1.id, "applied", "accepted"), false, "a second accept does nothing")
    const list = await s.listCollabsForCampaign(BRAND, cid)
    assert.equal(list.length, 1)
    assert.equal(list[0].status, "accepted", "collab status is not overwritten by the profile status")
    assert.equal(list[0].creator.status, "active")
    assert.equal((await s.listCollabsForCampaign(OTHER_BRAND, cid)).length, 0)

    // drafts: only the creator, only in an allowed status
    assert.equal(await s.createSubmission(CREATOR2, a1.id, `${CREATOR2}/x/1.mp4`, "video", ""), null)
    const sub = await s.createSubmission(CREATOR, a1.id, `${CREATOR}/${a1.id}/a.mp4`, "video", "Glow #ad #glowup")
    assert.equal(sub?.version, 1)
    await s.confirmSubmission(sub!.id, 1234, [{ id: "disclosure", state: "good" }])
    assert.ok(await s.transition(a1.id, "accepted", "draft_submitted"))
    assert.equal((await s.latestSubmissions([a1.id]))[a1.id]?.status, "pending")

    // payouts: not before approval, never by another brand, the same UTR only once
    assert.equal((await s.recordPayout(BRAND, a1.id, { amountPaise: 300000, method: "upi", reference: "UTR1", note: "", paidOn: null })).ok, false)
    assert.equal(await s.payoutDetailsForBrand(BRAND, a1.id), null)
    await s.reviewLatestSubmission(a1.id, "approved", "Looks great")
    assert.ok(await s.transition(a1.id, "draft_submitted", "approved"))
    assert.equal((await s.payoutDetailsForBrand(OTHER_BRAND, a1.id)), null)
    assert.equal((await s.payoutDetailsForBrand(BRAND, a1.id))?.upiEnc, "enc:upi2")
    assert.equal((await s.recordPayout(OTHER_BRAND, a1.id, { amountPaise: 1, method: "upi", reference: "X", note: "", paidOn: null })).ok, false)
    assert.ok((await s.recordPayout(BRAND, a1.id, { amountPaise: 300000, method: "upi", reference: "UTR1", note: "", paidOn: "2026-12-29" })).ok)
    assert.equal((await s.recordPayout(BRAND, a1.id, { amountPaise: 300000, method: "upi", reference: "UTR1", note: "", paidOn: null })).ok, false)
    const mine = await s.payoutsForCreator(CREATOR)
    assert.equal(mine.length, 1)
    assert.equal(mine[0].paidOn, "2026-12-29")
    assert.equal(await s.confirmPayout(CREATOR2, mine[0].id), false)
    assert.ok(await s.confirmPayout(CREATOR, mine[0].id))
    assert.equal((await s.brandLibrary(BRAND)).length, 1)
    assert.equal((await s.brandLibrary(OTHER_BRAND)).length, 0)

    // tracked clicks
    const dest = await s.destinationForCode("abcd2345")
    assert.equal(dest?.landingUrl, "https://shop.example.com/glow")
    await s.addClick(dest!.collabId)
    await s.addClick(dest!.collabId)
    assert.equal((await s.getCollab(a1.id))?.clicks, 2)

    // creator view of their collaborations
    const myCollabs = await s.listCollabsForCreator(CREATOR)
    assert.equal(myCollabs[0].campaign.title, "Diwali glow")
    assert.equal(myCollabs[0].status, "approved")

    // a campaign with active collaborations cannot be deleted
    assert.equal(await s.deleteCampaign(BRAND, cid), false)
    assert.equal(await s.deleteCampaign(OTHER_BRAND, cid), false)
  } finally {
    await q(`DELETE FROM creator_campaigns WHERE brand_user_id IN ($1,$2)`, [BRAND, OTHER_BRAND]).catch(() => {})
    await q(`DELETE FROM creator_profiles WHERE user_id IN ($1,$2)`, [CREATOR, CREATOR2]).catch(() => {})
    await pool.end()
  }
})
