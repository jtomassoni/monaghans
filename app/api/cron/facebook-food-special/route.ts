import { NextResponse, type NextRequest } from 'next/server';
import { pollFacebookForFoodSpecials } from '@/lib/facebook-food-special-import';
import { isFacebookSpecialCheckTime } from '@/lib/facebook-special-schedule';
import { getCompanyTimezone } from '@/lib/timezone';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Checks the Facebook page at 6 AM, 10 AM, and noon company time.
 * Extra UTC slots cover daylight saving. The handler skips hours that are not those three.
 * When a food special or football game is found, it is created and then emailed.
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
    const timezone = await getCompanyTimezone();
    if (!isFacebookSpecialCheckTime(new Date(), timezone)) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        summary: 'Outside the 6 AM, 10 AM, and noon checks.',
        checked: 0,
        emailed: 0,
      });
    }
    const result = await pollFacebookForFoodSpecials();
    return NextResponse.json(result);
  } catch (error) {
    console.error('Facebook food special poll failed:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to check Facebook' },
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
