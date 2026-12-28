import { describe, expect, it } from 'vitest';
import { focusChronometerBase } from './useMobileNative';

describe('focusChronometerBase', () => {
  it('excludes paused time by anchoring the chronometer to active elapsed time', () => {
    expect(focusChronometerBase('active', 10 * 60_000, 1_000_000_000)).toBe(1_000_000_000 - 600_000);
    expect(focusChronometerBase('paused', 10 * 60_000, 1_000_000_000)).toBe(1_000_000_000 - 600_000);
  });

  it('returns null when no focus session is active', () => {
    expect(focusChronometerBase('idle', 0, 1_000_000_000)).toBeNull();
  });
});
