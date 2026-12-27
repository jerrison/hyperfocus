import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { blockSchema, newBlockId, type Block } from '@superfocus/core';
import {
  BROWN_NOISE_DRIVE,
  BROWN_NOISE_HIGHPASS_HZ,
  BROWN_NOISE_LEAK_HZ,
  BROWN_NOISE_LIMIT_KNEE,
  BROWN_NOISE_LOWPASS_HZ,
  BROWN_NOISE_WIDTH,
} from './audio/brownNoise';
import { BlockCard } from './components/calendar/BlockCard';
import { FocusRing } from './components/focus/FocusRing';
import {
  ALL_DAY_ROW_HEIGHT,
  DRAG_THRESHOLD_PX,
  FIRST_HOUR,
  HOUR_HEIGHT,
  LANE_INDENT_PCT,
  LAST_HOUR,
  MAX_LANES,
  MIN_DURATION_HOURS,
  MIN_LANE_WIDTH_PCT,
  SNAP_HOURS,
  TIME_COLUMN_WIDTH,
  layoutDayBlocks,
} from './lib/calendar';
import { resolveGoalColors } from './lib/goalColors';
import { DEFAULT_RAIL_WIDTH, MAX_RAIL_WIDTH, MIN_RAIL_WIDTH, useUiStore } from './state/uiStore';

const tokensPath = ['packages/ui/src/styles/tokens.css', 'src/styles/tokens.css']
  .map((candidate) => resolve(process.cwd(), candidate))
  .find((candidate) => existsSync(candidate));
if (!tokensPath) throw new Error('tokens.css not found');
const tokensCss = readFileSync(tokensPath, 'utf8');
const lightTokens = tokensCss.slice(0, tokensCss.indexOf('.dark'));
const darkTokens = tokensCss.slice(tokensCss.indexOf('.dark'));

function block(overrides: Partial<Block> = {}): Block {
  return blockSchema.parse({
    id: newBlockId(),
    title: 'Deep work',
    notes: '',
    type: 'task',
    startTime: new Date(2026, 11, 27, 9, 0).toISOString(),
    endTime: new Date(2026, 11, 27, 10, 0).toISOString(),
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    recurrenceExceptions: [],
    excludedFromFocusScore: false,
    energyRating: null,
    reflection: null,
    ...overrides,
  });
}

function renderCard(heightHours: number, overrides: Partial<Block> = {}) {
  const colors = resolveGoalColors(null, false);
  return render(
    <BlockCard
      block={block(overrides)}
      occurrenceDate="2026-12-27"
      startHours={9}
      endHours={9 + heightHours}
      slot={{ left: 0, width: 100, zIndex: 1 }}
      hourHeight={72}
      clock24
      colors={colors}
      selected={false}
      dragging={false}
      onSelect={() => undefined}
      onPointerDownBody={() => undefined}
      onPointerDownResizeStart={() => undefined}
      onPointerDownResizeEnd={() => undefined}
      onToggleComplete={() => undefined}
    />,
  );
}

describe('mechanics: calendar layout constants', () => {
  it('uses a 72 px hour, 0-24 h grid, 64 px time column, 28 px all-day row and 0.25 h snap', () => {
    expect(HOUR_HEIGHT).toBe(72);
    expect(FIRST_HOUR).toBe(0);
    expect(LAST_HOUR).toBe(24);
    expect(MIN_DURATION_HOURS).toBe(0.25);
    expect(TIME_COLUMN_WIDTH).toBe(64);
    expect(ALL_DAY_ROW_HEIGHT).toBe(28);
    expect(SNAP_HOURS).toBe(0.25);
    expect(DRAG_THRESHOLD_PX).toBe(5);
  });

  it('lays out overlaps in 25% lanes, at most 6, never narrower than 20%, start then longest first', () => {
    expect(LANE_INDENT_PCT).toBe(25);
    expect(MAX_LANES).toBe(6);
    expect(MIN_LANE_WIDTH_PCT).toBe(20);
    const layout = layoutDayBlocks([
      { id: 'short', start: 9, end: 10 },
      { id: 'long', start: 9, end: 11 },
      { id: 'later', start: 9.5, end: 10.5 },
    ]);
    expect(layout.get('long')).toEqual({ left: 0, width: 100, zIndex: 1 });
    expect(layout.get('short')).toEqual({ left: 25, width: 75, zIndex: 2 });
    expect(layout.get('later')).toEqual({ left: 50, width: 50, zIndex: 3 });
    const many = layoutDayBlocks(
      Array.from({ length: 8 }, (_, index) => ({ id: `b${index}`, start: 9, end: 10 })),
    );
    expect(many.get('b6')).toEqual({ left: 80, width: 20, zIndex: 7 });
    expect(many.get('b7')).toEqual({ left: 80, width: 20, zIndex: 7 });
  });

  it('draws protected time full width behind other blocks with coloured hatching', () => {
    const layout = layoutDayBlocks([
      { id: 'protected', start: 9, end: 11, isProtected: true },
      { id: 'task', start: 9, end: 10 },
    ]);
    expect(layout.get('protected')).toEqual({ left: 0, width: 100, zIndex: 0 });
    expect(layout.get('task')).toEqual({ left: 0, width: 100, zIndex: 1 });
    const { container } = renderCard(2, { type: 'protected' });
    const card = container.querySelector('[data-block-id]') as HTMLElement;
    expect(card.style.backgroundImage).toContain('repeating-linear-gradient(135deg');
    expect(card.style.backgroundImage).toContain('color-mix(in oklch, currentcolor 22%, transparent 78%) 5px');
    expect(card.style.backgroundImage).toContain('6px');
    expect(card.style.borderStyle).toBe('dashed');
    expect(card.style.zIndex).toBe('0');
  });
});

describe('mechanics: block card thresholds', () => {
  it('is compact below 28 px, shows the time from 55 px and two title lines from 72 px', () => {
    const compact = renderCard(0.25);
    const compactCard = compact.container.querySelector('[data-block-id]') as HTMLElement;
    expect(compactCard.style.height).toBe('14px');
    expect(compactCard.textContent).not.toContain('09:00');
    expect(compactCard.querySelector('.truncate')).not.toBeNull();
    compact.unmount();

    const noTime = renderCard(0.5);
    const noTimeCard = noTime.container.querySelector('[data-block-id]') as HTMLElement;
    expect(noTimeCard.style.height).toBe('32px');
    expect(noTimeCard.textContent).not.toContain('09:00');
    noTime.unmount();

    const withTime = renderCard(1);
    const withTimeCard = withTime.container.querySelector('[data-block-id]') as HTMLElement;
    expect(withTimeCard.style.height).toBe('68px');
    expect(withTimeCard.textContent).toContain('09:00');
    expect(withTimeCard.querySelector('.line-clamp-2')).toBeNull();
    withTime.unmount();

    const twoLines = renderCard(1.25);
    const twoLinesCard = twoLines.container.querySelector('[data-block-id]') as HTMLElement;
    expect(twoLinesCard.style.height).toBe('86px');
    expect(twoLinesCard.querySelector('.line-clamp-2')).not.toBeNull();
  });
});

describe('mechanics: visual tokens', () => {
  it('uses the original layout tokens for the focus bar, calendar, windows and overlays', () => {
    expect(lightTokens).toContain('--sf-focus-bar-height: 44px;');
    expect(lightTokens).toContain('--sf-calendar-hour-height: 72px;');
    expect(lightTokens).toContain('--sf-calendar-time-column-width: 64px;');
    expect(lightTokens).toContain('--sf-window-min-width: 800px;');
    expect(lightTokens).toContain('--sf-window-min-height: 600px;');
    expect(lightTokens).toContain('--sf-shield-width: 420px;');
    expect(lightTokens).toContain('--sf-spotlight-width: 480px;');
    expect(lightTokens).toContain('--sf-floating-timer-min-width: 320px;');
    expect(lightTokens).toContain('--sf-floating-timer-max-width: 600px;');
  });

  it('shades sleep at 3% in light mode and 25% in dark mode', () => {
    expect(lightTokens).toContain('--calendar-sleep-overlay: oklch(20.5% 0.015 260 / 0.03);');
    expect(darkTokens).toContain('--calendar-sleep-overlay: oklch(0% 0 0 / 0.25);');
  });

  it('draws the focus gauge with a 4 px line', () => {
    const { container } = render(<FocusRing progress={0.5} />);
    const circles = container.querySelectorAll('circle');
    expect(circles[0]).toHaveAttribute('stroke-width', '4');
    expect(circles[1]).toHaveAttribute('stroke-width', '4');
  });

  it('starts on the week view with the 224 px rail (180-360 px) and archived goals hidden', () => {
    expect(DEFAULT_RAIL_WIDTH).toBe(224);
    expect(MIN_RAIL_WIDTH).toBe(180);
    expect(MAX_RAIL_WIDTH).toBe(360);
    const state = useUiStore.getState();
    expect(state.view).toBe('week');
    expect(state.railWidth).toBe(224);
    expect(state.showArchivedGoals).toBe(false);
    expect(state.showCompletedGoals).toBe(false);
    expect(state.rightPanelVisible).toBe(true);
  });

  it('uses the original brown-noise worklet parameters', () => {
    expect(BROWN_NOISE_LEAK_HZ).toBe(30);
    expect(BROWN_NOISE_DRIVE).toBe(0.023);
    expect(BROWN_NOISE_LIMIT_KNEE).toBe(0.7);
    expect(BROWN_NOISE_WIDTH).toBe(0.7);
    expect(BROWN_NOISE_LOWPASS_HZ).toBe(1000);
    expect(BROWN_NOISE_HIGHPASS_HZ).toBe(20);
  });
});
