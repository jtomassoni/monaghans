import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isFacebookSpecialCheckTime,
  normalizeFootballKickoff,
} from './facebook-special-schedule';

describe('facebook special check times', () => {
  it('runs at 6 AM, 10 AM, and noon in Denver', () => {
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-01-02T13:00:00.000Z'), 'America/Denver'), true);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-01-02T17:00:00.000Z'), 'America/Denver'), true);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-01-02T19:00:00.000Z'), 'America/Denver'), true);
  });

  it('skips the other Denver hours, including the daylight-saving UTC slots', () => {
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-01-02T12:00:00.000Z'), 'America/Denver'), false);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-01-02T16:00:00.000Z'), 'America/Denver'), false);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-01-02T18:00:00.000Z'), 'America/Denver'), false);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-01-02T20:00:00.000Z'), 'America/Denver'), false);
  });

  it('still matches 6 AM, 10 AM, and noon after daylight saving starts', () => {
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-07-02T12:00:00.000Z'), 'America/Denver'), true);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-07-02T16:00:00.000Z'), 'America/Denver'), true);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-07-02T18:00:00.000Z'), 'America/Denver'), true);
    assert.equal(isFacebookSpecialCheckTime(new Date('2027-07-02T13:00:00.000Z'), 'America/Denver'), false);
  });
});

describe('normalizeFootballKickoff', () => {
  it('keeps the usual kickoff times', () => {
    assert.equal(normalizeFootballKickoff('2026-11-22T14:00'), '2026-11-22T14:00');
    assert.equal(normalizeFootballKickoff('2026-11-22T11:00'), '2026-11-22T11:00');
    assert.equal(normalizeFootballKickoff('2026-11-22T18:00'), '2026-11-22T18:00');
  });

  it('snaps another kickoff to the nearest usual time', () => {
    assert.equal(normalizeFootballKickoff('2026-11-22T13:05'), '2026-11-22T14:00');
    assert.equal(normalizeFootballKickoff('2026-11-22T17:30'), '2026-11-22T18:00');
  });
});
