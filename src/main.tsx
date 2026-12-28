import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

const isAndroidWebView =
  typeof window !== 'undefined' &&
  (Boolean((window as unknown as { AndroidBridge?: unknown }).AndroidBridge) ||
    Boolean((window as unknown as { VtcPilotNative?: unknown }).VtcPilotNative) ||
    /\bwv\b/i.test(navigator.userAgent));

if (isAndroidWebView && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    .catch(() => {
      // Ignore unregister errors inside WebView
    });
} else {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(<App />);
