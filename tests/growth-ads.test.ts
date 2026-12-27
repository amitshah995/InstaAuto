// Unit tests for Click-to-Instagram-Direct ad triggers (referral parsing, rule choice, 7-day window). Pure.
import test from "node:test"
import assert from "node:assert/strict"
import {
  AD_WINDOW_MS,
  ALL_ADS,
  adOnceScope,
  adSourceFor,
  adWindowUntil,
  extractAdReferral,
  findAdRule,
  isValidAdFilter,
  normalizeAdFilter,
  parseAdFilter,
  withinMessagingWindow,
} from "../lib/ads/referral.ts"
import { extractReferral } from "../lib/automations/referral.ts"

const ctdEvent = {
  sender: { id: "u1" },
  recipient: { id: "biz" },
  timestamp: 1_800_000_000_000,
  message: {
    mid: "m1",
    text: "Hi! Is this still available?",
    referral: { ad_id: 120211234567890, source: "ADS", type: "OPEN_THREAD", ads_context_data: { ad_title: "Winter sale", photo_url: "https://x/y.jpg" } },
  },
}

test("extractAdReferral reads Meta's documented CTD shape (ad_id may be a number, no ref)", () => {
  assert.deepEqual(extractAdReferral(ctdEvent), {
    adId: "120211234567890",
    ref: null,
    adTitle: "Winter sale",
    photoUrl: "https://x/y.jpg",
    videoUrl: null,
  })
  // Without a ref the ig.me parser ignores it, so the two features do not collide.
  assert.equal(extractReferral(ctdEvent), null)
  const withRef = { message: { referral: { ad_id: "55555", ref: "promo", source: "ads" } } }
  assert.equal(extractAdReferral(withRef)?.ref, "promo")
  assert.equal(extractReferral(withRef)?.ref, "promo")
})

test("extractAdReferral: not an ad for ig.me links, plain messages or ADS without an id", () => {
  assert.equal(extractAdReferral({ referral: { ref: "x", source: "SHORTLINK", type: "OPEN_THREAD" } }), null)
  assert.equal(extractAdReferral({ message: { text: "hi" } }), null)
  assert.equal(extractAdReferral({ message: { referral: { source: "ADS" } } }), null)
  assert.equal(extractAdReferral(null), null)
  // Accepted in postback and standalone positions too (defensive).
  assert.equal(extractAdReferral({ postback: { referral: { ad_id: "99999" } } })?.adId, "99999")
  assert.equal(extractAdReferral({ referral: { ad_id: "99999", source: "ADS" } })?.adId, "99999")
})

test("ad filters: empty / all_ads = all, comma list of numeric ids, junk refused", () => {
  assert.deepEqual(parseAdFilter(""), { all: true })
  assert.deepEqual(parseAdFilter(ALL_ADS), { all: true })
  assert.deepEqual(parseAdFilter(" 12345, 67890 ,12345"), { all: false, ids: ["12345", "67890"] })
  assert.equal(parseAdFilter("abc"), null)
  assert.equal(parseAdFilter("123"), null) // too short to be an ad id
  assert.equal(isValidAdFilter("12345,abc"), false)
  assert.equal(normalizeAdFilter(" 67890 , 12345 "), "67890,12345")
  assert.equal(normalizeAdFilter(""), ALL_ADS)
})

test("findAdRule: a rule for this ad beats 'all ads'; only DM ad rules count", () => {
  const rules = [
    { id: "kw", trigger_source: "dm", trigger_type: "keyword", trigger_value: "hi" },
    { id: "all", trigger_source: "dm", trigger_type: "ad", trigger_value: "all_ads" },
    { id: "one", trigger_source: "dm", trigger_type: "ad", trigger_value: "11111,120211234567890" },
    { id: "cmt", trigger_source: "comment", trigger_type: "ad", trigger_value: "all_ads" },
  ]
  assert.equal(findAdRule(rules, "120211234567890")?.id, "one")
  assert.equal(findAdRule(rules, "99999")?.id, "all")
  assert.equal(findAdRule(rules.filter((r) => r.id !== "all"), "99999"), null)
  assert.equal(findAdRule([], "1"), null)
})

test("7-day ad window counted from the first message; 24h otherwise", () => {
  const t = 1_800_000_000_000
  assert.equal(adWindowUntil(t), t + AD_WINDOW_MS)
  const day = 24 * 3600 * 1000
  assert.equal(withinMessagingWindow({ lastInboundMs: t, adWindowUntilMs: null, nowMs: t + day - 1 }), true)
  assert.equal(withinMessagingWindow({ lastInboundMs: t, adWindowUntilMs: null, nowMs: t + day + 1 }), false)
  assert.equal(withinMessagingWindow({ lastInboundMs: t, adWindowUntilMs: adWindowUntil(t), nowMs: t + 6 * day }), true)
  assert.equal(withinMessagingWindow({ lastInboundMs: t, adWindowUntilMs: adWindowUntil(t), nowMs: t + 7 * day }), false)
  assert.equal(withinMessagingWindow({ lastInboundMs: null, adWindowUntilMs: null, nowMs: t }), false)
})

test("labels: contact source ad:<id>, once-per-person scope per ad", () => {
  assert.equal(adSourceFor("12345"), "ad:12345")
  assert.equal(adOnceScope("12345"), "ad:12345")
})
