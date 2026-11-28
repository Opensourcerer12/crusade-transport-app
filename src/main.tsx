import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AuthProvider } from './lib/auth';
import { captureInvite } from './lib/invite';
import { NowProvider, StoreProvider } from './lib/store';
import { applyTheme, loadThemeChoice, watchSystemTheme } from './lib/theme';
import './styles.css';

// index.html sets this before the first paint; this keeps it right if storage
// was cleared and follows the device while "Match device" is chosen.
applyTheme(loadThemeChoice());
watchSystemTheme();

// An invite link carries the code in the address; remember it before the first
// render so the sign-in screen and the roster both know about it.
captureInvite();

// Flex `gap` only works from Chromium 84; EMUI 9's browser is Chromium 66.
// Measure it once, then let the stylesheet fall back to margins where needed.
const probe = document.createElement('div');
probe.style.cssText = 'position:absolute;visibility:hidden;display:flex;gap:2px';
const first = document.createElement('div');
const second = document.createElement('div');
first.style.cssText = 'width:8px;height:1px';
second.style.cssText = 'width:8px;height:1px';
probe.appendChild(first);
probe.appendChild(second);
document.body.appendChild(probe);
const hasFlexGap = second.getBoundingClientRect().left > first.getBoundingClientRect().left + 4;
probe.remove();
document.documentElement.classList.toggle('no-flex-gap', !hasFlexGap);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <NowProvider>
        <StoreProvider>
          <App />
        </StoreProvider>
      </NowProvider>
    </AuthProvider>
  </StrictMode>,
);

// The installed app carries its own copy of these files, so an offline cache on
// top of them would only risk serving a stale build after an app update.
const capacitor = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
  .Capacitor;
const isNativeApp = Boolean(capacitor?.isNativePlatform?.());

if (import.meta.env.PROD && 'serviceWorker' in navigator && !isNativeApp) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline caching is a bonus; the app works without it */
    });
  });
}
