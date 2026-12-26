import React, { useState } from 'react';
import {
  Bell,
  Bookmark,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  LogOut,
  Plus,
  Send,
  Shield,
  Smartphone,
  Trash2,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  EDUCATION_LEVELS,
  INDIAN_STATES_AND_UTS,
  OPPORTUNITY_CATEGORIES,
} from '../data/taxonomy.ts';
import { calculateProfileCompletion, evaluateEligibility } from '../lib/eligibilityEngine.ts';
import {
  deleteApplicationTrack,
  markAllNotificationsRead,
  markNotificationRead,
  upsertApplicationTrack,
} from '../lib/dataService.ts';
import {
  disableWebPushNotifications,
  enableWebPushNotifications,
  refreshFcmTokenIfGranted,
  sendTestPushToSelf,
} from '../lib/fcmClient.ts';
import type {
  AppRoute,
  ApplicationStatus,
  ExamScoreRecord,
  NotificationItem,
  Opportunity,
  QualificationRecord,
} from '../types/govcareer.ts';

interface UserPageProps {
  onNavigate: (route: AppRoute, params?: Record<string, string>) => void;
  onSelectOpportunity: (opp: Opportunity) => void;
}

// ── Authentication Page (Self-Hosted Sign In / Create Account) ────────────────
export const AuthPage: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const { signInWithGoogleAccount, signIn, register, user } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleGoogleSignIn = async () => {
    setError('');
    setBusy(true);
    try {
      await signInWithGoogleAccount();
      onNavigate('dashboard');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (msg.includes('popup-closed-by-user')) {
        setError('Sign-in was cancelled. Tap Continue with Google when ready.');
      } else if (msg.includes('unauthorized-domain')) {
        setError('This domain is not yet authorized in Firebase Console → Authentication → Settings → Authorized domains.');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'register') {
        await register(email.trim(), password, fullName.trim());
      } else {
        await signIn(email.trim(), password);
      }
      onNavigate('dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  if (user) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <CheckCircle2 className="w-8 h-8 text-emerald-700 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-950">You are signed in</h1>
        <p className="text-sm text-slate-600">{user.email}</p>
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer"
        >
          Open Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 shadow-[0_8px_30px_rgba(15,23,42,0.05)]">
        {/* Left Visual Trust Column */}
        <div className="lg:col-span-6 relative min-h-[220px] lg:min-h-[540px] bg-slate-950 flex flex-col justify-between p-7 sm:p-10 text-white">
          <img
            src="/src/assets/images/hero_govcareer_campus_1798185515470.jpg"
            alt="Modern Indian civic institution and university atrium"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-slate-950/40" />

          <div className="relative z-10">
            <span className="font-display text-lg font-bold tracking-[-0.03em] text-white">GovCareer</span>
          </div>

          <div className="relative z-10 space-y-5 mt-8">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.025em] leading-tight">
              Live verified jobs, auto-cleaned deadlines, instant phone alerts.
            </h1>
            <ul className="space-y-3 text-sm text-slate-200">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <span>Finished jobs are automatically removed the moment deadlines pass.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <span>Direct links to original recruiting authorities and employer portals.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <span>Real mobile push notifications on Android, iPhone PWA & desktop browsers.</span>
              </li>
            </ul>
          </div>
        </div>

        {/* Right Authentication Form Column */}
        <div className="lg:col-span-6 p-7 sm:p-10 lg:p-12 flex flex-col justify-center space-y-6">
          <div className="space-y-2">
            <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); }}
                className={`px-4 py-1.5 rounded-md cursor-pointer transition-colors ${mode === 'login' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600'}`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setError(''); }}
                className={`px-4 py-1.5 rounded-md cursor-pointer transition-colors ${mode === 'register' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600'}`}
              >
                Create Account
              </button>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-slate-950 pt-1">
              {mode === 'login' ? 'Welcome back' : 'Create your free account'}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              {mode === 'login'
                ? 'Sign in to access saved jobs, application tracking, eligibility matches, and mobile push alerts.'
                : 'Save your education profile once to get instant eligibility checks and mobile job alerts.'}
            </p>
          </div>

          {error && (
            <div className="p-3.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl">
              {error}
            </div>
          )}

          {/* Primary Google Sign-In (Shared across Website & Android com.govcareer.app) */}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogleSignIn()}
            className="w-full min-h-[48px] py-3 px-5 flex items-center justify-center gap-3 text-sm font-semibold bg-white text-slate-900 border border-slate-300 rounded-xl hover:bg-slate-50 hover:border-slate-400 shadow-sm transition-all disabled:opacity-60 cursor-pointer"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83Z"/>
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.88-3c-1.07.72-2.45 1.15-4.05 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24Z"/>
              <path fill="#FBBC05" d="M5.28 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.27a12 12 0 0 0 0 10.8l4.01-3.1Z"/>
              <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75Z"/>
            </svg>
            <span>{busy ? 'Connecting to Google…' : 'Continue with Google'}</span>
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink mx-3 text-[11px] font-medium text-slate-400 uppercase">or use email</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Teja Reddy"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-700"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={mode === 'register' ? 6 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'Minimum 6 characters' : 'Enter your password'}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-700"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[48px] py-3 px-5 flex items-center justify-center gap-2 text-sm font-semibold bg-slate-950 text-white rounded-xl hover:bg-indigo-900 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <span>{busy ? 'Please wait…' : mode === 'login' ? 'Sign In' : 'Create Free Account'}</span>
            </button>
          </form>

          <div className="pt-4 border-t border-slate-200 text-xs text-slate-500 leading-relaxed">
            <p>
              Secure accounts with encrypted <span className="font-mono">scrypt</span> password hashing. Never enter Aadhaar, PAN, or bank details on GovCareer.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── User Dashboard Page ──────────────────────────────────────────────────────
export const DashboardPage: React.FC<UserPageProps> = ({ onNavigate, onSelectOpportunity }) => {
  const {
    user,
    profile,
    role,
    isStaff,
    opportunities,
    savedOpportunities,
    applications,
    notifications,
    unreadCount,
    signOutUser,
    deleteAccount,
  } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold text-slate-950">Sign in to open your dashboard</h1>
        <p className="text-sm text-slate-600">
          Your career profile, saved opportunities, application tracker, and eligibility matches live here.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const completion = calculateProfileCompletion(profile);
  const matchedOpps = opportunities
    .map((o) => ({ opp: o, evalRes: evaluateEligibility(profile, o) }))
    .filter((x) => x.evalRes.overallStatus === 'eligible' || x.evalRes.overallStatus === 'future_eligibility')
    .slice(0, 4);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div className="flex items-center gap-4">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.fullName || 'Profile photo'}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-2xl object-cover border border-slate-200 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-indigo-950 text-white font-display font-bold text-xl flex items-center justify-center shrink-0">
              {(profile?.fullName || user.email || 'G')[0].toUpperCase()}
            </div>
          )}
          <div className="space-y-1">
            <p className="text-xs text-slate-500">
              Signed in as {user.email} · {user.provider === 'google' ? 'Google Account' : 'Email Account'} · Role: <strong className="text-slate-800">{role.replace('_', ' ')}</strong>
            </p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
              Welcome, {profile?.fullName || user.displayName || 'Candidate'}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {isStaff && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              Admin Console
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <User className="w-4 h-4" />
            Edit Profile
          </button>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-950 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-rose-700 border border-rose-200 rounded-lg hover:bg-rose-50 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            Delete Account
          </button>
        </div>
      </div>

      {confirmDelete && (
        <div className="p-5 bg-rose-50 border border-rose-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-bold text-rose-950">Permanently delete your GovCareer account?</div>
            <p className="text-xs text-rose-800">
              Deletes your profile, saved jobs, application tracker, notifications, and registered device tokens across Web and Android.
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteBusy}
              onClick={async () => {
                setDeleteBusy(true);
                try {
                  await deleteAccount();
                  onNavigate('home');
                } finally {
                  setDeleteBusy(false);
                }
              }}
              className="px-3.5 py-2 text-xs font-semibold bg-rose-700 text-white rounded-lg hover:bg-rose-800 cursor-pointer disabled:opacity-60"
            >
              {deleteBusy ? 'Deleting…' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      )}

      {/* Real Database Counts */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs text-slate-500 mb-1">Profile completion</div>
          <div className="font-mono text-2xl font-bold text-slate-950 tabular-nums">{completion}%</div>
          <div className="mt-2 h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-indigo-800" style={{ width: `${completion}%` }} />
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('saved')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-indigo-300 cursor-pointer"
        >
          <div className="text-xs text-slate-500 mb-1 inline-flex items-center gap-1">
            <Bookmark className="w-3.5 h-3.5" /> Saved
          </div>
          <div className="font-mono text-2xl font-bold text-slate-950 tabular-nums">
            {savedOpportunities.length}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('tracker')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-indigo-300 cursor-pointer"
        >
          <div className="text-xs text-slate-500 mb-1 inline-flex items-center gap-1">
            <ClipboardList className="w-3.5 h-3.5" /> Tracked Applications
          </div>
          <div className="font-mono text-2xl font-bold text-slate-950 tabular-nums">
            {applications.length}
          </div>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('notifications')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-indigo-300 cursor-pointer"
        >
          <div className="text-xs text-slate-500 mb-1 inline-flex items-center gap-1">
            <Bell className="w-3.5 h-3.5" /> Unread Alerts
          </div>
          <div className="font-mono text-2xl font-bold text-slate-950 tabular-nums">{unreadCount}</div>
        </button>
      </div>

      {/* Quick Navigation + Matches */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-slate-950">Matching Opportunities</h2>
            <button
              type="button"
              onClick={() => onNavigate('explore')}
              className="text-xs font-medium text-indigo-800 hover:underline cursor-pointer"
            >
              Browse all
            </button>
          </div>
          {matchedOpps.length === 0 ? (
            <div className="py-6 text-sm text-slate-600 space-y-2">
              <p>
                {completion < 50
                  ? 'Add your qualifications, date of birth, skills, and exam scores in your Career Profile to unlock accurate matches.'
                  : 'No matching verified listings found in the catalog yet. Explore official portals directly or turn on alerts.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate(completion < 50 ? 'profile' : 'states')}
                className="text-indigo-800 font-medium hover:underline cursor-pointer"
              >
                {completion < 50 ? 'Complete Career Profile →' : 'Open Official Portals →'}
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {matchedOpps.map(({ opp, evalRes }) => (
                <div key={opp.id} className="py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onSelectOpportunity(opp)}
                      className="font-medium text-sm text-slate-950 hover:text-indigo-800 truncate block text-left cursor-pointer"
                    >
                      {opp.title}
                    </button>
                    <p className="text-xs text-slate-500">
                      {opp.organisation} · {evalRes.overallStatus.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                    {opp.applicationEndDate || 'Check portal'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-slate-950">Recent Notifications</h2>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-medium text-indigo-800 hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>
          {notifications.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No alerts yet. Verified announcements appear here.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {notifications.slice(0, 4).map((n) => (
                <li key={n.id} className="py-3 space-y-1">
                  <div className="font-semibold text-slate-900">{n.title}</div>
                  <p className="text-slate-600">{n.message}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

// ── Career Profile Editor (Multi-Qualification, Skills, Exam Scores) ─────────
export const ProfilePage: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const { user, profile, updateProfile } = useAuth();
  const [fullName, setFullName] = useState(profile?.fullName ?? user?.displayName ?? '');
  const [dob, setDob] = useState(profile?.dob ?? '');
  const [state, setState] = useState(profile?.state ?? '');
  const [domicile, setDomicile] = useState(profile?.domicile ?? '');
  const [reservationCategory, setReservationCategory] = useState(profile?.reservationCategory ?? 'General');
  const [experienceYears, setExperienceYears] = useState(String(profile?.experienceYears ?? 0));
  const [skillsText, setSkillsText] = useState((profile?.skills ?? []).join(', '));
  const [certsText, setCertsText] = useState((profile?.certifications ?? []).join(', '));
  const [workModePreference, setWorkModePreference] = useState(profile?.workModePreference ?? 'any');
  const [preferredCategories, setPreferredCategories] = useState<string[]>(profile?.preferredCategories ?? []);
  const [qualifications, setQualifications] = useState<QualificationRecord[]>(profile?.qualifications ?? []);
  const [examScores, setExamScores] = useState<ExamScoreRecord[]>(profile?.examScores ?? []);
  const [pushEnabled, setPushEnabled] = useState(Boolean(profile?.pushEnabled));
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold">Sign in to manage your profile</h1>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const addQual = () => {
    setQualifications((prev) => [
      ...prev,
      {
        id: `q-${Date.now()}`,
        level: 'BTech / BE',
        stream: '',
        specialisation: '',
        passingYear: '2026',
        scoreType: 'percentage',
        scoreValue: 70,
        status: 'completed',
      },
    ]);
  };

  const addExam = () => {
    setExamScores((prev) => [
      ...prev,
      { id: `e-${Date.now()}`, examName: 'GATE', paper: '', score: '', year: '2026' },
    ]);
  };

  const togglePrefCat = (label: string) => {
    setPreferredCategories((prev) =>
      prev.includes(label) ? prev.filter((c) => c !== label) : [...prev, label]
    );
  };

  const handleBrowserNotificationPermission = async () => {
    setSavedNotice('Enabling mobile Web Push alerts…');
    const res = await enableWebPushNotifications(preferredCategories);
    if (res.ok) {
      setPushEnabled(true);
      setSavedNotice(`${res.message} Save your profile to persist your topic preferences.`);
    } else if (res.status === 'missing_vapid') {
      // Do not crash or invent a key — clearly inform user about missing FCM_VAPID_KEY
      setSavedNotice(res.message);
    } else {
      if (res.status === 'permission_denied') setPushEnabled(false);
      setSavedNotice(res.message);
    }
  };

  React.useEffect(() => {
    if (pushEnabled) {
      void refreshFcmTokenIfGranted(preferredCategories);
    }
  }, [pushEnabled]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice('');
    try {
      await updateProfile({
        fullName: fullName.trim().slice(0, 120),
        dob,
        state,
        domicile,
        reservationCategory,
        experienceYears: Number(experienceYears) || 0,
        skills: skillsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 40),
        certifications: certsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 25),
        workModePreference,
        preferredCategories: preferredCategories.slice(0, 20),
        notificationCategories: preferredCategories.slice(0, 20),
        qualifications: qualifications.slice(0, 15),
        examScores: examScores.slice(0, 20),
        pushEnabled,
      });
      setSavedNotice('Career profile saved. Your eligibility engine results are now updated.');
    } catch (err) {
      setSavedNotice(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">Career Profile</h1>
        <p className="text-sm text-slate-600 mt-1">
          Only eligibility-relevant fields are stored. Never enter Aadhaar, PAN, or identity card numbers.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-950">Personal Details</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date of birth (for age rules)</label>
              <input
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">State / UT</label>
              <select
                value={state}
                onChange={(e) => setState(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select state</option>
                {INDIAN_STATES_AND_UTS.filter((s) => s !== 'All India').map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Domicile state (if different)</label>
              <select
                value={domicile}
                onChange={(e) => setDomicile(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Same / not specified</option>
                {INDIAN_STATES_AND_UTS.filter((s) => s !== 'All India').map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reservation category (for relaxation notes)</label>
              <select
                value={reservationCategory}
                onChange={(e) => setReservationCategory(e.target.value as typeof reservationCategory)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {['General', 'OBC-NCL', 'SC', 'ST', 'EWS', 'PwBD', 'Prefer not to say'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Total work experience (years)</label>
              <input
                type="number"
                min={0}
                max={60}
                step={0.5}
                value={experienceYears}
                onChange={(e) => setExperienceYears(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </section>

        {/* Multiple Qualifications */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-slate-950">Education & Qualifications</h2>
            <button
              type="button"
              onClick={addQual}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-900 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add qualification
            </button>
          </div>
          {qualifications.length === 0 ? (
            <p className="text-xs text-slate-500">Add one or more qualifications (e.g., 10th, 12th MPC, ITI, BTech, MBA, MSc, PhD).</p>
          ) : (
            <div className="space-y-4">
              {qualifications.map((q, idx) => (
                <div key={q.id} className="grid sm:grid-cols-6 gap-2.5 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                  <select
                    value={q.level}
                    onChange={(e) => {
                      const next = [...qualifications];
                      next[idx] = { ...q, level: e.target.value };
                      setQualifications(next);
                    }}
                    className="sm:col-span-2 px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    {EDUCATION_LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="Specialisation / trade"
                    value={q.specialisation}
                    onChange={(e) => {
                      const next = [...qualifications];
                      next[idx] = { ...q, specialisation: e.target.value };
                      setQualifications(next);
                    }}
                    className="sm:col-span-2 px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  />
                  <input
                    type="number"
                    placeholder="Score"
                    value={q.scoreValue}
                    onChange={(e) => {
                      const next = [...qualifications];
                      next[idx] = { ...q, scoreValue: Number(e.target.value) };
                      setQualifications(next);
                    }}
                    className="px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  />
                  <div className="flex items-center gap-1">
                    <select
                      value={q.status}
                      onChange={(e) => {
                        const next = [...qualifications];
                        next[idx] = { ...q, status: e.target.value as 'completed' | 'ongoing' };
                        setQualifications(next);
                      }}
                      className="w-full px-2 py-2 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      <option value="completed">Done</option>
                      <option value="ongoing">Ongoing</option>
                    </select>
                    <button
                      type="button"
                      aria-label="Remove qualification"
                      onClick={() => setQualifications((prev) => prev.filter((item) => item.id !== q.id))}
                      className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Skills, Certifications & Exam Scores */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-950">Skills, Certifications & Exam Scores</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Skills (comma separated)</label>
              <input
                type="text"
                placeholder="e.g., Python, SQL, Electrical Safety, Typing"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Certifications / licences</label>
              <input
                type="text"
                placeholder="e.g., Typing Certificate, AWS, Nursing Council"
                value={certsText}
                onChange={(e) => setCertsText(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-2 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">Competitive Exam Scores (GATE, JAM, NET, CAT, etc.)</span>
              <button
                type="button"
                onClick={addExam}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-100 rounded-md hover:bg-slate-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add score
              </button>
            </div>
            {examScores.map((ex, idx) => (
              <div key={ex.id} className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <input
                  placeholder="Exam (e.g. GATE)"
                  value={ex.examName}
                  onChange={(e) => {
                    const next = [...examScores];
                    next[idx] = { ...ex, examName: e.target.value };
                    setExamScores(next);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <input
                  placeholder="Paper (e.g. CS)"
                  value={ex.paper}
                  onChange={(e) => {
                    const next = [...examScores];
                    next[idx] = { ...ex, paper: e.target.value };
                    setExamScores(next);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <input
                  placeholder="Score / Rank"
                  value={ex.score}
                  onChange={(e) => {
                    const next = [...examScores];
                    next[idx] = { ...ex, score: e.target.value };
                    setExamScores(next);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <input
                  placeholder="Year"
                  value={ex.year}
                  onChange={(e) => {
                    const next = [...examScores];
                    next[idx] = { ...ex, year: e.target.value };
                    setExamScores(next);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  onClick={() => setExamScores((prev) => prev.filter((item) => item.id !== ex.id))}
                  className="text-xs text-rose-700 hover:underline cursor-pointer text-left sm:text-center"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Preferences & Notifications */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-slate-950">Preferences & Notification Topics</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work mode preference</label>
              <select
                value={workModePreference}
                onChange={(e) => setWorkModePreference(e.target.value as typeof workModePreference)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="any">Any</option>
                <option value="onsite">On-site</option>
                <option value="hybrid">Hybrid</option>
                <option value="remote">Remote / WFH</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => void handleBrowserNotificationPermission()}
                className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                {pushEnabled ? 'Browser notifications enabled' : 'Request browser notification permission'}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {OPPORTUNITY_CATEGORIES.slice(0, 12).map((c) => {
              const active = preferredCategories.includes(c.label);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => togglePrefCat(c.label)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    active ? 'bg-indigo-800 text-white border-indigo-800' : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="text-xs text-slate-600">{savedNotice}</span>
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Career Profile'}
          </button>
        </div>
      </form>
    </div>
  );
};

// ── Saved Opportunities Page ─────────────────────────────────────────────────
export const SavedPage: React.FC<UserPageProps> = ({ onNavigate, onSelectOpportunity }) => {
  const { user, savedOpportunities, opportunities, toggleSave } = useAuth();
  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold">Sign in to view saved opportunities</h1>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950 border-b border-slate-200 pb-4">
        Saved Opportunities
      </h1>
      {savedOpportunities.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-slate-600">No saved opportunities yet.</p>
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="text-sm font-medium text-indigo-800 hover:underline cursor-pointer"
          >
            Explore opportunities →
          </button>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {savedOpportunities.map((saved) => {
            const full = opportunities.find((o) => o.id === saved.opportunityId);
            return (
              <div key={saved.id} className="p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => (full ? onSelectOpportunity(full) : onNavigate('explore'))}
                    className="font-medium text-sm text-slate-950 hover:text-indigo-800 text-left cursor-pointer"
                  >
                    {saved.opportunityTitle}
                  </button>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {saved.organisation}
                    {saved.applicationEndDate ? ` · Ends ${saved.applicationEndDate}` : ''}
                  </p>
                </div>
                {full && (
                  <button
                    type="button"
                    onClick={() => void toggleSave(full)}
                    className="text-xs font-medium text-slate-500 hover:text-rose-700 cursor-pointer shrink-0"
                  >
                    Remove
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ── External Application Tracker Page ────────────────────────────────────────
const TRACKER_STATUS_OPTIONS: { value: ApplicationStatus; label: string }[] = [
  { value: 'interested', label: 'Interested' },
  { value: 'preparing', label: 'Preparing' },
  { value: 'applied_externally', label: 'Applied Externally' },
  { value: 'admit_card', label: 'Admit Card Issued' },
  { value: 'exam_completed', label: 'Exam Completed' },
  { value: 'result_awaited', label: 'Result Awaited' },
  { value: 'selected', label: 'Selected' },
  { value: 'rejected', label: 'Not Selected' },
];

export const TrackerPage: React.FC<UserPageProps> = ({ onNavigate }) => {
  const { user, applications, refreshUserData } = useAuth();
  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold">Sign in to track applications</h1>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const updateStatus = async (appId: string, item: (typeof applications)[0], status: ApplicationStatus) => {
    void appId;
    await upsertApplicationTrack(user.uid, {
      opportunityId: item.opportunityId,
      opportunityTitle: item.opportunityTitle,
      organisation: item.organisation,
      applicationUrl: item.applicationUrl,
      status,
      appliedDate: item.appliedDate,
      nextDeadline: item.nextDeadline,
      notes: item.notes,
    });
    await refreshUserData();
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="border-b border-slate-200 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
            Application Tracker
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Personal log of applications you submit directly on official recruiting websites.
          </p>
        </div>
        {applications.length > 0 && (
          <button
            type="button"
            onClick={() => {
              const token = localStorage.getItem('govcareer_session_token') || '';
              window.open(`/api/export/applications.csv?token=${encodeURIComponent(token)}`, '_blank');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer self-start"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        )}
      </div>

      {applications.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-slate-600">You are not tracking any applications yet.</p>
          <button
            type="button"
            onClick={() => onNavigate('explore')}
            className="text-sm font-medium text-indigo-800 hover:underline cursor-pointer"
          >
            Find opportunities →
          </button>
        </div>
      ) : (
        <>
          <div className="hidden md:block bg-white border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Opportunity</th>
                  <th className="px-4 py-3 font-medium">Organisation</th>
                  <th className="px-4 py-3 font-medium">Stage</th>
                  <th className="px-4 py-3 font-medium">Deadline</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {applications.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 font-medium text-slate-950">{item.opportunityTitle}</td>
                    <td className="px-4 py-3 text-slate-600">{item.organisation}</td>
                    <td className="px-4 py-3">
                      <select
                        value={item.status}
                        onChange={(e) => void updateStatus(item.id, item, e.target.value as ApplicationStatus)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        {TRACKER_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {item.nextDeadline || '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                      {item.applicationUrl && (
                        <a
                          href={item.applicationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-indigo-800 hover:underline"
                        >
                          Portal <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteApplicationTrack(item.id);
                          await refreshUserData();
                        }}
                        className="text-xs text-rose-700 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="md:hidden space-y-3">
            {applications.map((item) => (
              <div key={item.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div>
                  <div className="font-semibold text-sm text-slate-950">{item.opportunityTitle}</div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {item.organisation} {item.nextDeadline ? `· Ends ${item.nextDeadline}` : ''}
                  </div>
                </div>
                <select
                  value={item.status}
                  onChange={(e) => void updateStatus(item.id, item, e.target.value as ApplicationStatus)}
                  className="w-full min-h-[42px] px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {TRACKER_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100">
                  {item.applicationUrl ? (
                    <a
                      href={item.applicationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-indigo-800 font-medium hover:underline"
                    >
                      Official Portal <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : <span />}
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteApplicationTrack(item.id);
                      await refreshUserData();
                    }}
                    className="text-rose-700 font-medium cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

// ── Notifications Page (Real Mobile Web Push + Live Alerts) ──────────────────
export const NotificationsPage: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const { user, profile, notifications, refreshUserData } = useAuth();
  const [pushStatus, setPushStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const handleEnablePush = async () => {
    setBusy(true);
    setPushStatus('Requesting notification permission and connecting to Web Push…');
    const res = await enableWebPushNotifications(
      profile?.notificationCategories ?? [],
      profile?.preferredLocations ?? []
    );
    setPushStatus(res.message);
    setBusy(false);
    await refreshUserData();
  };

  const handleDisablePush = async () => {
    setBusy(true);
    await disableWebPushNotifications();
    setPushStatus('Push notifications disabled on this device.');
    setBusy(false);
  };

  const handleTestPush = async () => {
    setBusy(true);
    try {
      const res = await sendTestPushToSelf();
      setPushStatus(res.message);
      await refreshUserData();
    } catch (err) {
      setPushStatus(err instanceof Error ? err.message : 'Test alert failed.');
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <Smartphone className="w-8 h-8 text-indigo-800 mx-auto" />
        <h1 className="font-display text-2xl font-bold">Sign in for Mobile Job Alerts</h1>
        <p className="text-sm text-slate-600">
          Turn on instant lock-screen push notifications for new jobs, updates, and closing deadlines.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">
            Mobile Alerts & Notifications
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Receive real-time push alerts on Android Chrome, desktop browsers, or iPhone/iPad (Add to Home Screen).
          </p>
        </div>
        {notifications.length > 0 && (
          <button
            type="button"
            onClick={async () => {
              await markAllNotificationsRead();
              await refreshUserData();
            }}
            className="text-xs font-semibold text-indigo-800 hover:underline shrink-0 cursor-pointer"
          >
            Mark all read
          </button>
        )}
      </div>

      {/* Mobile Web Push Activation Card */}
      <div className="bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300">
              <Bell className="w-4 h-4" /> Real VAPID Web Push (Zero Setup Required)
            </div>
            <h2 className="font-display text-xl font-bold">Get job alerts directly on your phone</h2>
            <p className="text-xs text-slate-300 leading-relaxed max-w-xl">
              Instant notifications when new verified jobs open, deadlines are extended, or your saved jobs are about to close. On iPhone/iPad: tap Share → Add to Home Screen first.
            </p>
          </div>
          <Smartphone className="w-8 h-8 text-sky-300 shrink-0 hidden sm:block" />
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleEnablePush()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-sky-400 text-slate-950 rounded-lg hover:bg-sky-300 cursor-pointer disabled:opacity-60"
          >
            <Bell className="w-3.5 h-3.5" /> Enable Mobile Push Alerts
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleTestPush()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-white/10 text-white border border-white/20 rounded-lg hover:bg-white/20 cursor-pointer disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" /> Send Test Alert to My Phone
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDisablePush()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
          >
            Turn off on this device
          </button>
        </div>
        {pushStatus && (
          <div className="text-xs bg-white/10 border border-white/15 rounded-lg px-3.5 py-2.5 text-sky-100">
            {pushStatus}
          </div>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
          No notifications right now. Verified alerts and deadline updates appear here automatically.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {notifications.map((n) => {
            const officialUrl = (n as NotificationItem & { officialUrl?: string }).officialUrl;
            return (
              <div key={n.id} className={`p-5 flex items-start justify-between gap-4 ${!n.isRead ? 'bg-indigo-50/30' : ''}`}>
                <div className="space-y-1 min-w-0">
                  <div className="text-xs text-slate-500">
                    {n.category} {!n.isRead ? '· Unread' : '· Read'}
                  </div>
                  <div className="font-semibold text-sm text-slate-950">{n.title}</div>
                  <p className="text-sm text-slate-600">{n.message}</p>
                  {officialUrl && /^https?:\/\//i.test(officialUrl) && (
                    <a
                      href={officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-800 hover:underline pt-1"
                    >
                      Open Official Site <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={async () => {
                      await markNotificationRead(n.id);
                      await refreshUserData();
                    }}
                    className="text-xs font-medium text-indigo-800 hover:underline shrink-0 cursor-pointer"
                  >
                    Mark read
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
