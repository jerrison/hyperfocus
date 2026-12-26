import { BookOpen } from 'lucide-react';
import { PlaceholderPage } from '../components/PlaceholderPage';

export function JournalPage() {
  return (
    <PlaceholderPage
      title="Journal"
      description="Dated notes, reflections, and imported entries."
      icon={BookOpen}
      items={[
        'Journal entries with month filter and search',
        'Quick note capture',
        'Show on calendar',
        'Import and export',
      ]}
    />
  );
}
