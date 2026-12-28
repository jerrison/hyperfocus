import { useEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { CheckIcon } from '@hugeicons/core-free-icons';
import type { Block, DateKey } from '@superfocus/core';
import { formatTimeRange, type SlotLayout } from '../../lib/calendar';
import { cn } from '../../lib/cn';
import type { GoalColors } from '../../lib/goalColors';
import { Icon } from '../../lib/icons';
import { useUiStore } from '../../state/uiStore';

export interface BlockCardProps {
  block: Block;
  occurrenceDate: DateKey;
  startHours: number;
  endHours: number;
  slot: SlotLayout;
  hourHeight: number;
  clock24: boolean;
  colors: GoalColors;
  selected: boolean;
  dragging: boolean;
  onSelect: () => void;
  onPointerDownBody: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerDownResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerDownResizeEnd: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToggleComplete: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onContextMenu?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  showCompleteButton?: boolean;
  compact?: boolean;
}

export function BlockCard({
  block,
  occurrenceDate,
  startHours,
  endHours,
  slot,
  hourHeight,
  clock24,
  colors,
  selected,
  dragging,
  onSelect,
  onPointerDownBody,
  onPointerDownResizeStart,
  onPointerDownResizeEnd,
  onToggleComplete,
  onPointerEnter,
  onPointerLeave,
  onContextMenu,
  showCompleteButton = true,
  compact: compactLayout = false,
}: BlockCardProps) {
  const blockIdRef = useRef(block.id);
  blockIdRef.current = block.id;
  const occurrenceDateRef = useRef(occurrenceDate);
  occurrenceDateRef.current = occurrenceDate;
  useEffect(
    () => () => {
      const hovered = useUiStore.getState().hoveredBlock;
      if (hovered && hovered.blockId === blockIdRef.current && hovered.occurrenceDate === occurrenceDateRef.current) {
        useUiStore.getState().setHoveredBlock(null);
      }
    },
    [],
  );
  const isProtected = block.type === 'protected';
  const durationHours = Math.max(endHours - startHours, 0.25);
  const rawHeight = durationHours * hourHeight;
  const height = isProtected ? rawHeight : Math.max(rawHeight - 4, 12);
  const top = isProtected ? startHours * hourHeight : startHours * hourHeight + 2;
  const compact = height < 28;
  const showTime = height >= 55;
  const twoLines = height >= 72;
  const isTask = block.type === 'task' || block.type === 'habit';
  const label = `${block.title}, ${formatTimeRange(startHours * 60, endHours * 60, clock24)}`;

  const style: CSSProperties = isProtected
    ? {
        top,
        height,
        left: 0,
        width: '100%',
        zIndex: 0,
        backgroundColor: `color-mix(in oklch, ${colors.lineColor} 8%, transparent)`,
        borderColor: colors.lineColor,
        borderStyle: 'dashed',
        color: colors.textColor,
        backgroundImage:
          'repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in oklch, currentColor 22%, transparent) 5px 6px)',
      }
    : {
        top,
        height,
        left: compactLayout ? `${slot.left}%` : `calc(${slot.left}% + 2px)`,
        width: compactLayout ? `${slot.width}%` : `calc(${slot.width}% - 4px)`,
        zIndex: dragging ? 40 : slot.zIndex,
        backgroundColor: selected ? colors.eventSelectedColor : colors.eventColor,
        borderColor: selected ? colors.eventSelectedColor : colors.lineColor,
        color: selected ? '#ffffff' : colors.textColor,
      };

  return (
    <div
      data-block-id={block.id}
      data-block-type={block.type}
      data-occurrence-date={occurrenceDate}
      data-ritual={block.ritual ?? undefined}
      onPointerDown={onPointerDownBody}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onContextMenu={(event) => {
        if (!onContextMenu) return;
        event.preventDefault();
        event.stopPropagation();
        onContextMenu(event);
      }}
      className={cn(
        'pointer-events-auto absolute cursor-pointer overflow-hidden rounded-md border text-left transition-colors select-none',
        dragging && 'shadow-lg',
        block.isCompleted && !isProtected && 'opacity-80',
      )}
      style={style}
    >
      {!isProtected ? (
        <>
          <div
            className={cn('absolute inset-x-0 top-0 z-10 cursor-ns-resize', compact ? 'h-1' : 'h-1.5')}
            onPointerDown={onPointerDownResizeStart}
          />
          <div
            className={cn('absolute inset-x-0 bottom-0 z-10 cursor-ns-resize', compact ? 'h-1' : 'h-1.5')}
            onPointerDown={onPointerDownResizeEnd}
          />
        </>
      ) : null}
      <button
        type="button"
        data-block-select=""
        aria-label={label}
        aria-pressed={selected}
        onClick={onSelect}
        className="absolute inset-0 z-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      />
      <div
        className={cn(
          'pointer-events-none relative flex h-full flex-col overflow-hidden',
          compact ? 'justify-center px-2' : showTime ? 'px-3 py-2' : 'px-2 py-1',
        )}
      >
        <span
          className={cn(
            'min-w-0 font-medium',
            compact ? 'truncate text-micro' : twoLines ? 'line-clamp-2 text-body break-words' : 'truncate text-body',
            block.isCompleted && !isProtected && 'line-through decoration-1',
          )}
        >
          {block.title}
        </span>
        {showTime ? (
          <span className="mt-0.5 truncate text-micro opacity-70">
            {formatTimeRange(startHours * 60, endHours * 60, clock24)}
          </span>
        ) : null}
      </div>
      {isTask && !compact && showCompleteButton ? (
        <button
          type="button"
          aria-label={block.isCompleted ? `Reopen ${block.title}` : `Complete ${block.title}`}
          aria-pressed={block.isCompleted}
          onClick={(event) => {
            event.stopPropagation();
            onToggleComplete();
          }}
          onPointerDown={(event) => event.stopPropagation()}
          className="absolute right-0 bottom-0 z-20 flex size-12 cursor-pointer items-center justify-center"
        >
          <span
            className="flex size-4 items-center justify-center rounded-full border"
            style={{
              borderColor: 'color-mix(in oklch, currentColor 45%, transparent)',
              backgroundColor: block.isCompleted ? 'currentColor' : 'transparent',
            }}
          >
            <Icon
              icon={CheckIcon}
              size={10}
              className={block.isCompleted ? '' : 'opacity-0'}
              style={block.isCompleted ? { color: colors.eventColor } : undefined}
            />
          </span>
        </button>
      ) : null}
    </div>
  );
}
