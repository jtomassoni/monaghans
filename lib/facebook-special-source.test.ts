import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { specialFromModelJson } from './interpret-facebook-special';
import { parseSpecialText, specialScanLabel } from './facebook-special-source';

describe('specialFromModelJson', () => {
  const postedAt = new Date('2026-11-18T18:00:00.000Z');

  it('reads a food special the rules parser missed', () => {
    const parsed = specialFromModelJson(
      JSON.stringify({
        kind: 'food',
        title: 'Smothered carnitas chimichanga',
        description: 'Come hungry and say hi to Susan behind the bar.',
        price: '',
      }),
      postedAt,
      'America/Denver'
    );
    assert.equal(parsed?.kind, 'food');
    if (parsed?.kind === 'food') {
      assert.equal(parsed.food.title, 'Smothered carnitas chimichanga');
      assert.equal(parsed.food.priceNotes, '$14');
    }
  });

  it('keeps a football game and leaves other posts alone', () => {
    const game = specialFromModelJson(
      JSON.stringify({
        kind: 'football',
        opponent: 'Chiefs',
        houseMeal: 'green chile',
        kickoffLocal: '2026-11-22T14:00',
      }),
      postedAt,
      'America/Denver'
    );
    assert.equal(game?.kind, 'football');
    if (game?.kind === 'football') {
      assert.equal(game.football.opponent, 'Chiefs');
      assert.equal(game.football.houseMeal, 'green chile');
    }
    assert.equal(
      specialFromModelJson(JSON.stringify({ kind: 'none' }), postedAt, 'America/Denver'),
      null
    );
  });
});

describe('specialScanLabel', () => {
  const postedAt = new Date('2026-11-18T18:00:00.000Z');

  it('names a food special and a football game without sending anything', () => {
    const food = parseSpecialText("Today's special: Fish and chips. $14", postedAt, 'America/Denver');
    assert.equal(specialScanLabel(food, false).outcome, 'food');
    assert.match(specialScanLabel(food, false).detail, /Food special: Fish and chips/);
    assert.match(specialScanLabel(food, false).detail, /\$14/);

    const football = parseSpecialText(
      'Broncos vs. the Chiefs this Sunday. Pot luck! House is bringing green chile for the pot luck. Kickoff 2pm.',
      postedAt,
      'America/Denver'
    );
    const labeled = specialScanLabel(football, true);
    assert.equal(labeled.outcome, 'football');
    assert.match(labeled.detail, /Read from the photo/);
    assert.match(specialScanLabel(football, true, true).detail, /Read from the story/);
    assert.match(labeled.detail, /Broncos vs Chiefs/);
    assert.match(labeled.detail, /green chile/);
  });

  it('says when a post is neither', () => {
    assert.equal(specialScanLabel(null, false).outcome, 'not-a-special');
  });
});

describe('Nuggets and Avalanche posts', () => {
  const postedAt = new Date('2026-12-02T19:00:00.000Z');
  const roundup = [
    "Wednesday, December 2 at Monaghan's!",
    "Today's special is 2 pork tamales smothered in chili and cheese, served with a side of rice and beans!",
    'Come watch the Denver Nuggets take on the Philadelphia 76ers at 5 PM.',
    "It's Whiskey Wednesday, so enjoy $1 off whiskey!",
  ].join(' ');

  it('does not turn a Nuggets game into a Broncos special', () => {
    const parsed = specialFromModelJson(
      JSON.stringify({
        kind: 'football',
        opponent: 'Philadelphia 76ers',
        houseMeal: '',
        kickoffLocal: '2026-12-02T17:00',
      }),
      postedAt,
      'America/Denver',
      roundup
    );
    assert.equal(parsed?.kind, 'food');
    if (parsed?.kind === 'food') {
      assert.match(parsed.food.title, /pork tamales/i);
      assert.equal(parsed.food.priceNotes, '$14');
    }
  });

  it('leaves an Avalanche mention alone when there is no food special', () => {
    const parsed = specialFromModelJson(
      JSON.stringify({ kind: 'football', opponent: 'Kings', houseMeal: '', kickoffLocal: '' }),
      postedAt,
      'America/Denver',
      'Come watch the Avalanche tonight.'
    );
    assert.equal(parsed, null);
  });
});
