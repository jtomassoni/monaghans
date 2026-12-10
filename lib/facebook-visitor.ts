import {
  facebookPageTarget,
  normalizeVisitorCookie,
  pageRequiresLogin,
  parsePublicFacebookHtml,
  type PublicFacebookPost,
} from '@/lib/facebook-public-page';
import {
  isStoryViewerUrl,
  parseStoryDocument,
  parseStoryTray,
  storyIdFromUrl,
  storyPageNeedsLogin,
  storyTrayUrls,
} from '@/lib/facebook-stories';

const BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function fetchVisitorFacebookPosts(pageUrl: string, rawCookie: string): Promise<
  | { ok: true; posts: PublicFacebookPost[] }
  | { ok: false; reason: string }
> {
  const cookie = normalizeVisitorCookie(rawCookie);
  if (!cookie) {
    return { ok: false, reason: 'Save a normal Facebook login on the Facebook specials page.' };
  }

  const posts = new Map<string, PublicFacebookPost>();
  let sawPage = false;
  let sawLogin = false;
  for (const url of visitorUrls(pageUrl)) {
    const html = await fetchHtml(url, cookie);
    if (!html) continue;
    if (html.length < 4000 && /<title>\s*Error\s*<\/title>/i.test(html)) continue;
    sawPage = true;
    if (pageRequiresLogin(html)) sawLogin = true;
    for (const post of parsePublicFacebookHtml(html)) posts.set(post.id, post);
    if (posts.size > 0) break;
  }

  if (posts.size > 0) return { ok: true, posts: [...posts.values()] };
  if (sawLogin) {
    return {
      ok: false,
      reason: 'Facebook did not accept this login. Open Facebook in your browser, then paste a fresh cookie from a facebook.com request.',
    };
  }
  if (!sawPage) return { ok: false, reason: 'Could not open the Facebook page.' };
  return { ok: false, reason: 'Facebook opened the page, but no posts were on it.' };
}

export async function fetchVisitorFacebookStories(
  pageUrl: string,
  rawCookie: string,
  limit: number,
): Promise<{ posts: PublicFacebookPost[]; videosWithoutStill: number; problem: string | null }> {
  const cookie = normalizeVisitorCookie(rawCookie);
  if (!cookie) {
    return {
      posts: [],
      videosWithoutStill: 0,
      problem: 'Save a normal Facebook login on the Facebook specials page.',
    };
  }
  if (limit <= 0) return { posts: [], videosWithoutStill: 0, problem: null };

  const pageId = facebookPageTarget(pageUrl).id;
  const posts = new Map<string, PublicFacebookPost>();
  const pending: string[] = [];
  const videos = new Set<string>();
  let opened = false;
  let sawLogin = false;

  for (const url of storyTrayUrls(pageUrl)) {
    const fetched = await fetchStoryHtml(url, cookie);
    if (!fetched) continue;
    if (isShortError(fetched.html)) continue;
    const postsBefore = posts.size;
    const pendingBefore = pending.length;
    const videosBefore = videos.size;
    absorbStoryHtml(fetched.html, fetched.url, pageId, posts, pending, videos);
    const foundStory = posts.size > postsBefore || pending.length > pendingBefore || videos.size > videosBefore;
    if (!foundStory && storyPageNeedsLogin(fetched.html, fetched.url)) {
      sawLogin = true;
      continue;
    }
    opened = true;
    if (posts.size > postsBefore || pending.length > pendingBefore) break;
  }

  const documents = [...new Set(pending)].filter((url) => {
    const ref = storyIdFromUrl(url);
    return !ref || !posts.has(ref.id);
  }).slice(0, Math.min(limit, 6));

  for (const url of documents) {
    if (posts.size >= limit) break;
    const fetched = await fetchStoryHtml(url, cookie);
    if (!fetched || isShortError(fetched.html)) continue;
    const postsBefore = posts.size;
    const videosBefore = videos.size;
    absorbStoryHtml(fetched.html, fetched.url, pageId, posts, [], videos);
    const foundStory = posts.size > postsBefore || videos.size > videosBefore;
    if (!foundStory && storyPageNeedsLogin(fetched.html, fetched.url)) {
      sawLogin = true;
      continue;
    }
    opened = true;
  }

  if (posts.size === 0 && videos.size === 0) {
    if (sawLogin && !opened) {
      return {
        posts: [],
        videosWithoutStill: 0,
        problem: 'Facebook asked for a login on the story tray.',
      };
    }
    if (!opened) {
      return { posts: [], videosWithoutStill: 0, problem: 'Could not open the story tray.' };
    }
  }

  return {
    posts: [...posts.values()].slice(0, limit),
    videosWithoutStill: videos.size,
    problem: null,
  };
}

function absorbStoryHtml(
  html: string,
  url: string,
  pageId: string | null,
  posts: Map<string, PublicFacebookPost>,
  pending: string[],
  videos: Set<string>,
) {
  const tray = parseStoryTray(html, pageId);
  for (const post of tray.posts) rememberStory(posts, post);
  for (const link of tray.pendingUrls) pending.push(link);
  if (!isStoryViewerUrl(url)) return;
  const doc = parseStoryDocument(html, url);
  if (doc.kind === 'story') rememberStory(posts, doc.post);
  else if (doc.kind === 'video' && doc.id && !posts.has(doc.id)) videos.add(doc.id);
}

function rememberStory(posts: Map<string, PublicFacebookPost>, post: PublicFacebookPost) {
  const existing = posts.get(post.id);
  if (!existing) {
    posts.set(post.id, post);
    return;
  }
  posts.set(post.id, {
    ...existing,
    message: existing.message || post.message,
    imageUrl: existing.imageUrl || post.imageUrl,
    createdTime: existing.createdTime || post.createdTime,
    imageLabel: existing.imageUrl ? existing.imageLabel : post.imageLabel,
    permalink: existing.permalink || post.permalink,
  });
}

function visitorUrls(pageUrl: string): string[] {
  const url = new URL(pageUrl);
  const path = `${url.pathname}${url.search}`;
  const target = facebookPageTarget(pageUrl);
  const urls = [
    `https://mbasic.facebook.com${path}`,
    `https://m.facebook.com${path}`,
    `https://www.facebook.com${path}`,
  ];
  if (target.id) urls.unshift(`https://mbasic.facebook.com/profile.php?id=${target.id}&v=timeline`);
  return urls;
}

function isShortError(html: string): boolean {
  return html.length < 4000 && /<title>\s*Error\s*<\/title>/i.test(html);
}

async function fetchStoryHtml(url: string, cookie: string): Promise<{ html: string; url: string } | null> {
  // Facebook answers HTTP 400 for a story URL when this header is missing.
  const site = /\/stories\/|\/story\/view\/|story_tray/i.test(url) ? 'same-origin' : 'none';
  const first = await requestHtml(url, cookie, site);
  if (!first) return null;
  if (first.status === 400 && site === 'none') {
    const second = await requestHtml(url, cookie, 'same-origin');
    if (second && second.status !== 400) return { html: second.html, url: second.url };
  }
  if (first.status === 400) return null;
  return { html: first.html, url: first.url };
}

async function requestHtml(
  url: string,
  cookie: string,
  site: 'none' | 'same-origin',
): Promise<{ html: string; url: string; status: number } | null> {
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': BROWSER,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: cookie,
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': site,
        ...(site === 'same-origin' ? { Referer: 'https://www.facebook.com/' } : {}),
        'Upgrade-Insecure-Requests': '1',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10_000),
    });
    return { html: await response.text(), url: response.url, status: response.status };
  } catch (error) {
    console.error('Facebook stories could not be opened:', error instanceof Error ? error.message : error);
    return null;
  }
}

async function fetchHtml(url: string, cookie: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': BROWSER,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: cookie,
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Upgrade-Insecure-Requests': '1',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
    return await response.text();
  } catch (error) {
    console.error('Facebook page could not be opened:', error instanceof Error ? error.message : error);
    return null;
  }
}
