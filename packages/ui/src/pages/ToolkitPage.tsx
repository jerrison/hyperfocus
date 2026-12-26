import { Wrench } from 'lucide-react';
import { PlaceholderPage } from '../components/PlaceholderPage';

export function ToolkitPage() {
  return (
    <PlaceholderPage
      title="Toolkit"
      description="Optional extensions: Distraction Blocking, Attention Budget, Top Thing, Reality Tracking, and Loops."
      icon={Wrench}
      items={[
        'Distraction Blocking and the Shield',
        'Attention Budget',
        'Top Thing',
        'Reality Tracking (desktop)',
      ]}
    />
  );
}
