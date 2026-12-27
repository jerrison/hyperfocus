import { Toaster as SonnerToaster } from 'sonner';
import { useUiStore } from '../../state/uiStore';

export function Toaster() {
  const theme = useUiStore((state) => state.theme);
  return <SonnerToaster theme={theme} position="bottom-right" />;
}
