import { useEffect, useState } from 'react';
import { Download, WifiOff } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function PwaStatusBar() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  async function handleInstall() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  }

  if (isOnline && !installPrompt) return null;

  return (
    <div className="space-y-2" aria-live="polite">
      {!isOnline && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900"
        >
          <WifiOff className="h-4 w-4 shrink-0" />
          You are offline. Cached screens remain viewable; actions require internet.
        </div>
      )}

      {installPrompt && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pu-navy/20 bg-pu-navy-soft px-3.5 py-2 text-xs text-pu-navy">
          <span className="font-semibold">
            Install PU Padosi on your phone for faster QR handovers
          </span>
          <button
            type="button"
            onClick={() => void handleInstall()}
            className="inline-flex items-center gap-1 rounded-lg bg-pu-navy px-3 py-1 font-bold text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Install App
          </button>
        </div>
      )}
    </div>
  );
}
