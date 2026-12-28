import { prisma } from '@/lib/prisma';

export const FACEBOOK_HISTORY_DAYS = 7;
export const FACEBOOK_SEEN_POSTS_KEY = 'facebook_seen_special_posts';

const RETRY_OUTCOMES = new Set(['error', 'image-limit', 'email-failed']);

export function facebookHistoryCutoff(now = new Date(), days = FACEBOOK_HISTORY_DAYS): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

export function shouldRememberFacebookOutcome(outcome: string): boolean {
  return Boolean(outcome) && !RETRY_OUTCOMES.has(outcome);
}

export function pruneSeenFacebookPosts(
  seen: Record<string, string>,
  cutoff: Date
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [postId, seenAt] of Object.entries(seen)) {
    const when = new Date(seenAt);
    if (!postId || Number.isNaN(when.getTime()) || when < cutoff) continue;
    kept[postId] = seenAt;
  }
  return kept;
}

export async function loadSeenFacebookPosts(): Promise<Record<string, string>> {
  const setting = await prisma.setting.findUnique({ where: { key: FACEBOOK_SEEN_POSTS_KEY } });
  if (!setting?.value) return {};
  try {
    const parsed = JSON.parse(setting.value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const seen: Record<string, string> = {};
    for (const [postId, seenAt] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof seenAt === 'string') seen[postId] = seenAt;
    }
    return pruneSeenFacebookPosts(seen, facebookHistoryCutoff());
  } catch {
    return {};
  }
}

export async function rememberSeenFacebookPosts(
  current: Record<string, string>,
  postIds: string[]
): Promise<void> {
  if (postIds.length === 0) return;
  const now = new Date().toISOString();
  const next = pruneSeenFacebookPosts({ ...current }, facebookHistoryCutoff());
  for (const postId of postIds) {
    if (postId) next[postId] = next[postId] || now;
  }
  const value = JSON.stringify(next);
  await prisma.setting.upsert({
    where: { key: FACEBOOK_SEEN_POSTS_KEY },
    update: { value, description: 'Facebook posts already classified by the specials check' },
    create: {
      key: FACEBOOK_SEEN_POSTS_KEY,
      value,
      description: 'Facebook posts already classified by the specials check',
    },
  });
}

export interface FacebookHistoryCleanupResult {
  cutoff: string;
  polls: number;
  imports: number;
  posts: number;
}

export async function clearFacebookHistoryOlderThan(
  days = FACEBOOK_HISTORY_DAYS,
  options?: { vacuum?: boolean }
): Promise<FacebookHistoryCleanupResult> {
  const cutoff = facebookHistoryCutoff(new Date(), days);
  const [polls, imports, posts] = await Promise.all([
    prisma.facebookSpecialPoll.deleteMany({ where: { ranAt: { lt: cutoff } } }),
    prisma.facebookFoodSpecialImport.deleteMany({
      where: {
        OR: [{ postedAt: { lt: cutoff } }, { createdAt: { lt: cutoff } }],
      },
    }),
    prisma.facebookPost.deleteMany({
      where: {
        OR: [{ postedAt: { lt: cutoff } }, { createdAt: { lt: cutoff } }],
      },
    }),
  ]);

  try {
    const seen = pruneSeenFacebookPosts(await loadSeenFacebookPosts(), cutoff);
    await prisma.setting.upsert({
      where: { key: FACEBOOK_SEEN_POSTS_KEY },
      update: { value: JSON.stringify(seen) },
      create: {
        key: FACEBOOK_SEEN_POSTS_KEY,
        value: JSON.stringify(seen),
        description: 'Facebook posts already classified by the specials check',
      },
    });
  } catch (error) {
    console.error('Facebook seen-post cleanup skipped:', error instanceof Error ? error.message : error);
  }

  if (options?.vacuum) {
    try {
      await prisma.$executeRawUnsafe('VACUUM (ANALYZE) "FacebookSpecialPoll"');
      await prisma.$executeRawUnsafe('VACUUM (ANALYZE) "FacebookFoodSpecialImport"');
      await prisma.$executeRawUnsafe('VACUUM (ANALYZE) "FacebookPost"');
    } catch (error) {
      console.error('Facebook history vacuum skipped:', error instanceof Error ? error.message : error);
    }
  }

  return {
    cutoff: cutoff.toISOString(),
    polls: polls.count,
    imports: imports.count,
    posts: posts.count,
  };
}
