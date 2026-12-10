import { facebookPageTarget, type PublicFacebookPost } from '@/lib/facebook-public-page';

const STORY_LABEL = 'Text read from the story';
const STILL_LABEL = 'Text read from the story video still';

export interface StoryRef {
  id: string;
  pageId: string | null;
  permalink: string;
  index: number;
}

export interface StoryTray {
  posts: PublicFacebookPost[];
  pendingUrls: string[];
}

export type StoryDocument =
  | { kind: 'story'; post: PublicFacebookPost }
  | { kind: 'video'; id: string | null }
  | { kind: 'login' }
  | { kind: 'empty' };

export function storyTrayUrls(pageUrl: string): string[] {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return [];
  }
  const target = facebookPageTarget(pageUrl);
  const path = `${url.pathname}${url.search}`;
  const urls: string[] = [];
  if (target.id) {
    urls.push(`https://mbasic.facebook.com/stories/bucket/?bucket_id=${target.id}`);
    urls.push(`https://m.facebook.com/stories/bucket/?bucket_id=${target.id}`);
    urls.push(`https://www.facebook.com/stories/${target.id}/`);
    urls.push(`https://m.facebook.com/story/view/?bucket_id=${target.id}&source=story_tray`);
  }
  urls.push(`https://m.facebook.com${path}`);
  urls.push(`https://www.facebook.com${path}`);
  return [...new Set(urls)];
}

export function storyPageNeedsLogin(html: string, finalUrl: string): boolean {
  if (/\/login(?:\.php)?(?:\?|\/|$)/i.test(finalUrl)) return true;
  if (/id="m_login_email"|name="pass"|login_form/i.test(html)) return true;
  return /<title>[^<]*(?:log in|login)[^<]*<\/title>/i.test(html) && /<form/i.test(html);
}

export function isStoryViewerUrl(url: string): boolean {
  return /\/stories\/\d{5,}\/[A-Za-z0-9_\-=]{8,}/.test(url)
    || /\/stories?\/view\//i.test(url)
    || /\/story_tray\//i.test(url)
    || /[?&]story_fbid=/.test(url);
}

export function decodeStoryToken(token: string): string | null {
  if (/^\d{6,}$/.test(token)) return token;
  try {
    const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded = Buffer.from(padded, 'base64').toString('utf8');
    if (!decoded || /[\u0000-\u0008]/.test(decoded)) return null;
    const digits = decoded.match(/\d{6,}/g);
    return digits ? digits[digits.length - 1] : null;
  } catch {
    return null;
  }
}

export function storyIdFromUrl(raw: string): StoryRef | null {
  const absolute = raw.startsWith('http') ? raw : `https://www.facebook.com${raw.startsWith('/') ? raw : `/${raw}`}`;
  let url: URL;
  try {
    url = new URL(absolute);
  } catch {
    return null;
  }
  const card = url.pathname.match(/\/stories\/(\d{5,})\/([A-Za-z0-9_\-=]{8,})/);
  if (card) {
    const token = card[2];
    return {
      id: `story:${decodeStoryToken(token) || token}`,
      pageId: card[1],
      permalink: `https://www.facebook.com/stories/${card[1]}/${token}`,
      index: 0,
    };
  }
  const storyFbId = url.searchParams.get('story_fbid') || url.searchParams.get('story_id');
  if (!storyFbId || !/^\d{6,}$/.test(storyFbId)) return null;
  const pageId = url.searchParams.get('bucket_id') || url.searchParams.get('id');
  const permalink = pageId
    ? `https://www.facebook.com/permalink.php?story_fbid=${storyFbId}&id=${pageId}`
    : `https://www.facebook.com/permalink.php?story_fbid=${storyFbId}`;
  return { id: `story:${storyFbId}`, pageId, permalink, index: 0 };
}

export function parseStoryTray(html: string, pageId: string | null): StoryTray {
  const source = normalizeFacebookHtml(html);
  const posts = new Map<string, PublicFacebookPost>();
  const pending = new Map<string, string>();
  for (const ref of findStoryRefs(source, pageId)) {
    const post = postFromWindow(ref, source);
    if (post && (post.imageUrl || !posts.has(ref.id))) {
      posts.set(ref.id, post);
      pending.delete(ref.id);
    } else if (!posts.has(ref.id)) {
      pending.set(ref.id, ref.permalink);
    }
  }
  return { posts: [...posts.values()], pendingUrls: [...pending.values()] };
}

export function parseStoryDocument(html: string, storyUrl: string): StoryDocument {
  if (storyPageNeedsLogin(html, storyUrl)) return { kind: 'login' };
  const source = normalizeFacebookHtml(html);
  const fromUrl = storyIdFromUrl(storyUrl);
  const ref = fromUrl || findStoryRefs(source, bucketId(storyUrl))[0] || null;
  if (!ref) {
    return hasPlayableVideo(source) ? { kind: 'video', id: null } : { kind: 'empty' };
  }
  const post = postFromWindow(ref, source) || postFromDocument(ref, source);
  if (post) return { kind: 'story', post };
  return hasPlayableVideo(source) ? { kind: 'video', id: ref.id } : { kind: 'empty' };
}

export function describeStories(count: number, videosWithoutStill: number): string {
  const video = videosWithoutStill === 1
    ? '1 video story had no still image.'
    : `${videosWithoutStill} video stories had no still image.`;
  if (count <= 0) {
    return videosWithoutStill > 0
      ? `Stories were on the page, but ${video}`
      : 'No stories were on the page.';
  }
  const included = count === 1 ? 'Included 1 story.' : `Included ${count} stories.`;
  return videosWithoutStill > 0 ? `${included} ${video}` : included;
}

export function mergeStoryPosts(
  posts: PublicFacebookPost[],
  stories: PublicFacebookPost[],
  storyLimit: number,
): PublicFacebookPost[] {
  const seenIds = new Set(posts.map((post) => post.id));
  const seenImages = new Set(posts.map((post) => post.imageUrl).filter((url): url is string => Boolean(url)));
  const seenMessages = new Set(
    posts.map((post) => messageKey(post.message)).filter((message) => message.length >= 8),
  );
  const extras: PublicFacebookPost[] = [];
  for (const story of stories) {
    if (extras.length >= storyLimit) break;
    if (seenIds.has(story.id)) continue;
    if (story.imageUrl && seenImages.has(story.imageUrl)) continue;
    const key = messageKey(story.message);
    if (key.length >= 8 && seenMessages.has(key)) continue;
    seenIds.add(story.id);
    if (story.imageUrl) seenImages.add(story.imageUrl);
    if (key.length >= 8) seenMessages.add(key);
    extras.push(story);
  }
  return [...extras, ...posts];
}

function postFromWindow(ref: StoryRef, source: string): PublicFacebookPost | null {
  const path = ref.permalink.replace('https://www.facebook.com', '');
  const index = ref.index > 0 ? ref.index : source.indexOf(path);
  const window = index >= 0 ? source.slice(Math.max(0, index - 1800), index + 1800) : source;
  return buildStoryPost(ref, window);
}

function postFromDocument(ref: StoryRef, source: string): PublicFacebookPost | null {
  return buildStoryPost(ref, source);
}

function buildStoryPost(ref: StoryRef, window: string): PublicFacebookPost | null {
  const still = thumbnailImage(window);
  const image = still || openGraphImage(window) || storyImage(window);
  const message = storyMessage(window);
  if (!image && message.length < 8) return null;
  return {
    id: ref.id,
    message,
    permalink: ref.permalink,
    imageUrl: image,
    createdTime: createdTime(window),
    imageLabel: still || (image && hasPlayableVideo(window)) ? STILL_LABEL : STORY_LABEL,
  };
}

function findStoryRefs(source: string, pageId: string | null): StoryRef[] {
  const refs: StoryRef[] = [];
  const seen = new Set<string>();
  const add = (ref: StoryRef) => {
    const key = `${ref.id}@${ref.index}`;
    if (seen.has(key) || refs.length >= 30) return;
    seen.add(key);
    refs.push(ref);
  };

  for (const match of source.matchAll(/\/stories\/(\d{5,})\/([A-Za-z0-9_\-=]{8,200})/g)) {
    if (pageId && match[1] !== pageId) continue;
    const token = match[2];
    add({
      id: `story:${decodeStoryToken(token) || token}`,
      pageId: match[1],
      permalink: `https://www.facebook.com/stories/${match[1]}/${token}`,
      index: match.index ?? 0,
    });
  }

  for (const match of source.matchAll(/\/(?:stories\/view|story\/view|story_tray)\/\?([^"'<>\s]+)/g)) {
    const params = new URLSearchParams(match[1]);
    const storyFbId = params.get('story_fbid') || params.get('story_id');
    if (!storyFbId || !/^\d{6,}$/.test(storyFbId)) continue;
    const bucket = params.get('bucket_id') || params.get('id');
    if (pageId && bucket !== pageId) continue;
    const permalink = bucket
      ? `https://www.facebook.com/permalink.php?story_fbid=${storyFbId}&id=${bucket}`
      : `https://www.facebook.com/permalink.php?story_fbid=${storyFbId}`;
    add({
      id: `story:${storyFbId}`,
      pageId: bucket,
      permalink,
      index: match.index ?? 0,
    });
  }

  return refs;
}

function storyMessage(window: string): string {
  const match = window.match(/"message"\s*:\s*\{\s*"text"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (!match) return '';
  let text = '';
  try {
    text = JSON.parse(`"${match[1]}"`);
  } catch {
    text = match[1];
  }
  text = text.replace(/\s+\n/g, '\n').trim();
  if (text.length < 8 || /--fds-|__fb-|:root\b|\{--/.test(text)) return '';
  return text.slice(0, 2000);
}

function createdTime(window: string): string | null {
  const iso = window.match(/"creation_time"\s*:\s*"(\d{4}-\d{2}-\d{2}[^"]*)"/);
  if (iso) return iso[1];
  const unix = window.match(/"creation_time"\s*:\s*"?(\d{10,13})"?/);
  if (!unix) return null;
  const raw = Number(unix[1]);
  const ms = raw > 10_000_000_000 ? raw : raw * 1000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getUTCFullYear() < 2020 || date.getUTCFullYear() > 2036) return null;
  return date.toISOString();
}

function thumbnailImage(window: string): string | null {
  const match = window.match(
    /"(?:preferred_thumbnail|thumbnail_image|story_thumbnail)"[\s\S]{0,400}?"uri"\s*:\s*"(https?:[^"]+)"/,
  );
  if (!match) return null;
  const url = cleanUrl(match[1]);
  return usableImage(url) ? url : null;
}

function openGraphImage(window: string): string | null {
  const match = window.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)
    || window.match(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i);
  if (!match) return null;
  const url = cleanUrl(match[1]);
  return usableImage(url) ? url : null;
}

function storyImage(window: string): string | null {
  const urls = [...window.matchAll(/https?:\/\/[^\s"'<>]*fbcdn\.net\/[^\s"'<>]+/gi)]
    .map((match) => cleanUrl(match[0]))
    .filter(usableImage);
  return urls.find((url) => /\/t39\.30808-6\/|\/t15\.|\/t39\.1997\//i.test(url)) || urls[0] || null;
}

function usableImage(url: string): boolean {
  if (!/fbcdn\.net/i.test(url)) return false;
  if (/\.(?:mp4|m4v)(?:\?|$)/i.test(url)) return false;
  if (/emoji|rsrc\.php|static\.xx\.fbcdn\.net|safe_image\.php/i.test(url)) return false;
  if (/\/t1\./i.test(url)) return false;
  if (/[/_](?:p|s|c)(?:16|20|24|32|40|48|50)x(?:16|20|24|32|40|48|50)/i.test(url)) return false;
  return true;
}

function hasPlayableVideo(window: string): boolean {
  return /https?:\/\/[^\s"'<>]*fbcdn\.net[^\s"'<>]+\.mp4/i.test(window)
    || /"playable_url(?:_quality_hd)?"\s*:\s*"https?:/i.test(window)
    || /"browser_native_(?:hd|sd)_url"\s*:\s*"https?:/i.test(window);
}

function bucketId(storyUrl: string): string | null {
  try {
    const url = new URL(storyUrl);
    return url.searchParams.get('bucket_id') || url.searchParams.get('id');
  } catch {
    return null;
  }
}

function messageKey(message: string): string {
  return message.replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeFacebookHtml(html: string): string {
  return html
    .replace(/\\\//g, '/')
    .replace(/\\u0026/g, '&')
    .replace(/\\u0025/g, '%')
    .replace(/&amp;/g, '&');
}

function cleanUrl(value: string): string {
  return value.replace(/\\u0026/g, '&').replace(/\\u0025/g, '%').replace(/&amp;/g, '&').replace(/\\+$/, '');
}
