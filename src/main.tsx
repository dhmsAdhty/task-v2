import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register hardened Service Worker for app shell caching & PWA installability
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const isLocal =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (window.location.protocol === 'https:' || isLocal) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .catch(() => {
          // Silently ignore inside restricted preview sandboxes
        });
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
