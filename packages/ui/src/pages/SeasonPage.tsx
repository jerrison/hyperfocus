import { Compass } from 'lucide-react';
import { PlaceholderPage } from '../components/PlaceholderPage';

export function SeasonPage() {
  return (
    <PlaceholderPage
      title="Season"
      description="Season planning, the manifesto, season goals, and the coach."
      icon={Compass}
      items={[
        'Season planning flow and manifesto signing',
        'Season goals and milestones',
        'Coach read, loops, and daily syncs',
        'Season wrap and next-season planning',
      ]}
    />
  );
}
