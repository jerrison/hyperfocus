import { Timer } from 'lucide-react';
import { PlaceholderPage } from '../components/PlaceholderPage';

export function FocusPage() {
  return (
    <PlaceholderPage
      title="Focus"
      description="Focus sessions, break rhythms, the floating timer, and the focus score."
      icon={Timer}
      items={[
        'Focus bar and session summary',
        'Break rhythms 25/5, 50/10, and 90/15',
        'Floating timer window and tray controls',
        'Focus score and history',
      ]}
    />
  );
}
