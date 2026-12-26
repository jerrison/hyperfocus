import { Sparkles } from 'lucide-react';
import { PlaceholderPage } from '../components/PlaceholderPage';

export function CoachPage() {
  return (
    <PlaceholderPage
      title="Coach"
      description="The in-app guide that reviews progress, runs daily syncs and loops, and proposes plan changes."
      icon={Sparkles}
      items={[
        'Daily and weekly syncs',
        'Coach read and suggestions',
        'Loops and routines',
        'Local-first replacement for hosted coach features',
      ]}
    />
  );
}
