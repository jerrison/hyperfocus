export interface GoalColors {
  eventColor: string;
  eventSelectedColor: string;
  lineColor: string;
  textColor: string;
}

interface PaletteEntry {
  light: GoalColors;
  dark: GoalColors;
}

export const GOAL_PALETTE: Record<string, PaletteEntry> = {
  blue: {
    light: { eventColor: '#dbeafe', eventSelectedColor: '#3b82f6', lineColor: '#3b82f6', textColor: '#1d4ed8' },
    dark: {
      eventColor: 'rgba(30, 64, 175, 0.8)',
      eventSelectedColor: 'rgba(30, 58, 138, 1)',
      lineColor: '#3b82f6',
      textColor: '#dbeafe',
    },
  },
  green: {
    light: { eventColor: '#dcfce7', eventSelectedColor: '#22c55e', lineColor: '#22c55e', textColor: '#15803d' },
    dark: {
      eventColor: 'rgba(4, 120, 87, 0.8)',
      eventSelectedColor: 'rgba(6, 78, 59, 1)',
      lineColor: '#22c55e',
      textColor: '#dcfce7',
    },
  },
  purple: {
    light: { eventColor: '#f3e8ff', eventSelectedColor: '#a855f7', lineColor: '#a855f7', textColor: '#7e22ce' },
    dark: {
      eventColor: 'rgba(109, 40, 217, 0.8)',
      eventSelectedColor: 'rgba(91, 33, 182, 1)',
      lineColor: '#a855f7',
      textColor: '#f3e8ff',
    },
  },
  yellow: {
    light: { eventColor: '#fef9c3', eventSelectedColor: '#eab308', lineColor: '#eab308', textColor: '#a16207' },
    dark: {
      eventColor: 'rgba(180, 83, 9, 0.8)',
      eventSelectedColor: 'rgba(120, 53, 15, 1)',
      lineColor: '#eab308',
      textColor: '#fef9c3',
    },
  },
  red: {
    light: { eventColor: '#fee2e2', eventSelectedColor: '#ef4444', lineColor: '#ef4444', textColor: '#b91c1c' },
    dark: {
      eventColor: 'rgba(185, 28, 28, 0.8)',
      eventSelectedColor: 'rgba(127, 29, 29, 1)',
      lineColor: '#ef4444',
      textColor: '#fee2e2',
    },
  },
  orange: {
    light: { eventColor: '#ffedd5', eventSelectedColor: '#f97316', lineColor: '#f97316', textColor: '#c2410c' },
    dark: {
      eventColor: 'rgba(194, 65, 12, 0.8)',
      eventSelectedColor: 'rgba(124, 45, 18, 1)',
      lineColor: '#f97316',
      textColor: '#ffedd5',
    },
  },
  pink: {
    light: { eventColor: '#fce7f3', eventSelectedColor: '#ec4899', lineColor: '#ec4899', textColor: '#be185d' },
    dark: {
      eventColor: 'rgba(190, 24, 93, 0.8)',
      eventSelectedColor: 'rgba(131, 24, 67, 1)',
      lineColor: '#ec4899',
      textColor: '#fce7f3',
    },
  },
  teal: {
    light: { eventColor: '#ccfbf1', eventSelectedColor: '#14b8a6', lineColor: '#14b8a6', textColor: '#0f766e' },
    dark: {
      eventColor: 'rgba(15, 118, 110, 0.8)',
      eventSelectedColor: 'rgba(19, 78, 74, 1)',
      lineColor: '#14b8a6',
      textColor: '#ccfbf1',
    },
  },
  indigo: {
    light: { eventColor: '#e0e7ff', eventSelectedColor: '#6366f1', lineColor: '#6366f1', textColor: '#4338ca' },
    dark: {
      eventColor: 'rgba(67, 56, 202, 0.8)',
      eventSelectedColor: 'rgba(49, 46, 129, 1)',
      lineColor: '#6366f1',
      textColor: '#e0e7ff',
    },
  },
  gray: {
    light: { eventColor: '#f5f5f4', eventSelectedColor: '#78716c', lineColor: '#78716c', textColor: '#44403c' },
    dark: {
      eventColor: 'rgba(75, 85, 99, 0.8)',
      eventSelectedColor: 'rgba(31, 41, 55, 1)',
      lineColor: '#78716c',
      textColor: '#f5f5f4',
    },
  },
};

export const NEUTRAL_COLORS: PaletteEntry = {
  light: { eventColor: '#faf9f7', eventSelectedColor: '#78716c', lineColor: '#e7e5e4', textColor: '#57534e' },
  dark: {
    eventColor: 'rgba(87, 83, 78, 0.3)',
    eventSelectedColor: '#57534e',
    lineColor: '#78716c',
    textColor: '#d6d3d1',
  },
};

export const GOAL_COLOR_IDS = Object.keys(GOAL_PALETTE);

export function resolveGoalColors(colorId: string | null | undefined, isDark: boolean): GoalColors {
  if (!colorId) return isDark ? NEUTRAL_COLORS.dark : NEUTRAL_COLORS.light;
  const entry = GOAL_PALETTE[colorId];
  if (entry) return isDark ? entry.dark : entry.light;
  if (/^#[0-9a-f]{6}$/i.test(colorId)) {
    return isDark
      ? {
          eventColor: `color-mix(in oklab, ${colorId} 30%, #1b1e26)`,
          eventSelectedColor: colorId,
          lineColor: colorId,
          textColor: '#f5f5f4',
        }
      : {
          eventColor: `color-mix(in oklab, ${colorId} 16%, white)`,
          eventSelectedColor: colorId,
          lineColor: colorId,
          textColor: `color-mix(in oklab, ${colorId} 70%, black)`,
        };
  }
  return isDark ? NEUTRAL_COLORS.dark : NEUTRAL_COLORS.light;
}
