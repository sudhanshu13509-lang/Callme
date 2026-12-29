import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
];

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
void setPersistence(auth, browserLocalPersistence).catch(() => undefined);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Strictly in-memory OAuth access token caching (never localStorage or sessionStorage)
let cachedAccessToken: string | null = null;

/**
 * Listens for Firebase Auth session across reloads.
 * Reports the signed-in Google account EVEN when the in-memory OAuth access token
 * expired on reload, so the linked Drive status and folder link never disappear.
 */
export function initAuth(
  onUserKnown?: (user: User, hasLiveToken: boolean) => void,
  onSignedOut?: () => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onUserKnown?.(user, Boolean(cachedAccessToken));
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onSignedOut?.();
    }
  });
}

export async function googleSignIn(hintEmail?: string): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    provider.setCustomParameters({
      prompt: 'consent',
      ...(hintEmail ? { login_hint: hintEmail } : {}),
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access. Please allow Drive permissions and try again.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/popup-blocked') {
      throw new Error('Popup blocked. Open CallScribe in a direct Chrome/Safari tab and try again.');
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google sign-in was cancelled.');
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearCachedToken(): void {
  cachedAccessToken = null;
}

export async function logout(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}
