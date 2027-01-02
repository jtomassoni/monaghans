import { NextResponse, type NextRequest } from 'next/server';
import { clearFacebookHistoryOlderThan } from '@/lib/facebook-history';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Deletes leftover Facebook poll, import, and post rows older than 7 days.
 * Vercel Cron calls GET with `Authorization: Bearer $CRON_SECRET`.
 */
async function run(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get('authorization');

  if (!cronSecret) {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'CRON_SECRET is not set' }, { status: 401 });
    }
  } else if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await clearFacebookHistoryOlderThan(undefined, { vacuum: true });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('Facebook history cleanup failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to clear Facebook history' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return run(req);
}

export async function POST(req: NextRequest) {
  return run(req);
}
