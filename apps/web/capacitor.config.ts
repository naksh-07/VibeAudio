import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.vibeaudio.app',
  appName: 'VibeAudio',
  webDir: 'dist',
  android: {
    path: '../android',
    backgroundColor: '#151312',
    allowMixedContent: false
  },
  server: {
    androidScheme: 'https',
    cleartext: false
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true
    }
  }
};

export default config;
