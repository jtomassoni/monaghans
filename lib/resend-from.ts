export type ResendFromKind = 'events' | 'admin';

const SPECIFIC_ENV: Record<ResendFromKind, 'RESEND_FROM_EVENTS' | 'RESEND_FROM_ADMIN'> = {
  events: 'RESEND_FROM_EVENTS',
  admin: 'RESEND_FROM_ADMIN',
};

export type ResendFromAddress = {
  value: string;
  envName: 'RESEND_FROM_EVENTS' | 'RESEND_FROM_ADMIN' | 'RESEND_FROM';
};

/**
 * Sender for one mail stream.
 * Event inquiries use RESEND_FROM_EVENTS. Food-special review mail uses RESEND_FROM_ADMIN.
 * Either falls back to RESEND_FROM so older deploys keep sending.
 */
export function resendFromAddress(kind: ResendFromKind): ResendFromAddress | null {
  const envName = SPECIFIC_ENV[kind];
  const specific = process.env[envName]?.trim();
  if (specific) return { value: specific, envName };
  const legacy = process.env.RESEND_FROM?.trim();
  if (legacy) return { value: legacy, envName: 'RESEND_FROM' };
  return null;
}
