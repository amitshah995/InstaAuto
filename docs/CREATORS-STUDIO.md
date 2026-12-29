# Celra Creators and AI Studio: setup

## 1. Database
Run these in the Supabase SQL Editor (InstaAuto project), after migrations 32 to 62:
- `migrations/70-creators.sql`: creator profiles, campaigns, collaborations, drafts, payout records and link clicks
- `migrations/71-ai-studio.sql`: AI Studio jobs and saved scripts

Both are safe to run more than once. RLS is switched on with no policies, so the public Supabase API cannot read these rows; the app reads them as the table owner.

## 2. Environment variables (Vercel)
| Variable | Needed for | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | AI campaign briefs, Reel scripts | Already used by the hashtag generator |
| `FAL_KEY` | AI images and videos | From fal.ai, under API keys. Billed per image or second of video |
| `TOKEN_ENCRYPTION_KEY` | Encrypting creators' UPI ids | Already used for Instagram tokens. Without it the UPI id is stored as plain text |
| `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL` | Draft uploads and Studio files | Already set for PDFs and shop images |
| `STUDIO_MONTHLY_IMAGES` (optional) | Images per account per month | Default 60 |
| `STUDIO_MONTHLY_VIDEOS` (optional) | Videos per account per month | Default 10 |
| `FAL_IMAGE_MODEL`, `FAL_VIDEO_MODEL` (optional) | Switch models without code | Defaults `fal-ai/nano-banana-2` and `fal-ai/wan/v2.7/image-to-video` (720p) |
| `CREATOR_AI_MODEL` (optional) | Model for briefs and scripts | Default `claude-haiku-5-5` |

Storage buckets `creator-media` and `studio-media` are created on first upload.

## 3. How it works
- **Creators** sign up at `/creators` with the normal Instagram login, then land on `/dashboard/creator`. Stats come from their own account (followers, engagement from recent posts), never from scraping.
- **Brands** use `/dashboard/creators`: campaign + AI brief, open it or invite creators, review drafts (with automatic checks for #ad, required tags, risky claims), see posts and clicks, and record payments.
- **Payments** are sent outside Celra (UPI or bank). Celra records the amount and UTR, stops duplicate UTRs, and the creator confirms receipt. The UPI id is shown only to the brand, only after the draft is approved, and only to owners/admins.
- **Tracked links** `/c/<code>` add UTM tags and count clicks (bots and link previews are not counted, no IP stored).
- **AI Studio** `/dashboard/ai-studio`: scripts (Claude), images and picture-to-video (fal.ai). Prompts with sexual content, real people's likeness, minors in unsafe contexts, weapons or other brands' characters are refused before any money is spent. Video needs the user's own picture and a consent tick. Outputs are copied to our storage and labelled AI-generated; copying a caption adds the label.

## 4. Known limits
- Draft files sit in a public bucket under unguessable paths (same as PDFs). Anyone with the exact link can open a draft.
- A brand's link for creators is any https URL the brand enters; the redirect goes there.
- Post checks look at the creator's 30 most recent posts.
- Studio jobs finish when someone opens AI Studio (it polls while open); there is no background worker yet.
