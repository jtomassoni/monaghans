import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PublicFacebookPost } from './facebook-public-page';
import {
  decodeStoryToken,
  describeStories,
  mergeStoryPosts,
  parseStoryDocument,
  parseStoryTray,
  storyPageNeedsLogin,
  storyTrayUrls,
} from './facebook-stories';

const PAGE = '100063611261508';
const TOKEN = 'UzpfSVNDOjExMTc3MjU4NDc0OTAxNDQ=';

describe('facebook stories', () => {
  it('reads the story id from the token Facebook puts in the link', () => {
    assert.equal(decodeStoryToken(TOKEN), '1117725847490144');
    assert.equal(decodeStoryToken('abcdefghij'), null);
  });

  it('reads a story card and skips another page and a normal post', () => {
    const html = `
      <a href="/stories/${PAGE}/${TOKEN}">
        <img src="https://scontent.xx.fbcdn.net/v/t1.30497-1/p40x40/face.jpg" />
        <img src="https://scontent.xx.fbcdn.net/v/t39.30808-6/special.jpg" />
      </a>
      <a href="/stories/99999999/${TOKEN}">
        <img src="https://scontent.xx.fbcdn.net/v/t39.30808-6/other.jpg" />
      </a>
      <a href="/story.php?story_fbid=555&id=${PAGE}">Today's special: fish and chips</a>
    `;
    const tray = parseStoryTray(html, PAGE);
    assert.equal(tray.posts.length, 1);
    assert.equal(tray.posts[0].id, 'story:1117725847490144');
    assert.equal(tray.posts[0].imageUrl, 'https://scontent.xx.fbcdn.net/v/t39.30808-6/special.jpg');
    assert.equal(tray.posts[0].imageLabel, 'Text read from the story');
    assert.equal(tray.posts[0].permalink, `https://www.facebook.com/stories/${PAGE}/${TOKEN}`);
  });

  it('reads the caption and photo from escaped story JSON', () => {
    const html = [
      `"url":"https:\\/\\/www.facebook.com\\/stories\\/${PAGE}\\/${TOKEN}"`,
      '"message":{"text":"Today\'s special: pot roast. $15"}',
      '"creation_time":1731360000',
      `"uri":"https:\\/\\/scontent.xx.fbcdn.net\\/v\\/t39.30808-6\\/board.jpg?a=1\\u0026b=2"`,
    ].join('\n');
    const tray = parseStoryTray(html, PAGE);
    assert.equal(tray.posts.length, 1);
    assert.equal(tray.posts[0].message, "Today's special: pot roast. $15");
    assert.equal(tray.posts[0].imageUrl, 'https://scontent.xx.fbcdn.net/v/t39.30808-6/board.jpg?a=1&b=2');
    assert.equal(tray.posts[0].createdTime, new Date(1731360000 * 1000).toISOString());
  });

  it('keeps a story link that has no photo yet so the story page can be opened', () => {
    const html = `<a href="/stories/${PAGE}/${TOKEN}">story</a>`;
    const tray = parseStoryTray(html, PAGE);
    assert.deepEqual(tray.posts, []);
    assert.deepEqual(tray.pendingUrls, [`https://www.facebook.com/stories/${PAGE}/${TOKEN}`]);
  });

  it('reads a mobile story viewer card', () => {
    const html = `
      <a href="/story/view/?bucket_id=${PAGE}&story_fbid=1117725847490144&source=story_tray">
        <img src="https://scontent.xx.fbcdn.net/v/t39.30808-6/lunch.jpg" />
      </a>
    `;
    const tray = parseStoryTray(html, PAGE);
    assert.equal(tray.posts.length, 1);
    assert.equal(tray.posts[0].id, 'story:1117725847490144');
    assert.equal(tray.posts[0].imageUrl, 'https://scontent.xx.fbcdn.net/v/t39.30808-6/lunch.jpg');
  });

  it('uses the video still when the story page is a video', () => {
    const html = `
      <meta property="og:image" content="https://scontent.xx.fbcdn.net/v/t39.30808-6/thumb.jpg" />
      "playable_url":"https://video.xx.fbcdn.net/v/clip.mp4"
      "preferred_thumbnail":{"image":{"uri":"https://scontent.xx.fbcdn.net/v/t39.30808-6/still.jpg"}}
    `;
    const doc = parseStoryDocument(html, `https://www.facebook.com/stories/${PAGE}/${TOKEN}`);
    assert.equal(doc.kind, 'story');
    if (doc.kind !== 'story') return;
    assert.equal(doc.post.imageUrl, 'https://scontent.xx.fbcdn.net/v/t39.30808-6/still.jpg');
    assert.equal(doc.post.imageLabel, 'Text read from the story video still');
  });

  it('counts a video story that has no still', () => {
    const html = '"playable_url":"https://video.xx.fbcdn.net/v/clip.mp4"';
    const doc = parseStoryDocument(html, `https://www.facebook.com/stories/${PAGE}/${TOKEN}`);
    assert.deepEqual(doc, { kind: 'video', id: 'story:1117725847490144' });
  });

  it('stops when Facebook asks for a login', () => {
    const html = '<html><title>Facebook</title>name="pass" id="m_login_email"</html>';
    const doc = parseStoryDocument(html, `https://www.facebook.com/stories/${PAGE}/${TOKEN}`);
    assert.equal(doc.kind, 'login');
    assert.equal(storyPageNeedsLogin(html, 'https://www.facebook.com/stories/1/'), true);
    assert.equal(
      storyPageNeedsLogin('var next="/login/?next=/stories/";', 'https://www.facebook.com/stories/1/'),
      false,
    );
  });

  it('asks for this page’s story tray', () => {
    const urls = storyTrayUrls(`https://www.facebook.com/p/Monaghans-Bar-and-Grill-${PAGE}/`);
    assert.ok(urls.includes(`https://m.facebook.com/story/view/?bucket_id=${PAGE}&source=story_tray`));
    assert.ok(urls.includes(`https://www.facebook.com/stories/${PAGE}/`));
  });

  it('puts stories ahead of posts and skips one already read as a post', () => {
    const post: PublicFacebookPost = {
      id: 'post-1',
      message: 'Trivia tonight',
      permalink: null,
      imageUrl: 'https://scontent.xx.fbcdn.net/v/t39.30808-6/same.jpg',
      createdTime: null,
      imageLabel: 'Text read from the photo',
    };
    const duplicate: PublicFacebookPost = {
      ...post,
      id: 'story:1',
      imageLabel: 'Text read from the story',
    };
    const story: PublicFacebookPost = {
      id: 'story:2',
      message: '',
      permalink: 'https://www.facebook.com/stories/1/abc',
      imageUrl: 'https://scontent.xx.fbcdn.net/v/t39.30808-6/special.jpg',
      createdTime: null,
      imageLabel: 'Text read from the story',
    };
    const merged = mergeStoryPosts([post], [duplicate, story], 10);
    assert.deepEqual(merged.map((item) => item.id), ['story:2', 'post-1']);
    assert.equal(describeStories(1, 0), 'Included 1 story.');
    assert.equal(describeStories(0, 2), 'Stories were on the page, but 2 video stories had no still image.');
    assert.equal(describeStories(0, 0), 'No stories were on the page.');
  });
});
