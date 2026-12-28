import { useEffect, useState } from 'react';
import { toDateKey } from '@superfocus/core';

export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function useToday(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      const next = new Date();
      setNow((current) => (toDateKey(next) === toDateKey(current) ? current : next));
    }, intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
