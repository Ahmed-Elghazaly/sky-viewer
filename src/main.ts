/**
 * Entry point. Kept deliberately small: styles, the app, and an optional
 * service worker for offline use.
 */
import './styles.css';
import { App } from './app/App';

new App().start();

// Offline support where the host allows it. Sandboxed preview frames refuse
// service workers, which is fine: the app works without one.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* not available here */
    });
  });
}
