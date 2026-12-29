/**
 * Database access for Celra Creators (tables from migrations/70-creators.sql).
 * The query function is injected so tests can check scoping without a database (tests/creators.test.ts).
 *
 * Scoping rules:
 *  - Brand methods take brandId and only touch campaigns where brand_user_id = brandId.
 *  - Creator methods take creatorId and only touch rows where creator_user_id = creatorId.
 *  - The encrypted UPI id is returned only by payoutDetailsForBrand(), and only for a collaboration of this brand
 *    whose status is payable (approved / posted / completed).
 */
import type { CampaignInput, CollabStatus, ProfileInput } from "./model.ts"
import type { CreatorStats } from "./scoring.ts"

export type QueryFn = <T = any>(text: string, values?: any[]) => Promise<T[]>

const num = (v: any): number | null => (v === null || v === undefined ? null : Number(v))

export interface CreatorProfile {
  userId: string; username: string; displayName: string; bio: string; profilePictureUrl: string | null
  niches: string[]; city: string; languages: string[]; contentTypes: string[]
  rateReelPaise: number | null; ratePostPaise: number | null; rateStoryPaise: number | null; rateUgcPaise: number | null
  hasUpi: boolean; payoutName: string; visible: boolean; status: string
  followers: number | null; mediaCount: number | null; avgLikes: number | null; avgComments: number | null
  engagementPct: number | null; reelsSharePct: number | null; postsPerWeek: number | null
  statsUpdatedAt: string | null; termsAcceptedAt: string | null
}
const PROFILE_COLS = `user_id, username, display_name, bio, profile_picture_url, niches, city, languages, content_types,
  rate_reel_paise, rate_post_paise, rate_story_paise, rate_ugc_paise, (payout_upi_enc IS NOT NULL) AS has_upi, payout_name,
  visible, status, followers, media_count, avg_likes, avg_comments, engagement_pct, reels_share_pct, posts_per_week,
  stats_updated_at, terms_accepted_at`
export const rowToProfile = (r: any): CreatorProfile => ({
  userId: String(r.user_id), username: r.username ?? "", displayName: r.display_name ?? "", bio: r.bio ?? "",
  profilePictureUrl: r.profile_picture_url ?? null, niches: r.niches ?? [], city: r.city ?? "", languages: r.languages ?? [],
  contentTypes: r.content_types ?? [], rateReelPaise: num(r.rate_reel_paise), ratePostPaise: num(r.rate_post_paise),
  rateStoryPaise: num(r.rate_story_paise), rateUgcPaise: num(r.rate_ugc_paise), hasUpi: !!r.has_upi, payoutName: r.payout_name ?? "",
  visible: r.visible !== false, status: r.status ?? "active", followers: num(r.followers), mediaCount: num(r.media_count),
  avgLikes: num(r.avg_likes), avgComments: num(r.avg_comments), engagementPct: num(r.engagement_pct),
  reelsSharePct: num(r.reels_share_pct), postsPerWeek: num(r.posts_per_week),
  statsUpdatedAt: r.stats_updated_at ? new Date(r.stats_updated_at).toISOString() : null,
  termsAcceptedAt: r.terms_accepted_at ? new Date(r.terms_accepted_at).toISOString() : null,
})

/** Profile columns under alias p for joins with creator_collabs (status renamed to p_status). */
const P_COLS = `p.user_id, p.username, p.display_name, p.bio, p.profile_picture_url, p.niches AS niches, p.city, p.languages AS languages,
  p.content_types, p.rate_reel_paise, p.rate_post_paise, p.rate_story_paise, p.rate_ugc_paise, (p.payout_upi_enc IS NOT NULL) AS has_upi,
  p.payout_name, p.visible, p.status AS p_status, p.followers, p.media_count, p.avg_likes, p.avg_comments, p.engagement_pct,
  p.reels_share_pct, p.posts_per_week, p.stats_updated_at, p.terms_accepted_at`

export interface Campaign extends CampaignInput {
  id: string; brandUserId: string; status: "draft" | "open" | "closed"; createdAt: string
}
const CAMPAIGN_COLS = `id, brand_user_id, brand_name, title, product, goal, status, deliverables, pay_paise, bonus_note, product_seeding,
  creators_wanted, niches, cities, languages, min_followers, max_followers, brief_summary, key_messages, dos, donts, hooks,
  required_hashtags, required_mentions, mood_links, comment_keyword, landing_url, usage_rights, disclosure,
  to_char(apply_by, 'YYYY-MM-DD') AS apply_by, to_char(post_by, 'YYYY-MM-DD') AS post_by, created_at`
export const rowToCampaign = (r: any): Campaign => ({
  id: String(r.id), brandUserId: String(r.brand_user_id), brandName: r.brand_name ?? "", title: r.title, product: r.product ?? "",
  goal: r.goal, status: r.status, deliverables: r.deliverables ?? {}, payPaise: Number(r.pay_paise) || 0, bonusNote: r.bonus_note ?? "",
  productSeeding: !!r.product_seeding, creatorsWanted: Number(r.creators_wanted) || 1, niches: r.niches ?? [], cities: r.cities ?? [],
  languages: r.languages ?? [], minFollowers: Number(r.min_followers) || 0, maxFollowers: num(r.max_followers),
  briefSummary: r.brief_summary ?? "", keyMessages: r.key_messages ?? [], dos: r.dos ?? [], donts: r.donts ?? [], hooks: r.hooks ?? [],
  requiredHashtags: r.required_hashtags ?? [], requiredMentions: r.required_mentions ?? [], moodLinks: r.mood_links ?? [],
  commentKeyword: r.comment_keyword ?? "", landingUrl: r.landing_url ?? "", usageRights: r.usage_rights, disclosure: r.disclosure ?? "#ad",
  applyBy: r.apply_by ?? null, postBy: r.post_by ?? null, createdAt: new Date(r.created_at).toISOString(),
})

/** Campaign columns under alias k, renamed where they clash with the collaboration columns. */
const K_COLS = `k.id AS k_id, k.brand_user_id, k.brand_name, k.title, k.product, k.goal, k.status AS k_status, k.deliverables,
  k.pay_paise, k.bonus_note, k.product_seeding, k.creators_wanted, k.niches, k.cities, k.languages, k.min_followers, k.max_followers,
  k.brief_summary, k.key_messages, k.dos, k.donts, k.hooks, k.required_hashtags, k.required_mentions, k.mood_links, k.comment_keyword,
  k.landing_url, k.usage_rights, k.disclosure, to_char(k.apply_by, 'YYYY-MM-DD') AS apply_by, to_char(k.post_by, 'YYYY-MM-DD') AS post_by,
  k.created_at AS k_created_at`
const campaignFromJoin = (r: any) => rowToCampaign({ ...r, id: r.k_id, status: r.k_status, created_at: r.k_created_at })

export interface Collab {
  id: string; campaignId: string; creatorUserId: string; status: CollabStatus; pitch: string
  quotePaise: number | null; agreedPaise: number | null; matchScore: number | null; trackingCode: string | null
  postUrl: string | null; postVerified: boolean; clicks: number; brandNote: string; updatedAt: string
}
const COLLAB_COLS = `c.id, c.campaign_id, c.creator_user_id, c.status, c.pitch, c.quote_paise, c.agreed_paise, c.match_score, c.tracking_code,
  c.post_url, c.post_verified, c.clicks, c.brand_note, c.updated_at`
export const rowToCollab = (r: any): Collab => ({
  id: String(r.id), campaignId: String(r.campaign_id), creatorUserId: String(r.creator_user_id), status: r.status, pitch: r.pitch ?? "",
  quotePaise: num(r.quote_paise), agreedPaise: num(r.agreed_paise), matchScore: num(r.match_score), trackingCode: r.tracking_code ?? null,
  postUrl: r.post_url ?? null, postVerified: !!r.post_verified, clicks: Number(r.clicks) || 0, brandNote: r.brand_note ?? "",
  updatedAt: new Date(r.updated_at).toISOString(),
})

export interface Submission {
  id: string; collabId: string; version: number; mediaPath: string; mediaKind: "video" | "image"; caption: string
  checks: any[]; status: string; reviewNote: string; createdAt: string
}
const rowToSubmission = (r: any): Submission => ({
  id: String(r.id), collabId: String(r.collab_id), version: Number(r.version), mediaPath: r.media_path, mediaKind: r.media_kind,
  caption: r.caption ?? "", checks: Array.isArray(r.checks) ? r.checks : [], status: r.status, reviewNote: r.review_note ?? "",
  createdAt: new Date(r.created_at).toISOString(),
})

export interface Payout {
  id: string; collabId: string; amountPaise: number; method: string; reference: string; note: string; paidOn: string
  creatorConfirmedAt: string | null; campaignTitle?: string; brandName?: string; creatorUsername?: string
}
const rowToPayout = (r: any): Payout => ({
  id: String(r.id), collabId: String(r.collab_id), amountPaise: Number(r.amount_paise), method: r.method, reference: r.reference ?? "",
  note: r.note ?? "", paidOn: r.paid_on, creatorConfirmedAt: r.creator_confirmed_at ? new Date(r.creator_confirmed_at).toISOString() : null,
  campaignTitle: r.title ?? undefined, brandName: r.brand_name ?? undefined, creatorUsername: r.username ?? undefined,
})

export interface CreatorFilters { niche?: string; city?: string; minFollowers?: number; maxFollowers?: number; q?: string; limit?: number; offset?: number }

export function createCreatorsStore(q: QueryFn) {
  return {
    // ------------------------------------------------------------ profiles
    async getProfile(userId: string | number): Promise<CreatorProfile | null> {
      const rows = await q(`SELECT ${PROFILE_COLS} FROM creator_profiles WHERE user_id = $1`, [userId])
      return rows[0] ? rowToProfile(rows[0]) : null
    },

    /** upiEnc: undefined keeps the saved value, null removes it, a string replaces it. */
    async upsertProfile(userId: string | number, p: ProfileInput, upiEnc: string | null | undefined, ig: { username: string; pictureUrl: string | null }) {
      await q(
        `INSERT INTO creator_profiles (user_id, username, display_name, bio, profile_picture_url, niches, city, languages, content_types,
           rate_reel_paise, rate_post_paise, rate_story_paise, rate_ugc_paise, payout_upi_enc, payout_name, visible)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (user_id) DO UPDATE SET username = EXCLUDED.username, display_name = EXCLUDED.display_name, bio = EXCLUDED.bio,
           profile_picture_url = COALESCE(EXCLUDED.profile_picture_url, creator_profiles.profile_picture_url),
           niches = EXCLUDED.niches, city = EXCLUDED.city, languages = EXCLUDED.languages, content_types = EXCLUDED.content_types,
           rate_reel_paise = EXCLUDED.rate_reel_paise, rate_post_paise = EXCLUDED.rate_post_paise, rate_story_paise = EXCLUDED.rate_story_paise,
           rate_ugc_paise = EXCLUDED.rate_ugc_paise,
           payout_upi_enc = CASE WHEN $17::boolean THEN EXCLUDED.payout_upi_enc ELSE creator_profiles.payout_upi_enc END,
           payout_name = EXCLUDED.payout_name, visible = EXCLUDED.visible, updated_at = now()`,
        [userId, ig.username, p.displayName, p.bio, ig.pictureUrl, p.niches, p.city, p.languages, p.contentTypes,
          p.rateReelPaise, p.ratePostPaise, p.rateStoryPaise, p.rateUgcPaise, upiEnc ?? null, p.payoutName, p.visible, upiEnc !== undefined],
      )
    },

    async updateStats(userId: string | number, s: CreatorStats, ig: { username: string; pictureUrl: string | null }) {
      await q(
        `UPDATE creator_profiles SET followers = $2, media_count = $3, avg_likes = $4, avg_comments = $5, engagement_pct = $6,
           reels_share_pct = $7, posts_per_week = $8, username = $9, profile_picture_url = COALESCE($10, profile_picture_url),
           stats_updated_at = now(), updated_at = now()
         WHERE user_id = $1`,
        [userId, s.followers, s.mediaCount, s.avgLikes, s.avgComments, s.engagementPct, s.reelsSharePct, s.postsPerWeek, ig.username, ig.pictureUrl],
      )
    },

    async acceptTerms(userId: string | number) {
      await q(`UPDATE creator_profiles SET terms_accepted_at = COALESCE(terms_accepted_at, now()) WHERE user_id = $1`, [userId])
    },

    /** Creators listed for brands. Never returns the UPI id. */
    async listCreators(f: CreatorFilters = {}): Promise<CreatorProfile[]> {
      const rows = await q(
        `SELECT ${PROFILE_COLS} FROM creator_profiles
          WHERE visible = TRUE AND status = 'active' AND terms_accepted_at IS NOT NULL
            AND ($1::text IS NULL OR $1 = ANY(niches))
            AND ($2::text IS NULL OR lower(city) = lower($2))
            AND ($3::int IS NULL OR followers >= $3)
            AND ($4::int IS NULL OR followers <= $4)
            AND ($5::text IS NULL OR username ILIKE '%' || $5 || '%' OR display_name ILIKE '%' || $5 || '%')
          ORDER BY stats_updated_at DESC NULLS LAST, followers DESC NULLS LAST
          LIMIT $6 OFFSET $7`,
        [f.niche || null, f.city || null, f.minFollowers ?? null, f.maxFollowers ?? null, f.q ? f.q.replace(/[%_\\]/g, "") : null,
          Math.min(100, f.limit ?? 50), Math.max(0, f.offset ?? 0)],
      )
      return rows.map(rowToProfile)
    },

    // ------------------------------------------------------------ campaigns (brand)
    async createCampaign(brandId: string | number, c: CampaignInput): Promise<string> {
      const rows = await q<{ id: string }>(
        `INSERT INTO creator_campaigns (brand_user_id, brand_name, title, product, goal, deliverables, pay_paise, bonus_note, product_seeding,
           creators_wanted, niches, cities, languages, min_followers, max_followers, brief_summary, key_messages, dos, donts, hooks,
           required_hashtags, required_mentions, mood_links, comment_keyword, landing_url, usage_rights, disclosure, apply_by, post_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29) RETURNING id`,
        [brandId, ...campaignValues(c)],
      )
      return String(rows[0].id)
    },

    async updateCampaign(brandId: string | number, id: string, c: CampaignInput): Promise<boolean> {
      const rows = await q(
        `UPDATE creator_campaigns SET brand_name=$3, title=$4, product=$5, goal=$6, deliverables=$7, pay_paise=$8, bonus_note=$9,
           product_seeding=$10, creators_wanted=$11, niches=$12, cities=$13, languages=$14, min_followers=$15, max_followers=$16,
           brief_summary=$17, key_messages=$18, dos=$19, donts=$20, hooks=$21, required_hashtags=$22, required_mentions=$23,
           mood_links=$24, comment_keyword=$25, landing_url=$26, usage_rights=$27, disclosure=$28, apply_by=$29, post_by=$30, updated_at=now()
         WHERE brand_user_id = $1 AND id = $2 RETURNING id`,
        [brandId, id, ...campaignValues(c)],
      )
      return rows.length > 0
    },

    async setCampaignStatus(brandId: string | number, id: string, status: "draft" | "open" | "closed"): Promise<boolean> {
      const rows = await q(`UPDATE creator_campaigns SET status = $3, updated_at = now() WHERE brand_user_id = $1 AND id = $2 RETURNING id`, [brandId, id, status])
      return rows.length > 0
    },

    /** Deletes a campaign only while nobody has joined it. */
    async deleteCampaign(brandId: string | number, id: string): Promise<boolean> {
      const rows = await q(
        `DELETE FROM creator_campaigns WHERE brand_user_id = $1 AND id = $2
           AND NOT EXISTS (SELECT 1 FROM creator_collabs WHERE campaign_id = $2 AND status NOT IN ('invited','declined','rejected','withdrawn'))
         RETURNING id`,
        [brandId, id],
      )
      return rows.length > 0
    },

    async getCampaignForBrand(brandId: string | number, id: string): Promise<Campaign | null> {
      const rows = await q(`SELECT ${CAMPAIGN_COLS} FROM creator_campaigns WHERE brand_user_id = $1 AND id = $2`, [brandId, id])
      return rows[0] ? rowToCampaign(rows[0]) : null
    },

    async listBrandCampaigns(brandId: string | number): Promise<(Campaign & { counts: Record<string, number> })[]> {
      const rows = await q(
        `SELECT ${CAMPAIGN_COLS},
           (SELECT COALESCE(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) AS n FROM creator_collabs WHERE campaign_id = creator_campaigns.id GROUP BY status) s) AS counts
         FROM creator_campaigns WHERE brand_user_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [brandId],
      )
      return rows.map((r) => ({ ...rowToCampaign(r), counts: r.counts ?? {} }))
    },

    // ------------------------------------------------------------ campaigns (creator view)
    /** Open campaigns, newest first, with this creator's own collaboration status if any. */
    async listOpenCampaigns(creatorId: string | number): Promise<(Campaign & { myStatus: CollabStatus | null })[]> {
      const rows = await q(
        `SELECT ${CAMPAIGN_COLS}, (SELECT status FROM creator_collabs x WHERE x.campaign_id = creator_campaigns.id AND x.creator_user_id = $1) AS my_status
           FROM creator_campaigns
          WHERE status = 'open' AND brand_user_id <> $1 AND (apply_by IS NULL OR apply_by >= CURRENT_DATE)
          ORDER BY created_at DESC LIMIT 100`,
        [creatorId],
      )
      return rows.map((r) => ({ ...rowToCampaign(r), myStatus: r.my_status ?? null }))
    },

    /** A campaign the creator may see: open, or one they already have a collaboration on. */
    async getCampaignForCreator(creatorId: string | number, id: string): Promise<Campaign | null> {
      const rows = await q(
        `SELECT ${CAMPAIGN_COLS} FROM creator_campaigns
          WHERE id = $2 AND (status = 'open' OR EXISTS (SELECT 1 FROM creator_collabs x WHERE x.campaign_id = $2 AND x.creator_user_id = $1))`,
        [creatorId, id],
      )
      return rows[0] ? rowToCampaign(rows[0]) : null
    },

    // ------------------------------------------------------------ collaborations
    async apply(creatorId: string | number, campaignId: string, pitch: string, quotePaise: number | null, score: number | null): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
      const rows = await q<{ id: string }>(
        `INSERT INTO creator_collabs (campaign_id, creator_user_id, status, pitch, quote_paise, match_score, terms_accepted_at)
         SELECT $2, $1, 'applied', $3, $4, $5, now() FROM creator_campaigns
          WHERE id = $2 AND status = 'open' AND brand_user_id <> $1
         ON CONFLICT (campaign_id, creator_user_id) DO NOTHING RETURNING id`,
        [creatorId, campaignId, pitch, quotePaise, score],
      )
      return rows[0] ? { ok: true, id: String(rows[0].id) } : { ok: false, error: "You have already applied, or this campaign is closed." }
    },

    async invite(brandId: string | number, campaignId: string, creatorId: string | number, score: number | null): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
      const rows = await q<{ id: string }>(
        `INSERT INTO creator_collabs (campaign_id, creator_user_id, status, match_score)
         SELECT c.id, p.user_id, 'invited', $4 FROM creator_campaigns c, creator_profiles p
          WHERE c.id = $2 AND c.brand_user_id = $1 AND c.status <> 'closed' AND p.user_id = $3 AND p.user_id <> $1
            AND p.visible = TRUE AND p.status = 'active'
            AND (SELECT count(*) FROM creator_collabs WHERE campaign_id = $2 AND status = 'invited') < GREATEST(20, c.creators_wanted * 5)
         ON CONFLICT (campaign_id, creator_user_id) DO NOTHING RETURNING id`,
        [brandId, campaignId, creatorId, score],
      )
      return rows[0] ? { ok: true, id: String(rows[0].id) } : { ok: false, error: "Could not invite this creator. They may already be on this campaign, or the invite limit is reached." }
    },

    /** The collaboration plus who owns each side. The caller decides if the session user is the brand or the creator. */
    async getCollab(id: string): Promise<(Collab & { brandUserId: string; campaign: Campaign }) | null> {
      const rows = await q(`SELECT ${COLLAB_COLS}, ${K_COLS} FROM creator_collabs c JOIN creator_campaigns k ON k.id = c.campaign_id WHERE c.id = $1`, [id])
      const r = rows[0]
      if (!r) return null
      return { ...rowToCollab(r), brandUserId: String(r.brand_user_id), campaign: campaignFromJoin(r) }
    },

    async listCollabsForCampaign(brandId: string | number, campaignId: string): Promise<(Collab & { creator: CreatorProfile })[]> {
      const rows = await q(
        `SELECT ${COLLAB_COLS}, ${P_COLS}
           FROM creator_collabs c JOIN creator_campaigns k ON k.id = c.campaign_id JOIN creator_profiles p ON p.user_id = c.creator_user_id
          WHERE k.brand_user_id = $1 AND c.campaign_id = $2
          ORDER BY CASE c.status WHEN 'draft_submitted' THEN 0 WHEN 'applied' THEN 1 WHEN 'posted' THEN 2 ELSE 3 END, c.updated_at DESC
          LIMIT 500`,
        [brandId, campaignId],
      )
      return rows.map((r) => ({ ...rowToCollab(r), creator: rowToProfile({ ...r, status: r.p_status }) }))
    },

    async listCollabsForCreator(creatorId: string | number): Promise<(Collab & { campaign: Campaign })[]> {
      const rows = await q(
        `SELECT ${COLLAB_COLS}, ${K_COLS}
           FROM creator_collabs c JOIN creator_campaigns k ON k.id = c.campaign_id
          WHERE c.creator_user_id = $1 ORDER BY c.updated_at DESC LIMIT 200`,
        [creatorId],
      )
      return rows.map((r) => ({ ...rowToCollab(r), campaign: campaignFromJoin(r) }))
    },

    /** Moves a collaboration only if it is still in the status the caller read (no double transitions). */
    async transition(id: string, from: CollabStatus, to: CollabStatus, patch: { agreedPaise?: number | null; trackingCode?: string; brandNote?: string; postUrl?: string; postVerified?: boolean } = {}): Promise<boolean> {
      const rows = await q(
        `UPDATE creator_collabs SET status = $3,
           agreed_paise = COALESCE($4, agreed_paise), tracking_code = COALESCE(tracking_code, $5), brand_note = COALESCE($6, brand_note),
           post_url = COALESCE($7, post_url), post_verified = COALESCE($8, post_verified), updated_at = now()
         WHERE id = $1 AND status = $2 RETURNING id`,
        [id, from, to, patch.agreedPaise ?? null, patch.trackingCode ?? null, patch.brandNote ?? null, patch.postUrl ?? null, patch.postVerified ?? null],
      )
      return rows.length > 0
    },

    // ------------------------------------------------------------ drafts
    async createSubmission(creatorId: string | number, collabId: string, path: string, kind: "video" | "image", caption: string): Promise<{ id: string; version: number } | null> {
      const rows = await q<{ id: string; version: number }>(
        `INSERT INTO creator_submissions (collab_id, version, media_path, media_kind, caption, status)
         SELECT c.id, COALESCE((SELECT max(version) FROM creator_submissions WHERE collab_id = c.id), 0) + 1, $3, $4, $5, 'uploading'
           FROM creator_collabs c WHERE c.id = $2 AND c.creator_user_id = $1 AND c.status IN ('accepted','changes_requested')
         RETURNING id, version`,
        [creatorId, collabId, path, kind, caption],
      )
      return rows[0] ? { id: String(rows[0].id), version: Number(rows[0].version) } : null
    },

    async getSubmissionForCreator(creatorId: string | number, submissionId: string): Promise<Submission | null> {
      const rows = await q(
        `SELECT s.* FROM creator_submissions s JOIN creator_collabs c ON c.id = s.collab_id WHERE s.id = $2 AND c.creator_user_id = $1`,
        [creatorId, submissionId],
      )
      return rows[0] ? rowToSubmission(rows[0]) : null
    },

    async confirmSubmission(submissionId: string, bytes: number, checks: unknown[]) {
      await q(`UPDATE creator_submissions SET status = 'pending', media_bytes = $2, checks = $3 WHERE id = $1 AND status = 'uploading'`, [submissionId, bytes, JSON.stringify(checks)])
    },

    async latestSubmissions(collabIds: string[]): Promise<Record<string, Submission>> {
      if (collabIds.length === 0) return {}
      const rows = await q(
        `SELECT DISTINCT ON (collab_id) * FROM creator_submissions WHERE collab_id = ANY($1::uuid[]) AND status <> 'uploading' ORDER BY collab_id, version DESC`,
        [collabIds],
      )
      return Object.fromEntries(rows.map((r) => [String(r.collab_id), rowToSubmission(r)]))
    },

    async reviewLatestSubmission(collabId: string, status: "approved" | "changes_requested", note: string) {
      await q(
        `UPDATE creator_submissions SET status = $2, review_note = $3, reviewed_at = now()
          WHERE id = (SELECT id FROM creator_submissions WHERE collab_id = $1 AND status = 'pending' ORDER BY version DESC LIMIT 1)`,
        [collabId, status, note],
      )
    },

    /** Approved drafts of this brand, for the content library. */
    async brandLibrary(brandId: string | number): Promise<(Submission & { campaignTitle: string; creatorUsername: string; usageRights: string })[]> {
      const rows = await q(
        `SELECT s.*, k.title AS campaign_title, k.usage_rights, p.username AS creator_username
           FROM creator_submissions s JOIN creator_collabs c ON c.id = s.collab_id JOIN creator_campaigns k ON k.id = c.campaign_id
           JOIN creator_profiles p ON p.user_id = c.creator_user_id
          WHERE k.brand_user_id = $1 AND s.status = 'approved' ORDER BY s.reviewed_at DESC NULLS LAST LIMIT 200`,
        [brandId],
      )
      return rows.map((r) => ({ ...rowToSubmission(r), campaignTitle: r.campaign_title, creatorUsername: r.creator_username, usageRights: r.usage_rights }))
    },

    // ------------------------------------------------------------ payouts
    /** Encrypted UPI id and name, only for this brand's payable collaboration. */
    async payoutDetailsForBrand(brandId: string | number, collabId: string): Promise<{ upiEnc: string | null; payoutName: string } | null> {
      const rows = await q(
        `SELECT p.payout_upi_enc, p.payout_name FROM creator_collabs c JOIN creator_campaigns k ON k.id = c.campaign_id
           JOIN creator_profiles p ON p.user_id = c.creator_user_id
          WHERE c.id = $2 AND k.brand_user_id = $1 AND c.status IN ('approved','posted','completed')`,
        [brandId, collabId],
      )
      return rows[0] ? { upiEnc: rows[0].payout_upi_enc ?? null, payoutName: rows[0].payout_name ?? "" } : null
    },

    async recordPayout(brandId: string | number, collabId: string, p: { amountPaise: number; method: string; reference: string; note: string; paidOn: string | null }): Promise<{ ok: true } | { ok: false; error: string }> {
      try {
        const rows = await q(
          `INSERT INTO creator_payouts (collab_id, brand_user_id, creator_user_id, amount_paise, method, reference, note, paid_on)
           SELECT c.id, k.brand_user_id, c.creator_user_id, $3, $4, $5, $6, COALESCE($7::date, CURRENT_DATE)
             FROM creator_collabs c JOIN creator_campaigns k ON k.id = c.campaign_id
            WHERE c.id = $2 AND k.brand_user_id = $1 AND c.status IN ('approved','posted','completed')
           RETURNING id`,
          [brandId, collabId, p.amountPaise, p.method, p.reference, p.note, p.paidOn],
        )
        return rows.length ? { ok: true } : { ok: false, error: "Payments can be recorded once the draft is approved." }
      } catch (e) {
        if (/creator_payouts_ref_uq|duplicate key/i.test((e as Error)?.message || "")) return { ok: false, error: "This transaction reference is already recorded for this creator." }
        throw e
      }
    },

    async payoutsForCampaign(brandId: string | number, campaignId: string): Promise<Payout[]> {
      const rows = await q(
        `SELECT y.*, to_char(y.paid_on, 'YYYY-MM-DD') AS paid_on, p.username FROM creator_payouts y JOIN creator_collabs c ON c.id = y.collab_id
           JOIN creator_profiles p ON p.user_id = y.creator_user_id
          WHERE y.brand_user_id = $1 AND c.campaign_id = $2 ORDER BY y.paid_on DESC, y.created_at DESC`,
        [brandId, campaignId],
      )
      return rows.map(rowToPayout)
    },

    async payoutsForCreator(creatorId: string | number): Promise<Payout[]> {
      const rows = await q(
        `SELECT y.*, to_char(y.paid_on, 'YYYY-MM-DD') AS paid_on, k.title, k.brand_name FROM creator_payouts y
           JOIN creator_collabs c ON c.id = y.collab_id JOIN creator_campaigns k ON k.id = c.campaign_id
          WHERE y.creator_user_id = $1 ORDER BY y.paid_on DESC, y.created_at DESC LIMIT 200`,
        [creatorId],
      )
      return rows.map(rowToPayout)
    },

    async confirmPayout(creatorId: string | number, payoutId: string): Promise<boolean> {
      const rows = await q(`UPDATE creator_payouts SET creator_confirmed_at = COALESCE(creator_confirmed_at, now()) WHERE id = $2 AND creator_user_id = $1 RETURNING id`, [creatorId, payoutId])
      return rows.length > 0
    },

    // ------------------------------------------------------------ tracked clicks
    async destinationForCode(code: string): Promise<{ collabId: string; landingUrl: string; title: string } | null> {
      const rows = await q(
        `SELECT c.id, k.landing_url, k.title FROM creator_collabs c JOIN creator_campaigns k ON k.id = c.campaign_id
          WHERE c.tracking_code = $1 AND c.status IN ('accepted','draft_submitted','changes_requested','approved','posted','completed') AND k.landing_url <> ''`,
        [code],
      )
      return rows[0] ? { collabId: String(rows[0].id), landingUrl: rows[0].landing_url, title: rows[0].title } : null
    },

    async addClick(collabId: string) {
      await q(
        `WITH d AS (INSERT INTO creator_clicks (collab_id, day, clicks) VALUES ($1, CURRENT_DATE, 1)
           ON CONFLICT (collab_id, day) DO UPDATE SET clicks = creator_clicks.clicks + 1 RETURNING 1)
         UPDATE creator_collabs SET clicks = clicks + 1 WHERE id = $1`,
        [collabId],
      )
    },
  }
}

function campaignValues(c: CampaignInput): any[] {
  return [c.brandName, c.title, c.product, c.goal, JSON.stringify(c.deliverables), c.payPaise, c.bonusNote, c.productSeeding, c.creatorsWanted,
    c.niches, c.cities, c.languages, c.minFollowers, c.maxFollowers, c.briefSummary, c.keyMessages, c.dos, c.donts, c.hooks,
    c.requiredHashtags, c.requiredMentions, c.moodLinks, c.commentKeyword, c.landingUrl, c.usageRights, c.disclosure, c.applyBy, c.postBy]
}
export type CreatorsStore = ReturnType<typeof createCreatorsStore>
