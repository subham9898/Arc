import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.arc.app',
  appName: 'Arc',
  webDir: 'capacitor-dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_icon_config_sample',
      iconColor: '#2358D8',
      sound: 'alarm.wav',
    },
  },
};

export default config;
