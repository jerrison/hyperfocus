import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useNow, useToday } from './useNow';

afterEach(() => {
  vi.useRealTimers();
});

describe('useNow', () => {
  it('updates every interval', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 28, 11, 59, 0));
    const { result } = renderHook(() => useNow());
    const first = result.current;
    act(() => {
      vi.setSystemTime(new Date(2026, 11, 28, 12, 0, 0));
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.getTime()).not.toBe(first.getTime());
    expect(result.current.getHours()).toBe(12);
  });
});

describe('useToday', () => {
  it('keeps the same timestamp within a day and updates when the date changes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 28, 12, 0, 0));
    const { result } = renderHook(() => useToday());
    const first = result.current;
    act(() => {
      vi.setSystemTime(new Date(2026, 11, 28, 12, 0, 30));
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe(first);
    act(() => {
      vi.setSystemTime(new Date(2026, 11, 28, 23, 59, 30));
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.getDate()).toBe(29);
  });
});
