// runAction — wrap every user-triggered save, delete or start. A rejected
// promise behind `void handleSave()` used to be invisible: the person tapped,
// nothing happened, and nothing said why.

import { showToast } from './toast';

/** Runs `action`; on failure shows "Couldn't {what}. Please try again." and returns false. Never throws. */
export async function runAction(what: string, action: () => Promise<unknown> | unknown): Promise<boolean> {
  try {
    await action();
    return true;
  } catch (e) {
    console.error(`[runAction] ${what}`, e);
    showToast(`Couldn\u2019t ${what}. Please try again.`);
    return false;
  }
}
