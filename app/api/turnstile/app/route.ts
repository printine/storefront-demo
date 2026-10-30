import type {NextRequest} from 'next/server';
import {publicTurnstileConfig, turnstileFailure, TurnstileError} from '@/lib/server/turnstile';
import {appTurnstilePage} from '@/lib/server/app-turnstile-page';

export const runtime = 'nodejs';

/** Public same-origin widget host. It never accepts credentials or creates sessions. */
export function GET(request: NextRequest) {
  try {
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some(key => !['action', 'state', 'lang'].includes(key) || query.getAll(key).length !== 1)) {
      throw new TurnstileError('Invalid verification request.', 400);
    }
    const action = query.get('action'), state = query.get('state'), language = query.get('lang') ?? 'en';
    if (!['customer_login', 'customer_registration'].includes(action ?? '') || !state || !/^[a-f0-9]{32}$/.test(state) || !['en', 'zh-CN'].includes(language)) {
      throw new TurnstileError('Invalid verification request.', 400);
    }
    const config = publicTurnstileConfig(action as 'customer_login' | 'customer_registration');
    if (!config.required) throw new TurnstileError('Security settings changed. Please try again.', 409);
    return appTurnstilePage(config, state, language === 'zh-CN');
  } catch (cause) {
    return turnstileFailure(cause);
  }
}
