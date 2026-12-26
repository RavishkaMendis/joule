// The client's own fail-closed check: nothing leaves the phone without a
// recorded "Allow", whichever screen, retry or background job is asking.
// The database is imported lazily so this module loads in plain Node tests.

import { hasAiConsent } from '../aiConsent';

export async function aiSendAllowed(): Promise<boolean> {
  try {
    const { getDatabase } = await import('../db');
    return await hasAiConsent(await getDatabase());
  } catch (err) {
    console.error('[ai] could not read consent, not sending', err);
    return false;
  }
}
