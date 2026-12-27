import type { CSSProperties } from 'react';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import {
  Activity01Icon,
  BookOpen01Icon,
  Briefcase01Icon,
  BulbIcon,
  Calendar01Icon,
  ChartLineIcon,
  CodeIcon,
  Compass,
  DollarCircleIcon,
  Flag01Icon,
  HeartIcon,
  InboxIcon,
  Rocket01Icon,
  SparklesIcon,
  StarIcon,
  Target01Icon,
  Timer01Icon,
  UsersIcon,
  Wrench01Icon,
} from '@hugeicons/core-free-icons';

export type { IconSvgElement };

export interface IconProps {
  icon: IconSvgElement;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}

export function Icon({ icon, size = 16, strokeWidth = 1.5, className, style }: IconProps) {
  return <HugeiconsIcon icon={icon} size={size} strokeWidth={strokeWidth} className={className} style={style} />;
}

const GOAL_ICONS: Record<string, IconSvgElement> = {
  users: UsersIcon,
  chart: ChartLineIcon,
  code: CodeIcon,
  heart: HeartIcon,
  inbox: InboxIcon,
  dollar: DollarCircleIcon,
  activity: Activity01Icon,
  flag: Flag01Icon,
  target: Target01Icon,
  star: StarIcon,
  rocket: Rocket01Icon,
  bulb: BulbIcon,
  book: BookOpen01Icon,
  briefcase: Briefcase01Icon,
  sparkles: SparklesIcon,
  timer: Timer01Icon,
  calendar: Calendar01Icon,
  wrench: Wrench01Icon,
  compass: Compass,
};

export const GOAL_ICON_IDS = Object.keys(GOAL_ICONS);

export function goalIcon(name: string): IconSvgElement {
  return GOAL_ICONS[name] ?? Flag01Icon;
}
