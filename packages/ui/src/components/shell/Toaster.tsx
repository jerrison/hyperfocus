import { Toaster as SonnerToaster } from 'sonner';
import { useUiStore } from '../../state/uiStore';

export function Toaster({
  position = 'bottom-right',
  passThrough = false,
}: { position?: 'bottom-right' | 'top-center'; passThrough?: boolean } = {}) {
  const theme = useUiStore((state) => state.theme);
  return (
    <SonnerToaster
      theme={theme}
      position={position}
      offset={position === 'top-center' ? { top: 80 } : undefined}
      mobileOffset={position === 'top-center' ? { top: 80 } : undefined}
      toastOptions={passThrough ? { style: { pointerEvents: 'none' } } : undefined}
    />
  );
}
