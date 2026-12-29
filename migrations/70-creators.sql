-- Celra Creators: creator profiles, brand campaigns, applications, drafts, tracked clicks and payout records.
-- Idempotent: safe to run more than once. Run after 62-revenue-events.sql.
--
-- Who writes these tables: lib/creators/store.ts (every query scoped by the signed-in user's id).
-- Money is integer paise (bigint). Never floats.
-- RLS is switched on with no policies: the app talks to Postgres as the table owner (DATABASE_URL), which RLS does
-- not restrict, while the public Supabase REST API (anon key) gets no access to these rows at all.

-- 1. Creator profile. One per Instagram account that signed up as a creator.
CREATE TABLE IF NOT EXISTS creator_profiles (
  user_id            bigint PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  username           text NOT NULL DEFAULT '',
  display_name       text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 80),
  bio                text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 600),
  profile_picture_url text,
  niches             text[] NOT NULL DEFAULT '{}',
  city               text NOT NULL DEFAULT '' CHECK (char_length(city) <= 60),
  languages          text[] NOT NULL DEFAULT '{}',
  content_types      text[] NOT NULL DEFAULT '{}',             -- reel, post, story, ugc (video for the brand's own use)
  rate_reel_paise    bigint CHECK (rate_reel_paise IS NULL OR rate_reel_paise BETWEEN 0 AND 100000000),
  rate_post_paise    bigint CHECK (rate_post_paise IS NULL OR rate_post_paise BETWEEN 0 AND 100000000),
  rate_story_paise   bigint CHECK (rate_story_paise IS NULL OR rate_story_paise BETWEEN 0 AND 100000000),
  rate_ugc_paise     bigint CHECK (rate_ugc_paise IS NULL OR rate_ugc_paise BETWEEN 0 AND 100000000),
  payout_upi_enc     text,                                     -- UPI id, encrypted with lib/token-crypto. Shown only to brands that owe this creator money.
  payout_name        text NOT NULL DEFAULT '' CHECK (char_length(payout_name) <= 80),
  visible            boolean NOT NULL DEFAULT true,            -- listed for brands to find and invite
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','blocked')),
  -- Stats read from the creator's OWN account with their own token (never scraped). Refreshed on demand.
  followers          integer,
  media_count        integer,
  avg_likes          integer,
  avg_comments       integer,
  engagement_pct     numeric(6,2),
  reels_share_pct    numeric(5,1),
  posts_per_week     numeric(5,1),
  stats_updated_at   timestamptz,
  terms_accepted_at  timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS creator_profiles_visible_idx ON creator_profiles (visible, status);
CREATE INDEX IF NOT EXISTS creator_profiles_niches_idx ON creator_profiles USING gin (niches);
ALTER TABLE creator_profiles ENABLE ROW LEVEL SECURITY;

-- 2. Campaign, owned by a brand account (users.id).
CREATE TABLE IF NOT EXISTS creator_campaigns (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_user_id      bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brand_name         text NOT NULL DEFAULT '' CHECK (char_length(brand_name) <= 80),
  title              text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  product            text NOT NULL DEFAULT '' CHECK (char_length(product) <= 300),
  goal               text NOT NULL DEFAULT 'awareness' CHECK (goal IN ('awareness','leads','sales','ugc')),
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  -- Deliverables per creator, for example {"reel":1,"story":2}
  deliverables       jsonb NOT NULL DEFAULT '{"reel":1}'::jsonb,
  pay_paise          bigint NOT NULL DEFAULT 0 CHECK (pay_paise BETWEEN 0 AND 100000000),  -- fixed fee per creator
  bonus_note         text NOT NULL DEFAULT '' CHECK (char_length(bonus_note) <= 300),
  product_seeding    boolean NOT NULL DEFAULT false,           -- the brand sends the product
  creators_wanted    integer NOT NULL DEFAULT 5 CHECK (creators_wanted BETWEEN 1 AND 500),
  niches             text[] NOT NULL DEFAULT '{}',
  cities             text[] NOT NULL DEFAULT '{}',
  languages          text[] NOT NULL DEFAULT '{}',
  min_followers      integer NOT NULL DEFAULT 0 CHECK (min_followers >= 0),
  max_followers      integer CHECK (max_followers IS NULL OR max_followers >= 0),
  -- Brief
  brief_summary      text NOT NULL DEFAULT '' CHECK (char_length(brief_summary) <= 2000),
  key_messages       text[] NOT NULL DEFAULT '{}',
  dos                text[] NOT NULL DEFAULT '{}',
  donts              text[] NOT NULL DEFAULT '{}',
  hooks              text[] NOT NULL DEFAULT '{}',
  required_hashtags  text[] NOT NULL DEFAULT '{}',
  required_mentions  text[] NOT NULL DEFAULT '{}',
  mood_links         text[] NOT NULL DEFAULT '{}',
  comment_keyword    text NOT NULL DEFAULT '' CHECK (char_length(comment_keyword) <= 30),
  landing_url        text NOT NULL DEFAULT '' CHECK (char_length(landing_url) <= 500),
  usage_rights       text NOT NULL DEFAULT 'organic' CHECK (usage_rights IN ('organic','paid_30','paid_90','perpetual')),
  disclosure         text NOT NULL DEFAULT '#ad' CHECK (char_length(disclosure) <= 40),
  apply_by           date,
  post_by            date,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS creator_campaigns_brand_idx ON creator_campaigns (brand_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS creator_campaigns_open_idx ON creator_campaigns (status, created_at DESC);
ALTER TABLE creator_campaigns ENABLE ROW LEVEL SECURITY;

-- 3. One row per creator per campaign: invite or application, and the collaboration that follows.
CREATE TABLE IF NOT EXISTS creator_collabs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id        uuid NOT NULL REFERENCES creator_campaigns(id) ON DELETE CASCADE,
  creator_user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status             text NOT NULL DEFAULT 'applied'
                     CHECK (status IN ('invited','applied','accepted','declined','rejected','withdrawn','draft_submitted','changes_requested','approved','posted','completed','cancelled')),
  pitch              text NOT NULL DEFAULT '' CHECK (char_length(pitch) <= 1000),
  quote_paise        bigint CHECK (quote_paise IS NULL OR quote_paise BETWEEN 0 AND 100000000),
  agreed_paise       bigint CHECK (agreed_paise IS NULL OR agreed_paise BETWEEN 0 AND 100000000),
  match_score        integer,
  tracking_code      text UNIQUE,                              -- short code for /c/<code> and the discount code
  post_url           text CHECK (post_url IS NULL OR char_length(post_url) <= 500),
  post_verified      boolean NOT NULL DEFAULT false,           -- the post was found on the creator's own account
  clicks             integer NOT NULL DEFAULT 0,
  brand_note         text NOT NULL DEFAULT '' CHECK (char_length(brand_note) <= 1000),
  terms_accepted_at  timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, creator_user_id)
);
CREATE INDEX IF NOT EXISTS creator_collabs_creator_idx ON creator_collabs (creator_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS creator_collabs_campaign_idx ON creator_collabs (campaign_id, status);
ALTER TABLE creator_collabs ENABLE ROW LEVEL SECURITY;

-- 4. Drafts the creator uploads for review (video or image + caption), with automatic checks and the brand's decision.
CREATE TABLE IF NOT EXISTS creator_submissions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collab_id          uuid NOT NULL REFERENCES creator_collabs(id) ON DELETE CASCADE,
  version            integer NOT NULL DEFAULT 1,
  media_path         text NOT NULL,                            -- path inside the creator-media bucket: <creatorId>/<collabId>/<uuid>.<ext>
  media_kind         text NOT NULL CHECK (media_kind IN ('video','image')),
  media_bytes        bigint,
  caption            text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 2200),
  checks             jsonb NOT NULL DEFAULT '[]'::jsonb,       -- automatic compliance checks (lib/creators/compliance.ts)
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('uploading','pending','approved','changes_requested','rejected')),
  review_note        text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 1000),
  reviewed_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (collab_id, version)
);
CREATE INDEX IF NOT EXISTS creator_submissions_collab_idx ON creator_submissions (collab_id, version DESC);
ALTER TABLE creator_submissions ENABLE ROW LEVEL SECURITY;

-- 5. Payout records. Money is sent outside Celra (UPI / bank); this is the record both sides see.
CREATE TABLE IF NOT EXISTS creator_payouts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collab_id          uuid NOT NULL REFERENCES creator_collabs(id) ON DELETE CASCADE,
  brand_user_id      bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  creator_user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_paise       bigint NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 100000000),
  method             text NOT NULL DEFAULT 'upi' CHECK (method IN ('upi','bank','cash','other')),
  reference          text NOT NULL DEFAULT '' CHECK (char_length(reference) <= 80),   -- UTR or transaction id
  note               text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  paid_on            date NOT NULL DEFAULT CURRENT_DATE,
  creator_confirmed_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS creator_payouts_creator_idx ON creator_payouts (creator_user_id, paid_on DESC);
CREATE INDEX IF NOT EXISTS creator_payouts_brand_idx ON creator_payouts (brand_user_id, paid_on DESC);
-- The same UTR can only be recorded once per collaboration (stops a double click from counting a payment twice).
CREATE UNIQUE INDEX IF NOT EXISTS creator_payouts_ref_uq ON creator_payouts (collab_id, reference) WHERE reference <> '';
ALTER TABLE creator_payouts ENABLE ROW LEVEL SECURITY;

-- 6. Tracked link clicks per collaboration (/c/<code>). No IP addresses are stored.
CREATE TABLE IF NOT EXISTS creator_clicks (
  id                 bigserial PRIMARY KEY,
  collab_id          uuid NOT NULL REFERENCES creator_collabs(id) ON DELETE CASCADE,
  day                date NOT NULL DEFAULT CURRENT_DATE,
  clicks             integer NOT NULL DEFAULT 0,
  UNIQUE (collab_id, day)
);
ALTER TABLE creator_clicks ENABLE ROW LEVEL SECURITY;
