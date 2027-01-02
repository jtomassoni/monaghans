import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildFoodSpecialCreatedEmail } from './facebook-food-special-import';

describe('buildFoodSpecialCreatedEmail', () => {
  it('puts the full post ahead of what was added', () => {
    const { text, html } = buildFoodSpecialCreatedEmail({
      postedLabel: 'Tue, Nov 17, 9:00 AM',
      link: 'https://example.com/admin/food-specials',
      row: {
        id: 'row-1',
        facebookPostId: 'post-1',
        permalink: 'https://facebook.com/post/1',
        imageUrl: 'https://cdn.example/photo.jpg',
        rawMessage: "Today's special:\nFish and chips. $14\n\nCome in hungry.",
        kind: 'food',
        title: 'Fish and chips',
        description: null,
        priceNotes: '$14',
        postedAt: new Date('2026-11-17T16:00:00Z'),
        status: 'applied',
        specialId: 'special-1',
        notifiedAt: null,
      },
    });

    const postAt = text.indexOf("Today's special:");
    const addedAt = text.indexOf('What was added');
    assert.ok(postAt > -1 && addedAt > postAt);
    assert.match(text, /Come in hungry\./);
    assert.match(text, /A food special was added from Facebook/);
    assert.match(text, /Name: Fish and chips/);
    assert.doesNotMatch(text, /Description:/);
    assert.match(text, /Price: \$14/);
    assert.match(text, /Check food specials: https:\/\/example.com\/admin\/food-specials/);
    assert.match(html, /What was added/);
    assert.match(html, /Fish and chips/);
    assert.ok(html.indexOf("Today's special:") < html.indexOf('What was added'));
  });

  it('labels a Broncos post as a football game that was added', () => {
    const { subject, text } = buildFoodSpecialCreatedEmail({
      postedLabel: 'Wed, Nov 18, 11:00 AM',
      link: 'https://example.com/admin?view=list',
      row: {
        id: 'row-2',
        facebookPostId: 'post-2',
        permalink: null,
        imageUrl: null,
        rawMessage: 'Broncos vs. the Chiefs this Sunday. House is bringing green chile.',
        kind: 'football',
        title: 'Broncos vs. Chiefs',
        description: 'green chile',
        priceNotes: '2026-11-22T14:00',
        postedAt: new Date('2026-11-18T18:00:00Z'),
        status: 'applied',
        specialId: 'event-1',
        notifiedAt: null,
      },
    });

    assert.equal(subject, 'Football game added: Broncos vs. Chiefs');
    assert.match(text, /A football game was added from Facebook/);
    assert.match(text, /Kind: Football game/);
    assert.match(text, /Opponent: Chiefs/);
    assert.match(text, /House meal: green chile/);
    assert.match(text, /Kickoff: Sun, Nov 22, 2:00 PM/);
    assert.match(text, /Check the calendar: https:\/\/example.com\/admin\?view=list/);
  });
});
