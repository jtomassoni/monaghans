import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  facebookHistoryCutoff,
  pruneSeenFacebookPosts,
  shouldRememberFacebookOutcome,
} from './facebook-history';

describe('facebook history retention', () => {
  it('cuts history at 7 days', () => {
    const now = new Date('2026-12-28T17:00:00.000Z');
    assert.equal(facebookHistoryCutoff(now).toISOString(), '2026-12-21T17:00:00.000Z');
  });

  it('retries only unfinished classifications', () => {
    assert.equal(shouldRememberFacebookOutcome('not-a-special'), true);
    assert.equal(shouldRememberFacebookOutcome('already-seen'), true);
    assert.equal(shouldRememberFacebookOutcome('emailed'), true);
    assert.equal(shouldRememberFacebookOutcome('created'), true);
    assert.equal(shouldRememberFacebookOutcome('error'), false);
    assert.equal(shouldRememberFacebookOutcome('image-limit'), false);
    assert.equal(shouldRememberFacebookOutcome('email-failed'), false);
  });

  it('drops seen posts older than the cutoff', () => {
    const kept = pruneSeenFacebookPosts(
      {
        fresh: '2026-12-27T12:00:00.000Z',
        stale: '2026-12-20T12:00:00.000Z',
        bad: 'not-a-date',
      },
      new Date('2026-12-21T17:00:00.000Z')
    );
    assert.deepEqual(kept, { fresh: '2026-12-27T12:00:00.000Z' });
  });
});
