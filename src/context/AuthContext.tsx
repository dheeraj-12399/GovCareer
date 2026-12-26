import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  authFetch,
  deleteFirebaseAccount,
  firebaseSignOut,
  getActiveAuthToken,
  getSessionToken,
  setSessionToken,
  signInWithGoogle,
} from '../lib/firebase.ts';
import {
  listApplications,
  listExamCalendar,
  listNotificationsForUser,
  listPublicOpportunities,
  listPublicSources,
  listSavedOpportunities,
  saveUserProfile,
  subscribeExamCalendar,
  subscribeLiveEvent,
  subscribeNotificationsForUser,
  subscribePublicOpportunities,
  subscribePublicSources,
  toggleSavedOpportunity,
} from '../lib/dataService.ts';
import type {
  ApplicationTrack,
  ExamCalendarItem,
  NotificationItem,
  Opportunity,
  RecruitmentSource,
  SavedOpportunity,
  StaffRole,
  UserProfile,
  UserRole,
} from '../types/govcareer.ts';

export interface AuthUser {
  uid: string;
  email: string;
  fullName: string;
  displayName?: string;
  photoURL?: string;
  role: UserRole;
  emailVerified?: boolean;
  provider?: 'google' | 'password';
}

interface AuthContextValue {
  authReady: boolean;
  user: AuthUser | null;
  profile: UserProfile | null;
  role: UserRole;
  staffRole: StaffRole | null;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  opportunities: Opportunity[];
  sources: RecruitmentSource[];
  examCalendar: ExamCalendarItem[];
  savedOpportunities: SavedOpportunity[];
  applications: ApplicationTrack[];
  notifications: NotificationItem[];
  unreadCount: number;
  loadingData: boolean;
  liveSyncActive: boolean;
  lastLiveSyncAt: string;
  liveToast: string;
  dismissToast: () => void;
  signInWithGoogleAccount: () => Promise<void>;
  signIn: (email?: string, password?: string) => Promise<void>;
  register: (email: string, password: string, fullName: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  refreshPublicData: () => Promise<void>;
  refreshUserData: () => Promise<void>;
  updateProfile: (patch: Partial<UserProfile>) => Promise<void>;
  toggleSave: (opp: Opportunity) => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [staffRole, setStaffRole] = useState<StaffRole | null>(null);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [sources, setSources] = useState<RecruitmentSource[]>([]);
  const [examCalendar, setExamCalendar] = useState<ExamCalendarItem[]>([]);
  const [savedOpportunities, setSavedOpportunities] = useState<SavedOpportunity[]>([]);
  const [applications, setApplications] = useState<ApplicationTrack[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [liveSyncActive, setLiveSyncActive] = useState(false);
  const [lastLiveSyncAt, setLastLiveSyncAt] = useState('');
  const [liveToast, setLiveToast] = useState('');

  const role: UserRole = staffRole?.active ? staffRole.role : user?.role ?? 'USER';
  const isSuperAdmin = role === 'SUPER_ADMIN';
  const isAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
  const isStaff = isAdmin || role === 'MODERATOR';

  const showToast = useCallback((msg: string) => {
    setLiveToast(msg);
    setTimeout(() => {
      setLiveToast((curr) => (curr === msg ? '' : curr));
    }, 5500);
  }, []);

  const refreshPublicData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [opps, srcs, exams] = await Promise.all([
        listPublicOpportunities().catch(() => [] as Opportunity[]),
        listPublicSources(),
        listExamCalendar(),
      ]);
      setOpportunities(opps);
      setSources(srcs);
      setExamCalendar(exams);
      setLastLiveSyncAt(new Date().toLocaleTimeString('en-IN', { hour12: false }));
    } finally {
      setLoadingData(false);
    }
  }, []);

  const refreshUserData = useCallback(async () => {
    const token = await getActiveAuthToken();
    if (!token) {
      setUser(null);
      setProfile(null);
      setStaffRole(null);
      setSavedOpportunities([]);
      setApplications([]);
      setNotifications([]);
      return;
    }
    try {
      const resp = await authFetch('/api/auth/me');
      if (!resp.ok) {
        if (!auth.currentUser) {
          setSessionToken('');
          setUser(null);
          setProfile(null);
          setStaffRole(null);
        }
        return;
      }
      const data = (await resp.json()) as {
        user: AuthUser;
        profile: UserProfile;
        staffRole: StaffRole | null;
      };
      const fbUser = auth.currentUser;
      setUser({
        ...data.user,
        displayName: data.user.fullName || fbUser?.displayName || data.user.email,
        photoURL: data.profile?.photoURL || fbUser?.photoURL || '',
        emailVerified: fbUser?.emailVerified ?? true,
        provider: fbUser ? 'google' : 'password',
      });
      setProfile(data.profile);
      setStaffRole(data.staffRole);

      const [saved, apps, notifs] = await Promise.all([
        listSavedOpportunities(data.user.uid).catch(() => [] as SavedOpportunity[]),
        listApplications(data.user.uid).catch(() => [] as ApplicationTrack[]),
        listNotificationsForUser(data.user.uid).catch(() => [] as NotificationItem[]),
      ]);
      setSavedOpportunities(saved);
      setApplications(apps);
      setNotifications(notifs);
    } catch (err) {
      console.error('Failed to hydrate user session:', err);
    }
  }, []);

  // Register PWA service worker
  useEffect(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
    }
  }, []);

  // Real-time SSE + Firebase Auth state synchronization
  useEffect(() => {
    const unsubConn = subscribeLiveEvent('connected', () => setLiveSyncActive(true));
    const unsubOpps = subscribePublicOpportunities(
      (opps) => {
        setOpportunities(opps);
        setLoadingData(false);
        setLiveSyncActive(true);
        setLastLiveSyncAt(new Date().toLocaleTimeString('en-IN', { hour12: false }));
      },
      () => setLoadingData(false)
    );
    const unsubExpired = subscribeLiveEvent('opportunity_expired', (payload) => {
      const count = Number((payload.data as { count?: number })?.count ?? 0);
      if (count > 0) showToast(`${count} finished job(s) passed their deadline and were removed.`);
    });
    const unsubNotifToast = subscribeLiveEvent('notification_created', (payload) => {
      const n = (payload.data as { notification?: NotificationItem })?.notification;
      if (n?.title) showToast(`Alert: ${n.title}`);
    });
    const unsubSources = subscribePublicSources((srcs) => setSources(srcs));
    const unsubExams = subscribeExamCalendar((items) => setExamCalendar(items));

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser || getSessionToken()) {
        await refreshUserData();
      } else {
        setUser(null);
        setProfile(null);
        setStaffRole(null);
        setSavedOpportunities([]);
        setApplications([]);
        setNotifications([]);
      }
      setAuthReady(true);
    });

    return () => {
      unsubConn();
      unsubOpps();
      unsubExpired();
      unsubNotifToast();
      unsubSources();
      unsubExams();
      unsubAuth();
    };
  }, [refreshUserData, showToast]);

  useEffect(() => {
    if (!user?.uid) return;
    return subscribeNotificationsForUser(user.uid, (items) => {
      setNotifications(items);
    });
  }, [user?.uid]);

  const signInWithGoogleAccount = async () => {
    const cred = await signInWithGoogle();
    const idToken = await cred.user.getIdToken(true);
    // Immediately verify ID token & sync user profile on shared backend (never duplicates!)
    const resp = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || 'Backend could not verify Google sign-in session.');
    }
    await refreshUserData();
  };

  const signIn = async (email?: string, password?: string) => {
    if (!email || !password) {
      throw new Error('Enter your email and password to sign in.');
    }
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error((data as { error?: string }).error || 'Sign-in failed.');
    setSessionToken(data.token);
    await refreshUserData();
  };

  const register = async (email: string, password: string, fullName: string) => {
    const resp = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error((data as { error?: string }).error || 'Registration failed.');
    setSessionToken(data.token);
    await refreshUserData();
  };

  const signOutUser = async () => {
    if (auth.currentUser) {
      await firebaseSignOut().catch(() => undefined);
    }
    if (getSessionToken()) {
      await authFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
      setSessionToken('');
    }
    setUser(null);
    setProfile(null);
    setStaffRole(null);
    setSavedOpportunities([]);
    setApplications([]);
    setNotifications([]);
  };

  const deleteAccount = async () => {
    const resp = await authFetch('/api/auth/account', { method: 'DELETE' });
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || 'Failed to delete account data from backend.');
    }
    // Also remove Firebase Auth user if signed in with Google/Firebase
    if (auth.currentUser) {
      await deleteFirebaseAccount().catch(() => undefined);
    }
    setSessionToken('');
    setUser(null);
    setProfile(null);
    setStaffRole(null);
    setSavedOpportunities([]);
    setApplications([]);
    setNotifications([]);
  };

  const updateProfile = async (patch: Partial<UserProfile>) => {
    if (!user) throw new Error('Sign in required.');
    await saveUserProfile(user.uid, patch);
    setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const toggleSave = async (opp: Opportunity) => {
    if (!user) throw new Error('Sign in to save opportunities.');
    const existing = savedOpportunities.find((s) => s.opportunityId === opp.id);
    const savedNow = await toggleSavedOpportunity(user.uid, opp, existing?.id);
    const updated = await listSavedOpportunities(user.uid);
    setSavedOpportunities(updated);
    return savedNow;
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        profile,
        role,
        staffRole,
        isSuperAdmin,
        isAdmin,
        isStaff,
        opportunities,
        sources,
        examCalendar,
        savedOpportunities,
        applications,
        notifications,
        unreadCount,
        loadingData,
        liveSyncActive,
        lastLiveSyncAt,
        liveToast,
        dismissToast: () => setLiveToast(''),
        signInWithGoogleAccount,
        signIn,
        register,
        signOutUser,
        deleteAccount,
        refreshPublicData,
        refreshUserData,
        updateProfile,
        toggleSave,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider.');
  return ctx;
}
