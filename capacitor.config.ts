import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The installed Android app ships the built site inside the APK, so it opens
 * with no signal at the venue and still syncs through the public API (see
 * `.env.capacitor`, which points the shared roster at the live deployment).
 */
const config: CapacitorConfig = {
  appId: 'app.crusadetransport.coordinator',
  appName: 'Crusade Transport',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
  server: {
    // A secure local origin, so geolocation and clipboard work and the WebView
    // is a secure context like the website.
    androidScheme: 'https',
    hostname: 'localhost',
  },
};

export default config;
