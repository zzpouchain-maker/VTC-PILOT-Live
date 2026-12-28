import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

// Capture beforeinstallprompt globally before React mounts so it is never missed
// and stays synchronized across all mounted install buttons (header, sidebar, auth).
let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalIsInstalled = false;
let listenersInitialized = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((fn) => fn());
}

function checkIsNativeAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (Boolean((window as unknown as { VtcPilotNative?: unknown }).VtcPilotNative)) {
    return true;
  }
  if (typeof document !== 'undefined' && document.referrer.startsWith('android-app://')) {
    return true;
  }
  return false;
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
    checkIsNativeAndroidApp()
  );
}

function ensureGlobalListeners() {
  if (listenersInitialized || typeof window === 'undefined') return;
  listenersInitialized = true;
  globalIsInstalled = checkIsStandalone();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    globalIsInstalled = true;
    globalDeferredPrompt = null;
    notifySubscribers();
  });

  try {
    const mq = window.matchMedia('(display-mode: standalone)');
    const onChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) {
        globalIsInstalled = true;
        globalDeferredPrompt = null;
        notifySubscribers();
      }
    };
    mq.addEventListener?.('change', onChange);
  } catch {
    // Ignore older browsers without MediaQueryList.addEventListener
  }
}

// Run immediately at module load time so early beforeinstallprompt events are captured
ensureGlobalListeners();

export function usePWAInstall() {
  ensureGlobalListeners();

  const [, forceUpdate] = useState(0);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);

  useEffect(() => {
    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));
    setIsAndroid(/android/.test(ua));

    if (checkIsStandalone() && !globalIsInstalled) {
      globalIsInstalled = true;
      globalDeferredPrompt = null;
    }

    const rerender = () => forceUpdate((n) => n + 1);
    subscribers.add(rerender);
    window.addEventListener('vtc-native-bridge-ready', rerender);
    return () => {
      subscribers.delete(rerender);
      window.removeEventListener('vtc-native-bridge-ready', rerender);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = globalDeferredPrompt;
    if (!promptEvent) return 'unavailable';

    // A BeforeInstallPromptEvent can only be used once: always clear it so stale
    // references can never block future taps.
    globalDeferredPrompt = null;
    notifySubscribers();

    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        globalIsInstalled = true;
        notifySubscribers();
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    }
  };

  return {
    isInstallable: Boolean(globalDeferredPrompt),
    isInstalled: globalIsInstalled,
    isNativeApp: checkIsNativeAndroidApp(),
    isIOS,
    isAndroid,
    install,
  };
}
