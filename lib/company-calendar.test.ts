import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { companyClock, companyWeekDateStrings } from './company-calendar';

describe('company calendar days', () => {
  it('keeps a Denver Wednesday on Wednesday when the clock is in Scotland', () => {
    const scotlandEvening = new Date('2026-12-02T19:15:00.000Z');
    const week = companyWeekDateStrings(scotlandEvening, 'America/Denver');
    assert.deepEqual(week, [
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
  });

  it('shows a Denver kickoff in Denver time', () => {
    const kickoff = new Date('2026-12-05T09:00:00.000Z');
    const clock = companyClock(kickoff, 'America/Denver');
    assert.equal(clock.hour, 2);
    assert.equal(clock.minute, 0);
    assert.match(clock.label, /2:00/);
  });
});
