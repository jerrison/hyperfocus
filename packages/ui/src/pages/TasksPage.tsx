import { ListTodo } from 'lucide-react';
import { PlaceholderPage } from '../components/PlaceholderPage';

export function TasksPage() {
  return (
    <PlaceholderPage
      title="Tasks"
      description="Tasks, subtasks, habits, and the Stack — planned for a day and scheduled as blocks."
      icon={ListTodo}
      items={[
        'Task list grouped by season goal and support area',
        'Subtasks, estimates, deadlines, and recurrence',
        'Stack row with projected times',
        'Quick add and Spotlight capture',
      ]}
    />
  );
}
