export const STATS_SECTIONS = [
  { id: 'coach-read', label: 'Coach read' },
  { id: 'focus-score', label: 'Focus score' },
  { id: 'focused-time', label: 'Focused time' },
  { id: 'focus-quality', label: 'Focus quality' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'energy', label: 'Energy' },
  { id: 'where-time-went', label: 'Where time went' },
  { id: 'focus-by-day', label: 'Focus by day' },
  { id: 'habits', label: 'Habits' },
] as const;

export type StatsSectionId = (typeof STATS_SECTIONS)[number]['id'];

const STATS_SECTION_IDS: readonly string[] = STATS_SECTIONS.map((section) => section.id);

export function isStatsSectionId(value: string): value is StatsSectionId {
  return STATS_SECTION_IDS.includes(value);
}
