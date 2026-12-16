import type { AppState } from '../core/types';

/**
 * Pure presentation helpers for the shell: when the Scan button is armed.
 * No DOM.
 */

/** Scan is armed whenever an input (camera or demo page) is running. */
export function scanArmed(state: AppState): boolean {
  return ['live', 'ready', 'hovering', 'committing', 'speaking', 'defining'].includes(state);
}
