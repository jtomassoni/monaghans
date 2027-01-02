import { createHmac, timingSafeEqual } from 'crypto';
import { Prisma } from '@prisma/client';
import { Resend } from 'resend';
import { prisma } from '@/lib/prisma';
import { reviewMessage, specialScanLabel, type ParsedSpecialSource } from '@/lib/facebook-special-source';
import { interpretFacebookSpecial } from '@/lib/interpret-facebook-special';
import { FACEBOOK_PUBLIC_PAGE_KEY } from '@/lib/facebook-public-page';
import { isPageCode, pollPostText, type FacebookSpecialPollRecord, type FacebookSpecialPollResult } from '@/lib/facebook-special-poll';
import { normalizeFootballKickoff } from '@/lib/facebook-special-schedule';
import { readSpecialsPage } from '@/lib/facebook-specials-reader';
import {
  clearFacebookHistoryOlderThan,
  loadSeenFacebookPosts,
  rememberSeenFacebookPosts,
  shouldRememberFacebookOutcome,
} from '@/lib/facebook-history';
import { readImageText } from '@/lib/read-image-text';
import {
  footballGameDescription,
  footballGameTitle,
  withFootballGameTags,
} from '@/lib/football-games';
import { findNflTeam } from '@/lib/nfl-teams';
import { logActivity } from '@/lib/api-helpers';
import { resendFromAddress } from '@/lib/resend-from';
import {
  getCompanyTimezone,
  getCompanyTimezoneDateString,
  parseAnyDateAsMountainTime,
  parseDateTimeLocalAsCompanyTimezone,
} from '@/lib/timezone';

const LOOKBACK_MS = 36 * 60 * 60 * 1000;
const SCAN_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const MAX_IMAGE_READS = 6;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_NOTIFY_EMAIL = 'jtomassoni@gmail.com';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface FacebookFoodSpecialImportRecord {
  id: string;
  facebookPostId: string;
  permalink: string | null;
  imageUrl: string | null;
  rawMessage: string;
  kind: string;
  title: string;
  description: string | null;
  priceNotes: string | null;
  postedAt: Date;
  status: string;
  specialId: string | null;
  notifiedAt: Date | null;
}

export function foodSpecialNotifyEmails(): string[] {
  const raw = process.env.FOOD_SPECIAL_NOTIFY_EMAIL?.trim() || DEFAULT_NOTIFY_EMAIL;
  const seen = new Set<string>();
  const emails: string[] = [];
  for (const part of raw.split(',')) {
    const email = part.trim().toLowerCase();
    if (!EMAIL_RE.test(email) || seen.has(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  return emails;
}

export function signFoodSpecialImport(id: string): string {
  const secret = requireSecret();
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = `${id}~${exp}`;
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}~${sig}`;
}

export function verifyFoodSpecialImportToken(token: string): { id: string } | null {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  const parts = token.split('~');
  if (parts.length !== 3) return null;
  const [id, expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!id || !sig || !Number.isFinite(exp) || exp < Date.now()) return null;
  const expected = createHmac('sha256', secret).update(`${id}~${exp}`).digest('base64url');
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }
  return { id };
}

export async function loadFoodSpecialImport(token: string): Promise<FacebookFoodSpecialImportRecord | null> {
  const verified = verifyFoodSpecialImportToken(token);
  if (!verified) return null;
  return prisma.facebookFoodSpecialImport.findUnique({ where: { id: verified.id } });
}

export async function pollFacebookForFoodSpecials(): Promise<{
  ok: boolean;
  reason?: string;
  summary: string;
  checked: number;
  emailed: number;
}> {
  try {
    await clearFacebookHistoryOlderThan();
  } catch (error) {
    console.error('Facebook history cleanup failed:', error);
  }
  let record: FacebookSpecialPollRecord;
  try {
    record = await checkFacebookSpecials();
  } catch (error) {
    record = {
      ok: false,
      summary: error instanceof Error ? error.message : 'The Facebook check failed.',
      checked: 0,
      emailed: 0,
      results: [],
    };
  }
  return {
    ok: record.ok,
    reason: record.ok ? undefined : record.summary,
    summary: record.summary,
    checked: record.checked,
    emailed: record.emailed,
  };
}

export async function scanFacebookSpecialsLastDay(): Promise<{
  ok: boolean;
  reason?: string;
  summary: string;
  checked: number;
  emailed: number;
}> {
  try {
    await clearFacebookHistoryOlderThan();
  } catch (error) {
    console.error('Facebook history cleanup failed:', error);
  }
  let record: FacebookSpecialPollRecord;
  try {
    record = await classifyRecentSpecials();
  } catch (error) {
    record = {
      ok: false,
      summary: `Last 24 hours scan. ${error instanceof Error ? error.message : 'The scan failed.'}`,
      checked: 0,
      emailed: 0,
      results: [],
    };
  }
  return {
    ok: record.ok,
    reason: record.ok ? undefined : record.summary,
    summary: record.summary,
    checked: record.checked,
    emailed: 0,
  };
}

async function checkFacebookSpecials(): Promise<FacebookSpecialPollRecord> {
  const pageUrl = await loadPublicPageUrl();
  if (!pageUrl) {
    return {
      ok: false,
      summary: 'Paste the public Facebook page URL on the Facebook specials page.',
      checked: 0,
      emailed: 0,
      results: [],
    };
  }

  const read = await readSpecialsPage(pageUrl, { posts: 8, stories: 4 });
  if (!read.ok) {
    return { ok: false, summary: read.reason, checked: 0, emailed: 0, results: [] };
  }

  const timezone = await getCompanyTimezone();
  const seen = new Set<string>();
  const remembered = await loadSeenFacebookPosts();
  const postIds = read.posts.map((post) => post.id).filter(Boolean);
  const [imports, published] = await Promise.all([
    postIds.length
      ? prisma.facebookFoodSpecialImport.findMany({ where: { facebookPostId: { in: postIds } } })
      : Promise.resolve([]),
    postIds.length
      ? prisma.facebookPost.findMany({ where: { postId: { in: postIds } }, select: { postId: true } })
      : Promise.resolve([]),
  ]);
  const importByPostId = new Map(imports.map((row) => [row.facebookPostId, row]));
  const publishedIds = new Set(published.map((row) => row.postId));
  let imageReads = 0;
  const results: FacebookSpecialPollResult[] = [];
  const newlySeen: string[] = [];
  let emailed = 0;

  for (const post of read.posts) {
    const text = pollPostText(post.message);
    const postedAt = post.createdTime ? new Date(post.createdTime) : new Date();
    if (Number.isNaN(postedAt.getTime())) {
      results.push({
        postId: post.id,
        excerpt: text.excerpt,
        message: '',
        permalink: post.permalink,
        outcome: 'error',
        detail: 'Facebook returned a post time that could not be read.',
      });
      continue;
    }
    if (post.createdTime && Date.now() - postedAt.getTime() > LOOKBACK_MS) {
      results.push({
        postId: post.id,
        excerpt: text.excerpt,
        message: '',
        permalink: post.permalink,
        outcome: 'too-old',
        detail: 'Older than 36 hours, so it was left alone.',
      });
      if (post.id) newlySeen.push(post.id);
      continue;
    }
    if (remembered[post.id] && !importByPostId.get(post.id)) {
      results.push({
        postId: post.id,
        excerpt: text.excerpt,
        message: '',
        permalink: post.permalink,
        outcome: 'already-seen',
        detail: 'This post was already classified.',
      });
      continue;
    }
    const check = await considerSpecial({
      timezone,
      seen,
      facebookPostId: post.id,
      permalink: post.permalink,
      imageUrl: post.imageUrl,
      caption: post.message.trim(),
      postedAt,
      imageLabel: post.imageLabel,
      existing: importByPostId.get(post.id) ?? null,
      postedByApp: publishedIds.has(post.id),
      imageReads: () => imageReads,
      useImageRead: () => {
        imageReads += 1;
      },
    });
    if (check.outcome === 'page-code') continue;
    if (check.emailed) emailed += 1;
    if (shouldRememberFacebookOutcome(check.outcome)) newlySeen.push(post.id);
    results.push({
      postId: post.id,
      excerpt: text.excerpt,
      message: '',
      permalink: post.permalink,
      outcome: check.outcome,
      detail: check.detail,
    });
  }

  await rememberSeenFacebookPosts(remembered, newlySeen);

  const sentIds = new Set(
    results.filter((result) => result.outcome === 'created' || result.outcome === 'emailed').map((result) => result.postId)
  );
  const unfinished = await prisma.facebookFoodSpecialImport.findMany({
    where: {
      OR: [{ status: 'pending' }, { status: 'applied', notifiedAt: null }],
    },
  });
  for (const row of unfinished) {
    if (sentIds.has(row.facebookPostId)) continue;
    const published = await publishImportRecord(row);
    if (!published.ok) continue;
    const sent = await deliverCreatedEmail(published.row);
    if (!sent) continue;
    emailed += 1;
    sentIds.add(row.facebookPostId);
  }

  const countLabel = results.length === 1 ? '1 post' : `${results.length} posts`;
  const createdLabel = emailed === 1 ? 'Created and emailed 1.' : `Created and emailed ${emailed}.`;
  const summary = results.length === 0
    ? 'Facebook returned no posts.'
    : `Checked ${countLabel}. ${createdLabel}`;
  return {
    ok: true,
    summary: read.storiesNote ? `${summary} ${read.storiesNote}` : summary,
    checked: results.length,
    emailed,
    results,
  };
}

async function classifyRecentSpecials(): Promise<FacebookSpecialPollRecord> {
  const pageUrl = await loadPublicPageUrl();
  if (!pageUrl) {
    return {
      ok: false,
      summary: 'Last 24 hours scan. Paste the public Facebook page URL on the Facebook specials page.',
      checked: 0,
      emailed: 0,
      results: [],
    };
  }

  const read = await readSpecialsPage(pageUrl, { posts: 25, stories: 10 });
  if (!read.ok) {
    return { ok: false, summary: `Last 24 hours scan. ${read.reason}`, checked: 0, emailed: 0, results: [] };
  }

  const timezone = await getCompanyTimezone();
  const seen = new Set<string>();
  let imageReads = 0;
  const results: FacebookSpecialPollResult[] = [];

  for (const post of read.posts) {
    const text = pollPostText(post.message);
    const postedAt = post.createdTime ? new Date(post.createdTime) : new Date();
    if (Number.isNaN(postedAt.getTime())) {
      results.push({
        postId: post.id,
        excerpt: text.excerpt,
        message: '',
        permalink: post.permalink,
        outcome: 'error',
        detail: 'Facebook returned a post time that could not be read.',
      });
      continue;
    }
    if (post.createdTime && Date.now() - postedAt.getTime() > SCAN_LOOKBACK_MS) {
      results.push({
        postId: post.id,
        excerpt: text.excerpt,
        message: '',
        permalink: post.permalink,
        outcome: 'too-old',
        detail: 'Older than 24 hours, so this scan left it out.',
      });
      continue;
    }
    const classified = await classifySpecial({
      timezone,
      seen,
      facebookPostId: post.id,
      caption: post.message.trim(),
      imageUrl: post.imageUrl,
      imageLabel: post.imageLabel,
      postedAt,
      imageReads: () => imageReads,
      useImageRead: () => {
        imageReads += 1;
      },
    });
    if (classified.outcome === 'page-code') continue;
    results.push({
      postId: post.id,
      excerpt: text.excerpt,
      message: '',
      permalink: post.permalink,
      outcome: classified.outcome,
      detail: classified.detail,
    });
  }

  const recent = results.filter((result) => result.outcome !== 'too-old' && result.outcome !== 'error');
  const food = results.filter((result) => result.outcome === 'food').length;
  const football = results.filter((result) => result.outcome === 'football').length;
  const found = [
    food ? `${food} food ${food === 1 ? 'special' : 'specials'}` : '',
    football ? `${football} football ${football === 1 ? 'game' : 'games'}` : '',
  ].filter(Boolean);
  const countLabel = recent.length === 1 ? '1 post from the last 24 hours' : `${recent.length} posts from the last 24 hours`;
  const foundLabel = found.length ? found.join(', ') : 'No food specials or football games';
  const summary = recent.length === 0
    ? 'Last 24 hours scan. No posts from the last 24 hours. This scan does not add specials or send email.'
    : `Last 24 hours scan. ${countLabel}. ${foundLabel}. This scan does not add specials or send email.`;
  return {
    ok: true,
    summary: read.storiesNote ? `${summary} ${read.storiesNote}` : summary,
    checked: recent.length,
    emailed: 0,
    results,
  };
}

async function classifySpecial(input: {
  timezone: string;
  seen: Set<string>;
  facebookPostId: string;
  caption: string;
  imageUrl: string | null;
  imageLabel: string;
  postedAt: Date;
  imageReads: () => number;
  useImageRead: () => void;
}): Promise<{ outcome: string; detail: string }> {
  if (!input.facebookPostId) {
    return { outcome: 'error', detail: 'Facebook did not include a post id.' };
  }
  if (input.seen.has(input.facebookPostId)) {
    return { outcome: 'duplicate', detail: 'This post was already in this scan.' };
  }
  input.seen.add(input.facebookPostId);
  if (!input.caption && !input.imageUrl) {
    return { outcome: 'empty', detail: 'No caption or photo.' };
  }

  const read = await understandPost({
    caption: input.caption,
    imageUrl: input.imageUrl,
    postedAt: input.postedAt,
    timezone: input.timezone,
    imageLimitDetail: 'Photo reading paused. This scan already read 6 photos.',
    imageReads: input.imageReads,
    useImageRead: input.useImageRead,
  });
  if (read.status === 'image-limit') return { outcome: 'image-limit', detail: read.detail };
  if (read.status === 'error') return { outcome: 'error', detail: read.detail };
  if (read.status === 'page-code') return { outcome: 'page-code', detail: 'Page code, not a caption.' };
  if (read.status === 'empty') return { outcome: 'empty', detail: 'No caption or photo.' };

  const parsed = read.status === 'parsed' ? read.parsed : null;
  const imageText = read.imageText;
  const fromStory = input.imageLabel.toLowerCase().includes('story');
  if (!parsed && input.imageUrl && !input.caption && !imageText) {
    return {
      outcome: 'not-a-special',
      detail: fromStory ? 'The story had no readable text.' : 'The photo had no readable text.',
    };
  }

  const label = specialScanLabel(parsed, Boolean(imageText), fromStory);
  const notes: string[] = [];
  const existing = await prisma.facebookFoodSpecialImport.findUnique({
    where: { facebookPostId: input.facebookPostId },
    select: { status: true, notifiedAt: true },
  });
  if (existing?.status === 'applied') notes.push('This post was already added.');
  else if (existing?.status === 'dismissed') notes.push('This post was skipped earlier.');
  else if (existing?.notifiedAt) notes.push('This post was already handled.');
  const postedByApp = await prisma.facebookPost.findUnique({
    where: { postId: input.facebookPostId },
    select: { id: true },
  });
  if (postedByApp) notes.push('This site published the post.');
  return {
    outcome: label.outcome,
    detail: notes.length ? `${label.detail} ${notes.join(' ')}` : label.detail,
  };
}

async function understandPost(input: {
  caption: string;
  imageUrl: string | null;
  postedAt: Date;
  timezone: string;
  imageLimitDetail: string;
  imageReads: () => number;
  useImageRead: () => void;
}): Promise<
  | { status: 'parsed'; parsed: ParsedSpecialSource; imageText: string | null }
  | { status: 'none'; imageText: string | null }
  | { status: 'error'; detail: string }
  | { status: 'image-limit'; detail: string }
  | { status: 'page-code' }
  | { status: 'empty' }
> {
  const caption = input.caption.trim();
  const usableCaption = caption && !isPageCode(caption) ? caption : '';
  if (!usableCaption && !input.imageUrl) {
    return caption ? { status: 'page-code' } : { status: 'empty' };
  }

  if (usableCaption) {
    const read = await interpretFacebookSpecial({
      text: usableCaption,
      postedAt: input.postedAt,
      timezone: input.timezone,
    });
    if (read.error) return { status: 'error', detail: read.error };
    if (read.parsed) return { status: 'parsed', parsed: read.parsed, imageText: null };
  }

  if (!input.imageUrl) return { status: 'none', imageText: null };
  if (input.imageReads() >= MAX_IMAGE_READS) {
    return { status: 'image-limit', detail: input.imageLimitDetail };
  }
  input.useImageRead();
  const imageText = await readImageText(input.imageUrl);
  if (!imageText) return { status: 'none', imageText: null };
  const read = await interpretFacebookSpecial({
    text: imageText,
    postedAt: input.postedAt,
    timezone: input.timezone,
  });
  if (read.error) return { status: 'error', detail: read.error };
  if (!read.parsed) return { status: 'none', imageText };
  return { status: 'parsed', parsed: read.parsed, imageText };
}

async function loadPublicPageUrl(): Promise<string | null> {
  const setting = await prisma.setting.findUnique({ where: { key: FACEBOOK_PUBLIC_PAGE_KEY } });
  const url = setting?.value?.trim();
  return url || null;
}

async function considerSpecial(input: {
  timezone: string;
  seen: Set<string>;
  facebookPostId: string;
  permalink: string | null;
  imageUrl: string | null;
  caption: string;
  postedAt: Date;
  imageLabel: string;
  existing: FacebookFoodSpecialImportRecord | null;
  postedByApp: boolean;
  imageReads: () => number;
  useImageRead: () => void;
}): Promise<{ emailed: boolean; outcome: string; detail: string }> {
  if (!input.facebookPostId) {
    return { emailed: false, outcome: 'error', detail: 'Facebook did not include a post id.' };
  }
  if (input.seen.has(input.facebookPostId)) {
    return { emailed: false, outcome: 'duplicate', detail: 'This post was already in this check.' };
  }
  input.seen.add(input.facebookPostId);
  if (!input.caption && !input.imageUrl) {
    return { emailed: false, outcome: 'empty', detail: 'No caption or photo.' };
  }

  const existing = input.existing;
  if (existing?.status === 'dismissed') {
    return { emailed: false, outcome: 'already-seen', detail: 'This post was skipped earlier.' };
  }
  if (existing?.status === 'applied' && existing.notifiedAt) {
    return { emailed: false, outcome: 'already-seen', detail: 'This post was already added.' };
  }
  if (existing?.status === 'applied' || existing?.status === 'pending') {
    return finishCreatedImport(existing);
  }

  if (input.postedByApp) {
    return { emailed: false, outcome: 'posted-by-site', detail: 'This site published the post, so it was skipped.' };
  }

  const read = await understandPost({
    caption: input.caption,
    imageUrl: input.imageUrl,
    postedAt: input.postedAt,
    timezone: input.timezone,
    imageLimitDetail: 'Photo reading paused until the next check. This check already read 6 photos.',
    imageReads: input.imageReads,
    useImageRead: input.useImageRead,
  });
  if (read.status === 'image-limit' || read.status === 'error') {
    return { emailed: false, outcome: read.status === 'image-limit' ? 'image-limit' : 'error', detail: read.detail };
  }
  if (read.status === 'page-code') {
    return { emailed: false, outcome: 'page-code', detail: 'Page code, not a caption.' };
  }
  if (read.status === 'empty' || read.status === 'none') {
    const source = input.imageLabel.toLowerCase().includes('story') ? 'story' : 'photo';
    const detail = read.status === 'none' && read.imageText
      ? `The ${source} was read. It was not a food special or a Broncos pot luck.`
      : input.caption
        ? 'The caption was not a food special or a Broncos pot luck.'
        : `The ${source} had no readable text.`;
    return { emailed: false, outcome: 'not-a-special', detail };
  }
  const parsed = read.parsed;
  const imageText = read.imageText;

  const football = parsed.kind === 'football' ? parsed.football : null;
  const food = parsed.kind === 'food' ? parsed.food : null;
  const row =
    existing ??
    (await createImport({
      facebookPostId: input.facebookPostId,
      permalink: input.permalink,
      imageUrl: input.imageUrl,
      rawMessage: reviewMessage({
        caption: input.caption,
        imageLabel: imageText ? input.imageLabel : null,
        imageText,
      }),
      kind: football ? 'football' : 'food',
      title: football
        ? football.opponent
          ? footballGameTitle(football.opponent)
          : 'Broncos Game'
        : food!.title,
      description: football ? football.houseMeal : food!.description,
      priceNotes: football ? football.kickoffLocal : food!.priceNotes,
      postedAt: input.postedAt,
    }));

  if (!row) {
    return { emailed: false, outcome: 'error', detail: 'The special could not be saved.' };
  }

  return finishCreatedImport(row);
}

async function finishCreatedImport(
  row: FacebookFoodSpecialImportRecord
): Promise<{ emailed: boolean; outcome: string; detail: string }> {
  const published = await publishImportRecord(row);
  if (!published.ok) {
    return { emailed: false, outcome: 'error', detail: published.error };
  }
  const kind = published.row.kind === 'football' ? 'football game' : 'food special';
  const sent = await deliverCreatedEmail(published.row);
  if (!sent) {
    return { emailed: false, outcome: 'email-failed', detail: `Created a ${kind}, but the email did not send.` };
  }
  return { emailed: true, outcome: 'created', detail: `Created a ${kind} and emailed: ${published.row.title}` };
}

async function deliverCreatedEmail(row: FacebookFoodSpecialImportRecord): Promise<boolean> {
  const sent = await sendFoodSpecialCreatedEmail(row);
  if (!sent) return false;
  await prisma.facebookFoodSpecialImport.update({
    where: { id: row.id },
    data: { notifiedAt: new Date() },
  });
  return true;
}

async function publishImportRecord(
  row: FacebookFoodSpecialImportRecord
): Promise<{ ok: true; row: FacebookFoodSpecialImportRecord } | { ok: false; error: string }> {
  if (row.status === 'dismissed') {
    return { ok: false, error: 'This post was skipped. It was not added.' };
  }
  if (row.status === 'applied') {
    return { ok: true, row };
  }

  const timezone = await getCompanyTimezone();
  if (row.kind === 'football') {
    const kickoff = normalizeFootballKickoff(row.priceNotes) || row.priceNotes;
    const applied = await applyFootballImport(row, {
      title: footballOpponentDefault(row.title) || row.title,
      description: row.description,
      priceNotes: kickoff,
      timezone,
      requireHouseMeal: false,
    });
    if (!applied.ok) return applied;
  } else {
    const title = row.title.trim();
    if (title.length < 2 || title.length > 120) {
      return { ok: false, error: 'Add a name for the special.' };
    }
    const applied = await applyFoodImport(row, {
      title,
      description: blankToNull(row.description || '', 2000),
      priceNotes: blankToNull(row.priceNotes || '', 80),
      timezone,
    });
    if (!applied.ok) return applied;
  }

  const updated = await prisma.facebookFoodSpecialImport.findUnique({ where: { id: row.id } });
  if (!updated) return { ok: false, error: 'The special was added, but the record could not be reloaded.' };
  return { ok: true, row: updated };
}

export async function applyFacebookFoodSpecialImport(input: {
  token: string;
  title: string;
  description: string;
  priceNotes: string;
}): Promise<{ ok: true; already: boolean } | { ok: false; error: string }> {
  const row = await loadFoodSpecialImport(input.token);
  if (!row) return { ok: false, error: 'This link is invalid or expired.' };
  if (row.status === 'applied') return { ok: true, already: true };
  if (row.status === 'dismissed') {
    return { ok: false, error: 'This post was skipped. It was not added.' };
  }

  const title = input.title.trim();
  if (title.length < 2 || title.length > 120) {
    return { ok: false, error: 'Add a name for the special.' };
  }

  const description = blankToNull(input.description, 2000);
  const priceNotes = blankToNull(input.priceNotes, 80);
  const timezone = await getCompanyTimezone();

  if (row.kind === 'football') {
    return applyFootballImport(row, { title, description, priceNotes, timezone, requireHouseMeal: true });
  }

  return applyFoodImport(row, { title, description, priceNotes, timezone });
}

async function applyFoodImport(
  row: FacebookFoodSpecialImportRecord,
  input: {
    title: string;
    description: string | null;
    priceNotes: string | null;
    timezone: string;
  }
): Promise<{ ok: true; already: boolean } | { ok: false; error: string }> {
  const dateStr = getCompanyTimezoneDateString(row.postedAt, input.timezone);
  const day = parseAnyDateAsMountainTime(dateStr);
  if (!day) return { ok: false, error: 'Could not read the day of that Facebook post.' };

  const special = await prisma.special.create({
    data: {
      title: input.title,
      description: input.description,
      priceNotes: input.priceNotes,
      type: 'food',
      appliesOn: null,
      startDate: day,
      endDate: day,
      isActive: true,
    },
  });

  await prisma.facebookFoodSpecialImport.update({
    where: { id: row.id },
    data: {
      status: 'applied',
      specialId: special.id,
      title: input.title,
      description: input.description,
      priceNotes: input.priceNotes,
    },
  });

  const actor = await prisma.user.findFirst({
    where: { isActive: true, role: 'admin' },
    select: { id: true },
  });
  if (actor) {
    await logActivity(
      actor.id,
      'create',
      'special',
      special.id,
      special.title,
      undefined,
      `added food special "${special.title}" from a Facebook post`
    );
  }

  return { ok: true, already: false };
}

async function applyFootballImport(
  row: FacebookFoodSpecialImportRecord,
  input: {
    title: string;
    description: string | null;
    priceNotes: string | null;
    timezone: string;
    requireHouseMeal: boolean;
  }
): Promise<{ ok: true; already: boolean } | { ok: false; error: string }> {
  const opponentName = findNflTeam(input.title)?.name ?? input.title;
  const houseMeal = input.description?.trim() || '';
  const kickoff = (input.requireHouseMeal ? input.priceNotes : normalizeFootballKickoff(input.priceNotes) || input.priceNotes)?.trim() || '';
  if (!/^\d{4}-\d{2}-\d{2}T(?:11:00|14:00|18:00)$/.test(kickoff)) {
    return { ok: false, error: 'Kickoff is 11:00 AM, 2:00 PM, or 6:00 PM.' };
  }
  if (input.requireHouseMeal && houseMeal.length < 2) {
    return { ok: false, error: 'Add what the house is providing for the pot luck.' };
  }

  const start = parseDateTimeLocalAsCompanyTimezone(kickoff, input.timezone);
  const end = new Date(start.getTime() + 3.5 * 60 * 60 * 1000);
  const eventTitle = footballGameTitle(opponentName);
  const event = await prisma.event.create({
    data: {
      title: eventTitle,
      description: footballGameDescription(houseMeal),
      startDateTime: start,
      endDateTime: end,
      venueArea: 'bar',
      isAllDay: false,
      tags: JSON.stringify(withFootballGameTags([], houseMeal)),
      isActive: true,
    },
  });

  await prisma.facebookFoodSpecialImport.update({
    where: { id: row.id },
    data: {
      status: 'applied',
      specialId: event.id,
      title: eventTitle,
      description: houseMeal,
      priceNotes: kickoff,
    },
  });

  const actor = await prisma.user.findFirst({
    where: { isActive: true, role: 'admin' },
    select: { id: true },
  });
  if (actor) {
    await logActivity(
      actor.id,
      'create',
      'event',
      event.id,
      event.title,
      undefined,
      `added football game "${event.title}" from a Facebook post`
    );
  }

  return { ok: true, already: false };
}

export async function dismissFacebookFoodSpecialImport(
  token: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = await loadFoodSpecialImport(token);
  if (!row) return { ok: false, error: 'This link is invalid or expired.' };
  if (row.status === 'applied') return { ok: false, error: 'This special was already added.' };
  if (row.status !== 'dismissed') {
    await prisma.facebookFoodSpecialImport.update({
      where: { id: row.id },
      data: { status: 'dismissed' },
    });
  }
  return { ok: true };
}

function requireSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('NEXTAUTH_SECRET is required to sign food-special links');
  return secret;
}

function blankToNull(value: string, max: number): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function siteBase(): string {
  const explicit = (process.env.NEXTAUTH_URL || '').trim().replace(/\/$/, '');
  if (explicit) return explicit;
  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  return '';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildFoodSpecialCreatedEmail(input: {
  row: FacebookFoodSpecialImportRecord;
  link: string;
  postedLabel: string;
}): { subject: string; text: string; html: string } {
  const { row, link, postedLabel } = input;
  const football = row.kind === 'football';
  const description = row.description?.trim() || '(none)';
  const price = row.priceNotes?.trim() || '(none)';
  const parsedLines = football
    ? [
        'Kind: Football game',
        `Opponent: ${footballOpponentDefault(row.title) || '(none)'}`,
        `House meal: ${description}`,
        `Kickoff: ${formatKickoff(price)}`,
      ]
    : [`Name: ${row.title}`, `Price: ${price}`];
  const subject = football ? `Football game added: ${row.title}` : `Food special added: ${row.title}`;
  const intro = football
    ? 'A football game was added from Facebook. Check that it looks right.'
    : 'A food special was added from Facebook. Check that it looks right.';
  const action = football ? 'Check the calendar' : 'Check food specials';

  const text = [
    intro,
    ``,
    `Full post`,
    `Posted: ${postedLabel}`,
    row.permalink || '(no Facebook link)',
    row.imageUrl ? `Photo: ${row.imageUrl}` : 'Photo: (none)',
    ``,
    row.rawMessage,
    ``,
    `What was added`,
    ...parsedLines,
    ``,
    `${action}: ${link}`,
  ].join('\n');

  const html = `
    <p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
    <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">Full post</p>
    <p style="margin:0 0 8px;font-size:13px;color:#6b7280;">Posted ${escapeHtml(postedLabel)}</p>
    ${row.imageUrl ? `<p style="margin:0 0 12px;"><img src="${escapeHtml(row.imageUrl)}" alt="" style="max-width:100%;border-radius:10px;" /></p>` : '<p style="margin:0 0 12px;font-size:13px;color:#6b7280;">Photo: (none)</p>'}
    <p style="margin:0;padding:12px 14px;background:#f9fafb;border-radius:10px;white-space:pre-wrap;color:#111827;">${escapeHtml(row.rawMessage)}</p>
    ${row.permalink ? `<p style="margin:12px 0 0;font-size:13px;"><a href="${escapeHtml(row.permalink)}">View on Facebook</a></p>` : '<p style="margin:12px 0 0;font-size:13px;color:#6b7280;">No Facebook link</p>'}
    <p style="margin:22px 0 8px;font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">What was added</p>
    ${parsedLines.map((line) => `<p style="margin:0 0 4px;">${escapeHtml(line)}</p>`).join('')}
    <p style="margin:16px 0 0;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#dc2626;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:10px;">${escapeHtml(action)}</a></p>
  `;

  return { subject, text, html };
}

async function sendFoodSpecialCreatedEmail(row: FacebookFoodSpecialImportRecord): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = resendFromAddress('admin')?.value;
  const to = foodSpecialNotifyEmails();
  const base = siteBase();
  if (!apiKey || !from || to.length === 0 || !base) {
    console.error('Food special email skipped. Set RESEND_API_KEY, RESEND_FROM_ADMIN, and NEXTAUTH_URL.');
    return false;
  }

  const link = row.kind === 'football' ? `${base}/admin?view=list` : `${base}/admin/food-specials`;
  const timezone = await getCompanyTimezone();
  const postedLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(row.postedAt);
  const { subject, text, html } = buildFoodSpecialCreatedEmail({ row, link, postedLabel });

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({ from, to, subject, text, html });
    if (error) {
      console.error('Food special email failed:', error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Food special email failed:', error);
    return false;
  }
}

export function footballOpponentDefault(title: string): string {
  const vs = title.match(/^broncos\s+vs\.?\s+(.+)$/i);
  if (vs) return vs[1].trim();
  if (/^broncos game$/i.test(title)) return '';
  return title;
}

function formatKickoff(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5])));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

async function createImport(data: {
  facebookPostId: string;
  permalink: string | null;
  imageUrl: string | null;
  rawMessage: string;
  kind: string;
  title: string;
  description: string | null;
  priceNotes: string | null;
  postedAt: Date;
}): Promise<FacebookFoodSpecialImportRecord | null> {
  try {
    return await prisma.facebookFoodSpecialImport.create({ data });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return prisma.facebookFoodSpecialImport.findUnique({
        where: { facebookPostId: data.facebookPostId },
      });
    }
    throw error;
  }
}
