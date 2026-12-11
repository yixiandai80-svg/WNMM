import React, { useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer"
        title="Install ShweNovel as an App"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-200 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
          title="Install ShweNovel on iPhone or iPad"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-stone-900 p-5 border border-stone-200 dark:border-stone-800 shadow-xl"
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-base font-bold text-stone-900 dark:text-stone-100">
                  Install ShweNovel on iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-2.5 text-sm text-stone-600 dark:text-stone-300">
                <li className="flex items-start gap-2">
                  <span className="font-semibold text-stone-900 dark:text-stone-100">
                    1.
                  </span>
                  <span className="flex items-center gap-1 flex-wrap">
                    Tap the{' '}
                    <strong className="text-stone-900 dark:text-stone-100 inline-flex items-center gap-1">
                      <Share className="w-3.5 h-3.5" /> Share
                    </strong>{' '}
                    button in Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-semibold text-stone-900 dark:text-stone-100">
                    2.
                  </span>
                  <span>
                    Scroll down and tap{' '}
                    <strong className="text-stone-900 dark:text-stone-100">
                      Add to Home Screen
                    </strong>
                    .
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-semibold cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div className="fixed bottom-18 md:bottom-4 left-4 z-40 flex items-center gap-2 rounded-xl border border-amber-300 dark:border-amber-700/80 bg-amber-50/95 dark:bg-amber-950/95 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200 shadow-lg backdrop-blur-xs">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode — Saved chapters remain readable</span>
    </div>
  );
};
