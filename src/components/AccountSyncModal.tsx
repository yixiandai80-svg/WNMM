import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  Cloud,
  CloudCheck,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { BookMeta } from '../types/novel';
import {
  listCloudBooks,
  type CloudBookSummary,
  type SyncResultSummary,
} from '../services/cloudSync';
import { useAuth } from './AuthContext';

interface AccountSyncModalProps {
  isOpen: boolean;
  activeBook: BookMeta | null;
  activeTranslatedCount: number;
  activeGlossaryCount: number;
  activeFeedbackCount: number;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  onClose: () => void;
  onSyncNow: () => Promise<SyncResultSummary | null>;
}

function formatTimeAgo(ts: number | null): string {
  if (!ts) return 'Not synced yet';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return new Date(ts).toLocaleString();
}

export function AccountSyncModal({
  isOpen,
  activeBook,
  activeTranslatedCount,
  activeGlossaryCount,
  activeFeedbackCount,
  isSyncing,
  lastSyncedAt,
  lastSyncError,
  onClose,
  onSyncNow,
}: AccountSyncModalProps) {
  const { user, isSigningIn, authError, signInWithGoogle, signOutUser, clearAuthError } =
    useAuth();
  const [cloudBooks, setCloudBooks] = useState<CloudBookSummary[]>([]);
  const [loadingCloudBooks, setLoadingCloudBooks] = useState(false);
  const [lastResult, setLastResult] = useState<SyncResultSummary | null>(null);
  const isNative = Capacitor.isNativePlatform();

  useEffect(() => {
    if (!isOpen || !user) {
      setCloudBooks([]);
      return;
    }
    let mounted = true;
    setLoadingCloudBooks(true);
    listCloudBooks(user.uid)
      .then((list) => {
        if (mounted) setCloudBooks(list);
      })
      .catch((err) => {
        console.error('Failed to list cloud books:', err);
      })
      .finally(() => {
        if (mounted) setLoadingCloudBooks(false);
      });
    return () => {
      mounted = false;
    };
  }, [isOpen, user, lastSyncedAt]);

  if (!isOpen) return null;

  const handleSyncClick = async () => {
    const res = await onSyncNow();
    if (res) setLastResult(res);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto bg-white dark:bg-stone-900 rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-stone-800 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-stone-200 dark:border-stone-800 bg-white/95 dark:bg-stone-900/95 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-amber-700 dark:text-amber-400" />
            <h2 className="text-base font-bold text-stone-900 dark:text-stone-100">
              Account &amp; Cloud Sync
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              clearAuthError();
              onClose();
            }}
            aria-label="Close"
            className="p-2 min-w-[36px] min-h-[36px] rounded-xl text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Privacy Assurance */}
          <div className="flex items-start gap-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 p-3.5 text-xs text-stone-700 dark:text-stone-300 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-stone-900 dark:text-stone-100 mb-0.5">
                What gets synced
              </p>
              <p>
                Translated chapters, glossaries, and chapter feedbacks only. Re-importing
                the same EPUB later automatically restores your saved progress. API keys
                and saved profiles stay strictly on this device.
              </p>
            </div>
          </div>

          {authError && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              {authError}
            </div>
          )}

          {!user ? (
            <div className="space-y-4">
              <div className="text-center py-4 space-y-2">
                <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                  Sign in to back up and sync your novels
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
                  Google Account ဖြင့်ဝင်ထားပါက ဘာသာပြန်ပြီးသား chapters များ၊
                  glossaries နှင့် feedbacks များကို Cloud တွင် အလိုအလျောက်
                  သိမ်းပေးထားမည် ဖြစ်ပါသည်။
                </p>
              </div>

              <button
                type="button"
                onClick={signInWithGoogle}
                disabled={isSigningIn}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-3 min-h-[46px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-semibold hover:opacity-90 disabled:opacity-60 transition-opacity cursor-pointer"
              >
                {isSigningIn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                )}
                <span>{isSigningIn ? 'Signing in...' : 'Continue with Google'}</span>
              </button>

              {isNative && (
                <p className="text-[11px] text-stone-500 dark:text-stone-400 text-center leading-relaxed">
                  Note: If Google popup sign-in is blocked inside the Android WebView,
                  use the web app browser version for cloud login.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Signed-in Profile */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950/60 p-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Account'}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full object-cover shrink-0 border border-stone-200 dark:border-stone-700"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 flex items-center justify-center text-sm font-bold shrink-0">
                      {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {user.displayName || 'Google Account'}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      {user.email}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={signOutUser}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>

              {/* Active Book Sync */}
              <div className="rounded-xl border border-stone-200 dark:border-stone-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                      Active Book Sync
                    </p>
                    <p className="text-sm font-bold text-stone-900 dark:text-stone-100 truncate mt-0.5">
                      {activeBook ? activeBook.title : 'No book selected'}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                      <CloudCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      {formatTimeAgo(lastSyncedAt)}
                    </span>
                  </div>
                </div>

                {activeBook && (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-stone-50 dark:bg-stone-800/60 py-2 px-2">
                      <p className="text-sm font-bold text-stone-900 dark:text-stone-100">
                        {activeTranslatedCount}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-stone-400">
                        Translated
                      </p>
                    </div>
                    <div className="rounded-lg bg-stone-50 dark:bg-stone-800/60 py-2 px-2">
                      <p className="text-sm font-bold text-stone-900 dark:text-stone-100">
                        {activeGlossaryCount}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-stone-400">
                        Glossary
                      </p>
                    </div>
                    <div className="rounded-lg bg-stone-50 dark:bg-stone-800/60 py-2 px-2">
                      <p className="text-sm font-bold text-stone-900 dark:text-stone-100">
                        {activeFeedbackCount}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-stone-400">
                        Feedbacks
                      </p>
                    </div>
                  </div>
                )}

                {lastSyncError && (
                  <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 break-words">
                    {lastSyncError}
                  </div>
                )}

                {lastResult && !lastSyncError && (
                  <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                    Synced — Pushed: {lastResult.pushedChapters} ch,{' '}
                    {lastResult.pushedGlossary} terms, {lastResult.pushedFeedbacks}{' '}
                    notes · Pulled: {lastResult.pulledChapters} ch,{' '}
                    {lastResult.pulledGlossary} terms, {lastResult.pulledFeedbacks} notes
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSyncClick}
                  disabled={!activeBook || isSyncing}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isSyncing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  <span>{isSyncing ? 'Syncing with Cloud...' : 'Sync Active Book Now'}</span>
                </button>
              </div>

              {/* Backed-up Cloud Books List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                    Cloud Backups ({cloudBooks.length})
                  </h3>
                  {loadingCloudBooks && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-stone-400" />
                  )}
                </div>

                {cloudBooks.length === 0 && !loadingCloudBooks ? (
                  <p className="text-xs text-stone-500 dark:text-stone-400 py-3 px-3 rounded-xl border border-dashed border-stone-200 dark:border-stone-800 text-center">
                    No cloud backups yet. Translate a chapter or tap Sync Active Book Now.
                  </p>
                ) : (
                  <div className="divide-y divide-stone-100 dark:divide-stone-800 rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden">
                    {cloudBooks.map((cb) => (
                      <div
                        key={cb.syncKey}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-stone-900"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                            {cb.title}
                          </p>
                          <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                            {cb.author || 'Unknown Author'} · {cb.translatedCount}/
                            {cb.totalChapters} chapters
                          </p>
                        </div>
                        <span className="text-[11px] text-stone-400 shrink-0">
                          {cb.clientUpdatedAt
                            ? new Date(cb.clientUpdatedAt).toLocaleDateString()
                            : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-relaxed">
                  အထက်ပါစာအုပ်များ၏ EPUB ဖိုင်ကို နောက်တစ်ကြိမ် ပြန်ထည့်လိုက်ပါက
                  ဘာသာပြန်ပြီးသား chapters ၊ glossaries နှင့် feedbacks များကို
                  အလိုအလျောက် ပြန်ထည့်ပေးပါမည်။
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
