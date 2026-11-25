import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { NowProvider, StoreProvider } from './lib/store';
import './styles.css';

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
    <NowProvider>
      <StoreProvider>
        <App />
      </StoreProvider>
    </NowProvider>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline caching is a bonus; the app works without it */
    });
  });
}
