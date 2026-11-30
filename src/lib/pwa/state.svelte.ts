import { useRegisterSW } from 'virtual:pwa-register/svelte';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function createPwaController() {
  let isOnline = $state(typeof navigator !== 'undefined' ? navigator.onLine : true);
  let isInstalled = $state(false);
  let isIOS = $state(false);
  let deferredPrompt = $state<BeforeInstallPromptEvent | null>(null);
  let showIOSGuide = $state(false);

  const sw = useRegisterSW({
    onRegisterError(err) {
      console.warn('Service worker registration error:', err);
    },
  });

  function init(): () => void {
    if (typeof window === 'undefined') return () => {};

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    isInstalled = standalone;

    const ua = window.navigator.userAgent.toLowerCase();
    isIOS = /iphone|ipad|ipod/.test(ua);

    const onOnline = () => {
      isOnline = true;
    };
    const onOffline = () => {
      isOnline = false;
    };
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      deferredPrompt = e as BeforeInstallPromptEvent;
    };
    const onInstalled = () => {
      isInstalled = true;
      deferredPrompt = null;
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }

  async function install(): Promise<boolean> {
    if (isIOS) {
      showIOSGuide = true;
      return false;
    }
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      isInstalled = true;
      deferredPrompt = null;
      return true;
    }
    return false;
  }

  return {
    get isOnline() {
      return isOnline;
    },
    get isInstalled() {
      return isInstalled;
    },
    get isIOS() {
      return isIOS;
    },
    get canInstall() {
      return !isInstalled && (Boolean(deferredPrompt) || isIOS);
    },
    get showIOSGuide() {
      return showIOSGuide;
    },
    set showIOSGuide(val: boolean) {
      showIOSGuide = val;
    },
    needRefresh: sw.needRefresh,
    updateServiceWorker: sw.updateServiceWorker,
    init,
    install,
  };
}
