import { useEffect, useRef } from 'react';
import { cn } from '../../lib/cn';

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

export interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

export function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      event.stopPropagation();
    };
    const close = () => onCloseRef.current();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  if (!menu) return null;
  const width = 220;
  const height = menu.items.length * 32 + 12;
  const left = typeof window === 'undefined' ? menu.x : Math.max(8, Math.min(menu.x, window.innerWidth - width - 8));
  const top = typeof window === 'undefined' ? menu.y : Math.max(8, Math.min(menu.y, window.innerHeight - height - 8));

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Context menu"
      data-testid="context-menu"
      className="fixed z-[60] min-w-[200px] rounded-xl border border-overlay-border bg-popover p-1.5 text-popover-foreground shadow-lg"
      style={{ left, top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          data-menu-item={item.id}
          disabled={item.disabled}
          onClick={() => {
            item.onSelect();
            onClose();
          }}
          className={cn(
            'flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-body transition-colors hover:bg-overlay-hover focus-visible:bg-overlay-hover focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
            item.destructive ? 'text-destructive-text' : 'text-popover-foreground',
          )}
        >
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.shortcut ? (
            <kbd className="shrink-0 font-sans text-caption text-muted-foreground">{item.shortcut}</kbd>
          ) : null}
        </button>
      ))}
    </div>
  );
}
