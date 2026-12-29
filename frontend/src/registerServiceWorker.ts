/** Registers the service worker that makes the web app installable. */
export function registerServiceWorker(
  env: { PROD: boolean; MODE: string },
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
) {
  // Development uses Vite's live server and the demo build is a single file.
  if (!env.PROD || env.MODE === 'demo' || !nav || !('serviceWorker' in nav)) return false;
  const register = () => {
    nav.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
      // Installability is optional; the app works without it.
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
  return true;
}
