import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'me.superfocus.clone',
  appName: 'Superfocus Clone',
  webDir: '../../packages/ui/dist/web',
  server: {
    androidScheme: 'https',
  },
};

export default config;
