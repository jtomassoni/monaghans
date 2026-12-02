import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseFacebookFoodSpecial } from './parse-facebook-food-special';

describe('parseFacebookFoodSpecial', () => {
  it('reads a labeled daily special and its price', () => {
    const parsed = parseFacebookFoodSpecial(
      "Today's special: Fish and chips with house tartar and fries. $14"
    );
    assert.ok(parsed);
    assert.equal(parsed.title, 'Fish and chips with house tartar and fries');
    assert.equal(parsed.priceNotes, '$14');
    assert.equal(parsed.description, null);
  });

  it('keeps the rest of the post as the description', () => {
    const parsed = parseFacebookFoodSpecial(
      "Lunch special — Reuben and fries. Served until 3pm. $12"
    );
    assert.ok(parsed);
    assert.equal(parsed.title, 'Reuben and fries');
    assert.equal(parsed.description, 'Served until 3pm. $12');
    assert.equal(parsed.priceNotes, '$12');
  });

  it('catches a dish plus a price when the word special is missing', () => {
    const parsed = parseFacebookFoodSpecial('Taco Tuesday! $2 tacos all day.');
    assert.ok(parsed);
    assert.match(parsed.title, /Taco Tuesday/i);
    assert.equal(parsed.priceNotes, '$2');
  });

  it('ignores drink specials, events, hiring, and the app roundup post', () => {
    assert.equal(parseFacebookFoodSpecial('Happy hour $5 wells from 4-6'), null);
    assert.equal(parseFacebookFoodSpecial('Trivia tonight at 7. Come hang out.'), null);
    assert.equal(parseFacebookFoodSpecial("We're hiring cooks. Apply at the bar."), null);
    assert.equal(
      parseFacebookFoodSpecial("📅 What's happening at Monaghan's today: Today's Specials: Burger"),
      null
    );
  });

  it('reads a labeled special that has no price', () => {
    const parsed = parseFacebookFoodSpecial(
      "Wednesday at Monaghan's Bar & Grill! Today's special is a smothered carnitas chimichanga. Come hungry and say hi to Susan behind the bar."
    );
    assert.ok(parsed);
    assert.equal(parsed.title, 'Smothered carnitas chimichanga');
    assert.equal(parsed.priceNotes, '$14');
    assert.match(parsed.description || '', /Susan behind the bar/);
  });

  it('keeps a stated Taco Tuesday price and does not use the usual $14', () => {
    const priced = parseFacebookFoodSpecial('Taco Tuesday! $2 tacos all day.');
    assert.equal(priced?.priceNotes, '$2');
    const unpriced = parseFacebookFoodSpecial('Taco Tuesday. Come in for tacos.');
    assert.ok(unpriced);
    assert.equal(unpriced.priceNotes, null);
  });

  it('ignores a food mention that is not offered as a special', () => {
    assert.equal(parseFacebookFoodSpecial('Come get a burger and watch the game with us'), null);
  });

  it('keeps the food special in a roundup that also names a Nuggets game', () => {
    const parsed = parseFacebookFoodSpecial(
      "Wednesday, December 2 at Monaghan's! Today's special is 2 pork tamales smothered in chili and cheese, served with a side of rice and beans! Come watch the Denver Nuggets take on the Philadelphia 76ers at 5 PM. It's Whiskey Wednesday, so enjoy $1 off whiskey!"
    );
    assert.ok(parsed);
    assert.match(parsed.title, /pork tamales/i);
    assert.equal(parsed.priceNotes, '$14');
    assert.equal(parsed.description, null);
  });
});
