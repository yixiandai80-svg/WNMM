import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../services/firebase';
import { ensureUserProfile } from '../services/cloudSync';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void ensureUserProfile(nextUser).catch((err) => {
          console.error('Failed to ensure user profile:', err);
        });
      }
    });
    return unsubscribe;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      if (Capacitor.isNativePlatform()) {
        const result = await FirebaseAuthentication.signInWithGoogle({
          skipNativeAuth: true,
        });
        const idToken = result.credential?.idToken;
        if (!idToken) {
          throw new Error(
            'Google Sign-In did not return an ID token. Please verify google-services.json and SHA-1 in Firebase Console.'
          );
        }
        const credential = GoogleAuthProvider.credential(idToken);
        const userCred = await signInWithCredential(auth, credential);
        await ensureUserProfile(userCred.user);
        return userCred.user;
      }

      const result = await signInWithPopup(auth, googleProvider);
      await ensureUserProfile(result.user);
      return result.user;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const rawMsg = err instanceof Error ? err.message : String(err || '');
      const lowerMsg = rawMsg.toLowerCase();

      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        lowerMsg.includes('canceled') ||
        lowerMsg.includes('cancelled') ||
        lowerMsg.includes('12501')
      ) {
        setAuthError(null);
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Popup ကို browser က ပိတ်ထားပါတယ်။ Popup allow လုပ်ပြီး ပြန်စမ်းပါ။');
      } else if (code === 'auth/unauthorized-domain') {
        const host =
          typeof window !== 'undefined'
            ? window.location.hostname || window.location.origin
            : 'localhost';
        setAuthError(
          `ဤ domain ("${host}") ကို Firebase Authorized Domains ထဲတွင် ထည့်သွင်းထားခြင်း မရှိသေးပါ။`
        );
      } else if (
        rawMsg.includes('ApiException: 10') ||
        rawMsg.includes('DEVELOPER_ERROR') ||
        lowerMsg.includes('default_web_client_id') ||
        lowerMsg.includes('google-services.json') ||
        lowerMsg.includes('will_be_overridden')
      ) {
        setAuthError(
          'Native Google Sign-In အတွက် Firebase Console → Android App (com.shwenovel.app) မှာ SHA-1/SHA-256 ထည့်ပြီး google-services.json ကို GitHub Secrets (GOOGLE_SERVICES_JSON_BASE64) ထဲ ထည့်၍ APK ပြန်ထုတ်ရန် လိုအပ်ပါသည်။'
        );
      } else {
        setAuthError(rawMsg || 'Google Sign-In မအောင်မြင်ပါ။');
      }
      return null;
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    if (Capacitor.isNativePlatform()) {
      try {
        await FirebaseAuthentication.signOut();
      } catch (err) {
        console.warn('Native signOut warning:', err);
      }
    }
    await signOut(auth);
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isSigningIn,
        authError,
        signInWithGoogle,
        signOutUser,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within FirebaseProvider');
  }
  return ctx;
}
