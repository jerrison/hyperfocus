import type { CoachGoalLine, CoachRead } from '@superfocus/core';

export function coachReadTone(status: CoachRead['status'], variant: 'surface' | 'soft' = 'surface'): string {
  if (status === 'on_track') return variant === 'soft' ? 'bg-success/15 text-success-text' : 'bg-success-surface text-success-text';
  if (status === 'needs_some_adjustments') {
    return variant === 'soft' ? 'bg-warning/15 text-warning-text' : 'bg-warning-surface text-warning-text';
  }
  return variant === 'soft' ? 'bg-destructive/15 text-destructive-text' : 'bg-destructive-surface text-destructive-text';
}

export function coachGoalTone(status: CoachGoalLine['status']): string {
  if (status === 'on_track') return 'bg-success-strong';
  if (status === 'needs_attention') return 'bg-warning-strong';
  return 'bg-destructive';
}
