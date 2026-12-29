// Celra AI Studio, pure logic: prompt checks, model ids, provider outputs, safe download hosts, AI labels, scripts.
import test from "node:test"
import assert from "node:assert/strict"
import { checkPrompt, extractOutputs, imageModel, isProviderFileUrl, monthlyLimits, queueState, videoInput, videoModel, withAiLabel } from "../lib/studio/model.ts"
import { validateScript, writeScript } from "../lib/studio/ai.ts"
import { overLimit } from "../lib/rate-limit.ts"

test("prompt checks block unsafe or infringing requests and allow normal ones", () => {
  for (const p of ["a nude model on a beach", "deepfake of my boss", "a celebrity drinking our tea", "Spider-Man holding our product", "a kid in a bikini", "gore scene with a rifle"]) {
    assert.equal(checkPrompt(p).ok, false, p)
  }
  for (const p of ["A cup of masala chai on a wooden table, morning light", "Kids bed with a blue cover in a bright room", "Hot glue gun craft for Diwali diya", "Smiling woman in her 30s holding a skincare bottle, studio light"]) {
    assert.equal(checkPrompt(p).ok, true, p)
  }
  assert.equal(checkPrompt("hi").ok, false)
})

test("model ids come from env only when valid", () => {
  assert.equal(imageModel({}), "fal-ai/nano-banana-2")
  assert.equal(imageModel({ FAL_IMAGE_MODEL: "fal-ai/flux/dev" }), "fal-ai/flux/dev")
  assert.equal(imageModel({ FAL_IMAGE_MODEL: "../../evil" }), "fal-ai/nano-banana-2")
  assert.equal(videoModel({ FAL_VIDEO_MODEL: "https://x" }), "fal-ai/wan/v2.7/image-to-video")
  assert.deepEqual(videoInput("p", "https://a/b.png", 5), { prompt: "p", image_url: "https://a/b.png", resolution: "720p", duration: 5 })
  assert.deepEqual(monthlyLimits({}), { image: 60, video: 10 })
  assert.deepEqual(monthlyLimits({ STUDIO_MONTHLY_IMAGES: "5", STUDIO_MONTHLY_VIDEOS: "-1" }), { image: 5, video: 10 })
})

test("provider outputs and download hosts", () => {
  assert.deepEqual(extractOutputs({ images: [{ url: "https://v3b.fal.media/a.png" }, { url: "http://x" }] }), [{ url: "https://v3b.fal.media/a.png", kind: "image" }])
  assert.deepEqual(extractOutputs({ video: { url: "https://v3b.fal.media/v.mp4" } }), [{ url: "https://v3b.fal.media/v.mp4", kind: "video" }])
  assert.deepEqual(extractOutputs(null), [])
  assert.ok(isProviderFileUrl("https://v3b.fal.media/files/x.png"))
  assert.ok(isProviderFileUrl("https://storage.googleapis.com/falserverless/x.png"))
  assert.equal(isProviderFileUrl("https://evil.com/x.png"), false)
  assert.equal(isProviderFileUrl("https://fal.media.evil.com/x.png"), false)
  assert.equal(isProviderFileUrl("http://v3b.fal.media/x.png"), false)
  assert.equal(queueState({ status: "COMPLETED" }), "COMPLETED")
  assert.equal(queueState({}), "UNKNOWN")
})

test("AI label is added once", () => {
  assert.equal(withAiLabel("Diwali offer"), "Diwali offer\n\nAI-generated")
  assert.equal(withAiLabel("Made with AI ✨"), "Made with AI ✨")
  assert.equal(withAiLabel(""), "AI-generated")
})

test("scripts are validated", async () => {
  assert.throws(() => validateScript({ hook: "x", beats: [] }))
  const fake = async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: JSON.stringify({ hook: "Stop scrolling", beats: [{ time: "0-3s", say: "a", show: "b" }, { time: "3-8s", say: "c", show: "d" }], caption: "Comment CHAI", hashtags: ["chai", "#tea time"], commentKeyword: "chai" }) }] }) })
  const s = await writeScript({ topic: "chai", business: "", audience: "", offer: "", seconds: 30, language: "en", keyword: "CHAI" }, { apiKey: "k", fetchImpl: fake })
  assert.equal(s.beats.length, 2)
  assert.deepEqual(s.hashtags, ["#chai", "#teatime"])
  assert.equal(s.commentKeyword, "CHAI")
})

test("rate limiter", () => {
  const k = "t" + Math.random()
  assert.equal(overLimit(k, 2, 1000, 0), false)
  assert.equal(overLimit(k, 2, 1000, 1), false)
  assert.equal(overLimit(k, 2, 1000, 2), true)
  assert.equal(overLimit(k, 2, 1000, 5000), false)
})
