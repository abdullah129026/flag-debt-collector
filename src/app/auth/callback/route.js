import { NextResponse } from 'next/server';
import { serverClient, service } from '@/lib/supabase';
import { readClaims, claimCookieValue } from '@/lib/auth';
import { attachClaims } from '@/lib/db-api';
import { safeNextPath } from '@/lib/next-path';
import { log, logError } from '@/lib/log';

// Magic-link callback: exchanges the code for a session, attaches every
// anonymous scan the claim cookie names to the new account, redirects.
// First sign-in (new account) is the signup_completed analytics event;
// the client fires it from the landing page's callback handling in phase-4.
export async function GET(request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = safeNextPath(url.searchParams.get('next'));
  const login = new URL('/login', url.origin);
  if (!code) {
    login.searchParams.set('error', 'expired');
    return NextResponse.redirect(login);
  }

  // Build the redirect response first: the session cookies the exchange
  // sets must land on it, or the sign-in is lost.
  const dest = new URL(next, url.origin);
  const response = NextResponse.redirect(dest);
  const sb = serverClient(request, response);
  if (!sb) {
    login.searchParams.set('error', 'send_failed');
    return NextResponse.redirect(login);
  }

  const { data, error } = await sb.auth.exchangeCodeForSession(code);
  if (error || !data || !data.user) {
    logError('auth.callback_exchange_failed', error, {});
    login.searchParams.set('error', 'expired');
    return NextResponse.redirect(login);
  }

  const userId = data.user.id;
  const claims = readClaims(request);
  let attached = 0;
  if (Object.keys(claims).length > 0) {
    const svc = service();
    if (svc) {
      const result = await attachClaims(svc, userId, claims);
      attached = result.attached;
      for (const { scan_id, error: attachError } of result.errors) {
        logError('auth.claim_attach_failed', attachError, { scan_id });
      }
    }
  }

  log('auth.callback_ok', { scans_attached: attached });
  // Keep the claim cookie: the public report still needs it for owner actions.
  response.cookies.set('fdc_claims', claimCookieValue(claims), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
