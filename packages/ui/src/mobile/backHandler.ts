import { useEffect, useRef } from 'react';

type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

export function useBackHandler(handler: BackHandler | null): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const active = handler !== null;
  useEffect(() => {
    if (!active) return;
    const entry: BackHandler = () => handlerRef.current?.() ?? false;
    handlers.push(entry);
    return () => {
      const index = handlers.lastIndexOf(entry);
      if (index >= 0) handlers.splice(index, 1);
    };
  }, [active]);
}

export function dispatchBack(): boolean {
  for (let index = handlers.length - 1; index >= 0; index -= 1) {
    const handler = handlers[index];
    if (handler && handler()) return true;
  }
  return false;
}

export function resetBackHandlersForTests(): void {
  handlers.length = 0;
}
