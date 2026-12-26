import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signOut,
  deleteUser,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const TOKEN_KEY = 'govcareer_session_token';

// Initialize shared Firebase project (same projectId & Web OAuth Client ID as com.govcareer.app APK!)
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

// Persist sessions across refreshes and browser restarts
void setPersistence(auth, browserLocalPersistence).catch(() => undefined);

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const firebaseSignOut = () => signOut(auth);
export const deleteFirebaseAccount = async () => {
  if (auth.currentUser) {
    await deleteUser(auth.currentUser);
  }
};

export function getSessionToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setSessionToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Always sends the freshest available Bearer token to the shared GovCareer backend:
 * 1. Firebase ID token (when signed in via Google / Firebase Auth — same across Web & Android!)
 * 2. Fallback local session token (for self-hosted email/password admin accounts)
 */
export async function getActiveAuthToken(): Promise<string> {
  try {
    await auth.authStateReady();
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // fall through
  }
  return getSessionToken();
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await getActiveAuthToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handleFirestoreError(
  error: unknown,
  _operationType: OperationType,
  _path: string | null
): never {
  throw error instanceof Error ? error : new Error(String(error));
}

export async function testFirestoreConnection(): Promise<void> {
  // Unified backend uses server-verified Firebase ID tokens + live SQLite API.
}
