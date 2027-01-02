import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Flag,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings,
  Shield,
  Smartphone,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { authFetch } from '../lib/firebase.ts';
import {
  deleteAppRelease,
  deleteOpportunity,
  extendOpportunityDeadline,
  listAllAppReleases,
  listAllOpportunitiesForStaff,
  listAllUsers,
  listLinkReportsForStaff,
  publishOrRollbackRelease,
  saveAppRelease,
  saveOpportunity,
  setUserAccountStatus,
  triggerExpirySweepNow,
  updateLinkReport,
} from '../lib/dataService.ts';
import { OPPORTUNITY_CATEGORIES } from '../data/taxonomy.ts';
import type { AppRelease, AppRoute, LinkReport, Opportunity, OpportunitySector, UserProfile } from '../types/govcareer.ts';

type Tab = 'overview' | 'jobs' | 'duplicates' | 'feeds' | 'alerts' | 'users' | 'releases' | 'reports' | 'settings';

interface LiveFeedInfo {
  id: string;
  name: string;
  url: string;
  sector: string;
}

interface DuplicateGroup {
  key: string;
  count: number;
  items: Array<{ id: string; title: string; organisation: string; category: string; applicationEndDate?: string; status: string }>;
}

interface CampaignRecord {
  id: string;
  title: string;
  category: string;
  fcmSent: number;
  webPushSent: number;
  telegramSent: number;
  createdAt: string;
}

interface AdminSettings {
  autoExpiryEnabled: boolean;
  expiryIntervalSeconds: number;
  autoSourceSyncEnabled: boolean;
  sourceSyncIntervalMinutes: number;
  closingSoonDays: number;
  telegramEnabled: boolean;
  telegramBotTokenSet: boolean;
  telegramChatId: string;
  scheduler?: {
    lastExpirySweepAt: string;
    lastExpiryCount: number;
    lastLiveFeedSyncAt: string;
    lastLiveFeedInserted: number;
    istToday: string;
  };
  push?: {
    activeSubscriptions: number;
    registeredAndroidDevices?: number;
    fcmHttpV1Ready?: boolean;
    telegramConfigured: boolean;
  };
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export const AdminConsole: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const { user, isStaff, isAdmin, isSuperAdmin, refreshPublicData } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');
  const [jobs, setJobs] = useState<Opportunity[]>([]);
  const [feeds, setFeeds] = useState<LiveFeedInfo[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [releases, setReleases] = useState<AppRelease[]>([]);
  const [reports, setReports] = useState<LinkReport[]>([]);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);

  const [jobFilter, setJobFilter] = useState<'active' | 'expired' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Add Job Modal State
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOrg, setNewOrg] = useState('');
  const [newSector, setNewSector] = useState<OpportunitySector>('government');
  const [newCategory, setNewCategory] = useState('Indian Army & Agniveer');
  const [newLocation, setNewLocation] = useState('All India');
  const [newEndDate, setNewEndDate] = useState('');
  const [newVacancies, setNewVacancies] = useState('');
  const [newSalary, setNewSalary] = useState('');
  const [newApplyUrl, setNewApplyUrl] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [extendDates, setExtendDates] = useState<Record<string, string>>({});

  // Broadcast Alert Form
  const [alertTitle, setAlertTitle] = useState('');
  const [alertBody, setAlertBody] = useState('');
  const [alertCategory, setAlertCategory] = useState('Broadcast');
  const [alertTopic, setAlertTopic] = useState('');
  const [telegramToken, setTelegramToken] = useState('');

  // APK Release Form (aligned to com.govcareer.app!)
  const [relVerName, setRelVerName] = useState('');
  const [relVerCode, setRelVerCode] = useState('2');
  const [relMinAndroid, setRelMinAndroid] = useState('Android 7.0 (API 24)');
  const [relSize, setRelSize] = useState('');
  const [relSha256, setRelSha256] = useState('');
  const [relCertSha256, setRelCertSha256] = useState('');
  const [relUrl, setRelUrl] = useState('');
  const [relNotes, setRelNotes] = useState('');
  const [relType, setRelType] = useState<'optional' | 'critical'>('optional');
  const [apkCheckNote, setApkCheckNote] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [allJobs, feedResp, dupResp, cmpResp, repList, healthResp, setResp, usrList, relList] =
        await Promise.all([
          listAllOpportunitiesForStaff(),
          authFetch('/api/live-feeds').then((r) => (r.ok ? r.json() : { feeds: [] })).catch(() => ({ feeds: [] })),
          authFetch('/api/admin/duplicates').then((r) => (r.ok ? r.json() : { groups: [] })).catch(() => ({ groups: [] })),
          authFetch('/api/admin/campaigns').then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] })),
          listLinkReportsForStaff().catch(() => [] as LinkReport[]),
          isAdmin ? authFetch('/api/admin/health').then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
          isAdmin ? authFetch('/api/admin/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
          isAdmin ? listAllUsers().catch(() => [] as UserProfile[]) : Promise.resolve([] as UserProfile[]),
          isAdmin ? listAllAppReleases().catch(() => [] as AppRelease[]) : Promise.resolve([] as AppRelease[]),
        ]);
      setJobs(allJobs);
      setFeeds((feedResp as { feeds?: LiveFeedInfo[] }).feeds ?? []);
      setDuplicates((dupResp as { groups?: DuplicateGroup[] }).groups ?? []);
      setCampaigns((cmpResp as { items?: CampaignRecord[] }).items ?? []);
      setReports(repList);
      setHealth(healthResp as Record<string, unknown> | null);
      if (setResp) setSettings(setResp as AdminSettings);
      setUsersList(usrList);
      setReleases(relList);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Could not load admin data.');
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isStaff) void loadAll();
  }, [isStaff, loadAll]);

  if (!user || !isStaff) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <Shield className="w-8 h-8 text-indigo-800 mx-auto" />
        <h1 className="font-display text-2xl font-bold text-slate-950">Admin Access Required</h1>
        <p className="text-sm text-slate-600">
          Sign in with your administrator account to manage live jobs, duplicates, FCM campaigns, users, and signed APK releases.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('auth')}
          className="px-5 py-2.5 text-sm font-semibold bg-slate-950 text-white rounded-lg cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const activeJobs = jobs.filter((j) => ['published', 'upcoming', 'closing_soon', 'postponed'].includes(j.status));
  const expiredJobs = jobs.filter((j) => ['expired', 'closed', 'cancelled'].includes(j.status));
  const openReports = reports.filter((r) => r.status === 'open');

  const filteredJobs = (jobFilter === 'active' ? activeJobs : jobFilter === 'expired' ? expiredJobs : jobs).filter(
    (j) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return `${j.title} ${j.organisation} ${j.category} ${j.subCategory ?? ''}`.toLowerCase().includes(q);
    }
  );

  const handleSyncLiveFeeds = async () => {
    setBusy(true);
    setStatusMsg('Fetching real-world jobs (Govt, Army/Agniveer, Navy, Air Force, CAPF, Tech)…');
    try {
      const resp = await authFetch('/api/live-sync', {
        method: 'POST',
        body: JSON.stringify({ notifyNew: true }),
      });
      const data = (await resp.json()) as { summary?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Sync failed.');
      setStatusMsg(data.summary || 'Live sync completed.');
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSweepExpired = async () => {
    setBusy(true);
    try {
      const res = await triggerExpirySweepNow();
      setStatusMsg(res.summary);
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Expiry sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newApplyUrl.startsWith('http')) {
      setStatusMsg('Please enter a valid official apply URL starting with https://');
      return;
    }
    setBusy(true);
    try {
      await saveOpportunity(
        {
          id: `job-${Date.now().toString(36)}`,
          title: newTitle.trim(),
          organisation: newOrg.trim(),
          sector: newSector,
          category: newCategory,
          states: [newLocation.trim() || 'All India'],
          locationText: newLocation.trim() || 'All India',
          workMode: newSector === 'private' ? 'remote' : 'onsite',
          qualifications: ['Any Graduate'],
          vacanciesText: newVacancies.trim(),
          salaryText: newSalary.trim(),
          applicationEndDate: newEndDate.trim(),
          summary: newSummary.trim() || 'Verified listing published by administrator. Apply on the official portal.',
          sourceName: newOrg.trim(),
          sourceUrl: newApplyUrl.trim(),
          notificationUrl: newApplyUrl.trim(),
          applicationUrl: newApplyUrl.trim(),
          status: 'published',
          isVerified: true,
          isTestData: false,
          createdBy: user.uid,
        },
        true
      );
      setShowAdd(false);
      setNewTitle(''); setNewOrg(''); setNewEndDate(''); setNewVacancies('');
      setNewSalary(''); setNewApplyUrl(''); setNewSummary('');
      setStatusMsg('Job published live and mobile subscribers notified.');
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to create job.');
    } finally {
      setBusy(false);
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const resp = await authFetch('/api/fcm/send', {
        method: 'POST',
        body: JSON.stringify({
          title: alertTitle.trim(),
          body: alertBody.trim(),
          category: alertCategory,
          topic: alertTopic.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as { message?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || 'Campaign failed.');
      setAlertTitle('');
      setAlertBody('');
      setStatusMsg(`Campaign dispatched: ${data.message || 'Done.'}`);
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Broadcast failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleInspectApk = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setApkCheckNote('Uploading & verifying signed APK on server…');
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setApkCheckNote('Rejected: select a valid .apk file.');
      return;
    }
    try {
      const resp = await authFetch('/api/admin/releases/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'x-apk-filename': file.name,
        },
        body: file,
      });
      const data = (await resp.json().catch(() => ({}))) as {
        storageRef?: string;
        fileSizeBytes?: number;
        sha256Checksum?: string;
        error?: string;
      };
      if (!resp.ok) {
        setApkCheckNote(`Rejected: ${data.error || `HTTP ${resp.status}`}`);
        return;
      }
      setRelUrl(data.storageRef || '');
      setRelSize(String(data.fileSizeBytes || file.size));
      setRelSha256(data.sha256Checksum || '');
      setApkCheckNote(`Verified & uploaded signed APK (${formatBytes(data.fileSizeBytes || file.size)}). SHA-256 and storage path auto-filled — enter version & click Save Draft Release.`);
    } catch (err) {
      setApkCheckNote(err instanceof Error ? err.message : 'APK upload failed.');
    }
  };

  const handleRegisterRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!relUrl.startsWith('https://') && !relUrl.startsWith('local:')) {
      setStatusMsg('Upload a signed .apk file above or enter a valid https:// URL.');
      return;
    }
    if (!/^[a-fA-F0-9]{64}$/.test(relSha256.trim())) {
      setStatusMsg('Enter a valid 64-character SHA-256 checksum.');
      return;
    }
    setBusy(true);
    try {
      await saveAppRelease(
        {
          id: `rel-v${relVerCode}-${Date.now().toString(36)}`,
          packageName: 'com.govcareer.app',
          versionName: relVerName.trim(),
          versionCode: Number(relVerCode) || 2,
          releaseDate: new Date().toISOString().slice(0, 10),
          minAndroidVersion: relMinAndroid.trim(),
          signingCertSha256: relCertSha256.trim().toLowerCase(),
          fileSizeBytes: Number(relSize) || 0,
          sha256Checksum: relSha256.trim().toLowerCase(),
          objectStorageUrl: relUrl.trim(),
          releaseNotes: relNotes.trim(),
          updateType: relType,
          status: 'draft',
          isCurrent: false,
          downloadCount: 0,
          malwareScanStatus: 'pending',
          createdBy: user.uid,
        },
        true
      );
      setRelVerName(''); setRelUrl(''); setRelNotes(''); setRelSha256(''); setRelSize(''); setApkCheckNote('');
      setStatusMsg('Draft APK release saved! Click "Publish Live" to show it on /download-app.');
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save release.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDuplicates = async (ids: string[]) => {
    setBusy(true);
    try {
      const resp = await authFetch('/api/admin/duplicates/remove', {
        method: 'POST',
        body: JSON.stringify({ removeIds: ids }),
      });
      const d = (await resp.json()) as { deleted?: number };
      setStatusMsg(`Removed ${d.deleted ?? 0} duplicate record(s).`);
      await Promise.all([loadAll(), refreshPublicData()]);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setBusy(true);
    try {
      const resp = await authFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...settings, telegramBotToken: telegramToken.trim() || undefined }),
      });
      if (!resp.ok) throw new Error('Could not save settings.');
      setTelegramToken('');
      setStatusMsg('Automation schedule saved and restarted.');
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Error saving settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleExtend = async (opp: Opportunity) => {
    const nextDate = extendDates[opp.id] || '2027-03-31';
    setBusy(true);
    try {
      await extendOpportunityDeadline(opp.id, nextDate);
      setStatusMsg(`Restored "${opp.title}" until ${nextDate}.`);
      await Promise.all([loadAll(), refreshPublicData()]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Extend failed.');
    } finally {
      setBusy(false);
    }
  };

  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: 'overview', label: 'Health & Overview' },
    { id: 'jobs', label: 'Jobs', count: activeJobs.length },
    { id: 'duplicates', label: 'Duplicates', count: duplicates.length || undefined },
    { id: 'feeds', label: 'Live Sources', count: feeds.length },
    { id: 'alerts', label: 'Campaigns' },
    ...(isAdmin ? [{ id: 'users' as Tab, label: 'Users', count: usersList.length }] : []),
    ...(isAdmin ? [{ id: 'releases' as Tab, label: 'APK Releases', count: releases.length }] : []),
    { id: 'reports', label: 'Reports', count: openReports.length || undefined },
    ...(isAdmin ? [{ id: 'settings' as Tab, label: 'Settings' }] : []),
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-semibold text-indigo-800 uppercase tracking-wider">Unified Admin Console</p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">GovCareer Control Center</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSyncLiveFeeds()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> Sync Live Jobs
          </button>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-950 text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Job
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-3 bg-indigo-50 border border-indigo-200 rounded-xl text-xs font-medium text-indigo-950 flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg('')} className="cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-colors ${
              tab === t.id ? 'bg-slate-950 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span className={`ml-1.5 font-mono ${tab === t.id ? 'text-sky-300' : 'text-slate-400'}`}>{t.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* OVERVIEW & SYSTEM HEALTH */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Live Active Jobs', value: activeJobs.length, sub: 'Synced to Web & Android' },
              { label: 'Expired & Removed', value: expiredJobs.length, sub: 'Auto-hidden from public' },
              { label: 'Push Subscribers', value: (settings?.push?.activeSubscriptions ?? 0) + (settings?.push?.registeredAndroidDevices ?? 0), sub: `Web: ${settings?.push?.activeSubscriptions ?? 0} · Android FCM: ${settings?.push?.registeredAndroidDevices ?? 0}` },
              { label: 'Server Memory', value: `${String(health?.memoryRssMb ?? '—')} MB`, sub: `Uptime: ${String(health?.uptimeSeconds ?? 0)}s` },
            ].map((card) => (
              <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
                <div className="text-xs text-slate-500 font-medium">{card.label}</div>
                <div className="font-display text-3xl font-bold text-slate-950 tabular-nums">{card.value}</div>
                <div className="text-xs text-slate-500">{card.sub}</div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-950">
                <Activity className="w-4 h-4 text-emerald-700" /> System Health Matrix
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSweepExpired()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Run Expiry Sweep Now
              </button>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {[
                { label: 'Firebase ID Token Verification', ok: true, note: 'Project: skillful-braid-cqvh5' },
                { label: 'Live SQLite WAL Database', ok: Boolean(health?.ok), note: 'Shared Web + Android API' },
                { label: 'Auto-Expiry Scheduler', ok: Boolean(settings?.autoExpiryEnabled ?? true), note: `Every ${settings?.expiryIntervalSeconds ?? 60}s (IST)` },
                { label: 'VAPID Web Push (PWA)', ok: Boolean(health?.webPushConfigured), note: 'Active zero-config' },
                { label: 'FCM HTTP v1 (Android)', ok: Boolean(settings?.push?.fcmHttpV1Ready), note: settings?.push?.fcmHttpV1Ready ? 'Service account ready' : 'Set FIREBASE_SERVICE_ACCOUNT_JSON' },
                { label: 'SSE Real-Time Stream', ok: true, note: `${String(health?.activeSseConnections ?? 0)} open connection(s)` },
              ].map((s) => (
                <div key={s.label} className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-0.5">
                  <div className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                    <span>{s.label}</span>
                    <span className={s.ok ? 'text-emerald-700' : 'text-amber-700'}>{s.ok ? 'READY' : 'SETUP'}</span>
                  </div>
                  <div className="text-slate-500">{s.note}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* JOBS */}
      {tab === 'jobs' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 justify-between">
            <div className="flex gap-1.5">
              {(['active', 'expired', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setJobFilter(f)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg capitalize cursor-pointer ${
                    jobFilter === f ? 'bg-indigo-800 text-white' : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {f} ({f === 'active' ? activeJobs.length : f === 'expired' ? expiredJobs.length : jobs.length})
                </button>
              ))}
            </div>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, org, Agniveer…"
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white sm:w-64"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {filteredJobs.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No jobs in this view.</div>
            ) : (
              filteredJobs.slice(0, 100).map((job) => (
                <div key={job.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${job.status === 'expired' ? 'bg-slate-200 text-slate-700' : job.status === 'closing_soon' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
                        {job.status.replace('_', ' ')}
                      </span>
                      <span className="text-xs text-slate-500">{job.subCategory || job.category}</span>
                      {job.noticeType && job.noticeType !== 'new' && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-amber-100 text-amber-900 rounded">{job.noticeType}</span>
                      )}
                      {job.applicationEndDate && <span className="text-xs font-mono text-slate-600">Due: {job.applicationEndDate}</span>}
                    </div>
                    <div className="text-sm font-semibold text-slate-950 truncate">{job.title}</div>
                    <div className="text-xs text-slate-500">{job.organisation}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {job.status === 'expired' && (
                      <>
                        <input type="date" value={extendDates[job.id] || '2027-03-31'} onChange={(e) => setExtendDates((p) => ({ ...p, [job.id]: e.target.value }))} className="px-2 py-1 text-xs border border-slate-300 rounded" />
                        <button type="button" onClick={() => void handleExtend(job)} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-700 text-white rounded cursor-pointer"><RotateCcw className="w-3 h-3" /> Restore</button>
                      </>
                    )}
                    {job.applicationUrl && (
                      <a href={job.applicationUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-50">Link <ExternalLink className="w-3 h-3" /></a>
                    )}
                    {isAdmin && (
                      <button type="button" onClick={async () => { await deleteOpportunity(job.id); setStatusMsg(`Deleted: ${job.title}`); await Promise.all([loadAll(), refreshPublicData()]); }} className="px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded cursor-pointer">Delete</button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* DUPLICATE DETECTION */}
      {tab === 'duplicates' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Copy className="w-4 h-4 text-indigo-800" />
            <h2 className="font-display text-lg font-bold text-slate-950">Duplicate Job Detection ({duplicates.length} group(s))</h2>
          </div>
          {duplicates.length === 0 ? (
            <p className="text-sm text-emerald-700 font-medium">No duplicate listings detected across the live database.</p>
          ) : (
            <div className="space-y-4">
              {duplicates.map((g) => (
                <div key={g.key} className="border border-slate-200 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">{g.count} matching records</span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveDuplicates(g.items.slice(1).map((x) => x.id))}
                        className="px-3 py-1 text-xs font-semibold bg-rose-700 text-white rounded-lg cursor-pointer"
                      >
                        Keep Newest & Remove {g.items.length - 1} Duplicate(s)
                      </button>
                    )}
                  </div>
                  {g.items.map((item, idx) => (
                    <div key={item.id} className="text-xs text-slate-700 flex items-center justify-between gap-2 py-1 border-t border-slate-100">
                      <span className="truncate">{idx === 0 ? '★ ' : ''}{item.title} ({item.organisation})</span>
                      <span className="font-mono text-slate-400 shrink-0">{item.status}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* LIVE SOURCES */}
      {tab === 'feeds' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {feeds.map((f) => (
            <div key={f.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-sm text-slate-950">{f.name}</span>
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 bg-slate-100 text-slate-600 rounded">{f.sector}</span>
                </div>
                <div className="text-xs font-mono text-slate-500 truncate">{f.url}</div>
              </div>
              <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-800 hover:underline shrink-0">
                Inspect <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ))}
        </div>
      )}

      {/* NOTIFICATION CAMPAIGNS */}
      {tab === 'alerts' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form onSubmit={handleBroadcast} className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Bell className="w-5 h-5 text-indigo-800" />
              <h2 className="font-display text-lg font-bold text-slate-950">Send Push Campaign</h2>
            </div>
            <input required placeholder="Alert headline (e.g. Army Agniveer GD Notification Out!)" value={alertTitle} onChange={(e) => setAlertTitle(e.target.value)} className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg" />
            <textarea required rows={3} placeholder="Short message with last date & action..." value={alertBody} onChange={(e) => setAlertBody(e.target.value)} className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg" />
            <div className="grid sm:grid-cols-2 gap-3">
              <select value={alertCategory} onChange={(e) => setAlertCategory(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="Broadcast">All Subscribers (Broadcast)</option>
                {OPPORTUNITY_CATEGORIES.map((c) => <option key={c.id} value={c.label}>{c.label}</option>)}
              </select>
              <input placeholder="Optional FCM topic (e.g. defence_agniveer)" value={alertTopic} onChange={(e) => setAlertTopic(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <button type="submit" disabled={busy} className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 cursor-pointer disabled:opacity-60">
              <Send className="w-4 h-4" /> Send to Android, Web & Telegram
            </button>
          </form>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <h3 className="font-display text-lg font-bold text-slate-950">Recent Campaign History</h3>
            {campaigns.length === 0 ? (
              <p className="text-xs text-slate-500">No campaigns sent yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {campaigns.map((c) => (
                  <div key={c.id} className="py-3 space-y-0.5 text-xs">
                    <div className="font-semibold text-slate-900">{c.title}</div>
                    <div className="text-slate-500">
                      {c.category} · FCM: {c.fcmSent} · WebPush: {c.webPushSent} · TG: {c.telegramSent ? 'Yes' : 'No'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* USERS MANAGEMENT */}
      {tab === 'users' && isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-800" />
            <h2 className="font-display text-lg font-bold text-slate-950">Registered Accounts ({usersList.length})</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {usersList.map((u) => (
              <div key={u.uid} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-3 min-w-0">
                  {u.photoURL ? (
                    <img src={u.photoURL} alt={u.fullName} referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover" />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center text-xs font-bold text-slate-700">{(u.fullName || u.email || 'U')[0].toUpperCase()}</div>
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-950 truncate">{u.fullName}</div>
                    <div className="text-xs text-slate-500 truncate">{u.email} · {u.authProvider || 'password'} · {u.status}</div>
                  </div>
                </div>
                {isSuperAdmin && u.uid !== user.uid && (
                  <button
                    type="button"
                    onClick={async () => {
                      await setUserAccountStatus(u.uid, u.status === 'suspended' ? 'active' : 'suspended');
                      await loadAll();
                    }}
                    className="text-xs font-semibold px-3 py-1 border border-slate-300 rounded-lg cursor-pointer self-start"
                  >
                    {u.status === 'suspended' ? 'Restore' : 'Suspend'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* APK RELEASES (com.govcareer.app) */}
      {tab === 'releases' && isAdmin && (
        <div className="space-y-6">
          <form onSubmit={handleRegisterRelease} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-indigo-800" />
                <h2 className="font-display text-lg font-bold text-slate-950">Publish Signed Android APK (com.govcareer.app)</h2>
              </div>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-100 border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-200">
                <Upload className="w-3.5 h-3.5" /> Inspect Local .APK
                <input type="file" accept=".apk" onChange={(e) => void handleInspectApk(e)} className="hidden" />
              </label>
            </div>
            {apkCheckNote && <div className="p-3 text-xs bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-900">{apkCheckNote}</div>}
            <div className="grid sm:grid-cols-3 gap-3">
              <input required placeholder="Version Name (e.g. 1.1.0)" value={relVerName} onChange={(e) => setRelVerName(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input required type="number" min={1} placeholder="Version Code (e.g. 2)" value={relVerCode} onChange={(e) => setRelVerCode(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input placeholder="Min Android" value={relMinAndroid} onChange={(e) => setRelMinAndroid(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input required type="text" placeholder="Uploaded storage ref (local:...) or HTTPS APK URL" value={relUrl} onChange={(e) => setRelUrl(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg sm:col-span-2" />
              <input type="number" placeholder="File Size (bytes)" value={relSize} onChange={(e) => setRelSize(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input required placeholder="APK File SHA-256 (64 hex chars)" value={relSha256} onChange={(e) => setRelSha256(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg sm:col-span-2 font-mono" />
              <select value={relType} onChange={(e) => setRelType(e.target.value as 'optional' | 'critical')} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="optional">Optional Update</option>
                <option value="critical">Critical Update</option>
              </select>
              <input placeholder="Signing Cert SHA-256 (optional)" value={relCertSha256} onChange={(e) => setRelCertSha256(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg sm:col-span-3 font-mono" />
            </div>
            <textarea rows={3} placeholder="What's new in this release..." value={relNotes} onChange={(e) => setRelNotes(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <button type="submit" disabled={busy} className="px-5 py-2.5 text-sm font-semibold bg-slate-950 text-white rounded-lg cursor-pointer">Save Draft Release</button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {releases.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No APK releases registered yet.</div>
            ) : (
              releases.map((r) => (
                <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 text-sm">
                    <div className="font-semibold text-slate-950">
                      v{r.versionName} (Code {r.versionCode}) {r.isCurrent && <span className="ml-2 text-[10px] font-bold px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded">LIVE</span>}
                    </div>
                    <div className="text-xs text-slate-500">{r.packageName} · {formatBytes(r.fileSizeBytes)} · {r.downloadCount} downloads · {r.status}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.isCurrent ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/app/releases/${encodeURIComponent(r.id)}/unpublish`, { method: 'POST' });
                          setStatusMsg(`Unpublished v${r.versionName}.`);
                          await loadAll();
                        }}
                        className="px-3 py-1.5 text-xs font-semibold bg-amber-100 text-amber-900 rounded-lg cursor-pointer"
                      >
                        Unpublish
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await publishOrRollbackRelease(r, releases, user.uid);
                          setStatusMsg(`Published v${r.versionName} live on /download-app!`);
                          await loadAll();
                        }}
                        className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg cursor-pointer"
                      >
                        Publish Live
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteAppRelease(r.id);
                        await loadAll();
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* REPORTS */}
      {tab === 'reports' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {reports.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No reported links yet.</div>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-xs text-slate-500"><Flag className="w-3.5 h-3.5 text-rose-600" /><span className="font-semibold uppercase">{r.reason.replace('_', ' ')}</span> · {r.status}</div>
                  <div className="text-sm font-semibold text-slate-900">{r.opportunityTitle}</div>
                  {r.details && <div className="text-xs text-slate-600">{r.details}</div>}
                </div>
                {r.status !== 'resolved' && (
                  <button type="button" onClick={async () => { await updateLinkReport(r.id, 'resolved', 'Reviewed.'); await loadAll(); }} className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg cursor-pointer shrink-0">Resolve</button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* SETTINGS */}
      {tab === 'settings' && isAdmin && settings && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-3xl">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Settings className="w-5 h-5 text-indigo-800" />
            <h2 className="font-display text-lg font-bold text-slate-950">Automation & Telegram Settings</h2>
          </div>
          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            <label className="flex items-center gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer">
              <input type="checkbox" checked={settings.autoExpiryEnabled} onChange={(e) => setSettings({ ...settings, autoExpiryEnabled: e.target.checked })} />
              <span>Auto-remove expired jobs</span>
            </label>
            <label className="flex items-center gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer">
              <input type="checkbox" checked={settings.autoSourceSyncEnabled} onChange={(e) => setSettings({ ...settings, autoSourceSyncEnabled: e.target.checked })} />
              <span>Auto-sync real-world feeds</span>
            </label>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Feed sync interval (minutes)</label>
              <input type="number" min={5} max={1440} value={settings.sourceSyncIntervalMinutes} onChange={(e) => setSettings({ ...settings, sourceSyncIntervalMinutes: Number(e.target.value) })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Expiry sweep interval (seconds)</label>
              <input type="number" min={30} max={3600} value={settings.expiryIntervalSeconds} onChange={(e) => setSettings({ ...settings, expiryIntervalSeconds: Number(e.target.value) })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 cursor-pointer">
              <input type="checkbox" checked={settings.telegramEnabled} onChange={(e) => setSettings({ ...settings, telegramEnabled: e.target.checked })} />
              Auto-post new jobs to Telegram Mobile Channel
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <input type="password" placeholder={settings.telegramBotTokenSet ? 'Bot token saved' : 'Telegram Bot Token'} value={telegramToken} onChange={(e) => setTelegramToken(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input type="text" placeholder="Chat / Channel ID" value={settings.telegramChatId} onChange={(e) => setSettings({ ...settings, telegramChatId: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold bg-slate-950 text-white rounded-lg cursor-pointer"><Save className="w-4 h-4" /> Save & Restart</button>
        </form>
      )}

      {/* ADD JOB MODAL */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={handleCreateJob} className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-slate-950">Publish Verified Job</h2>
              <button type="button" onClick={() => setShowAdd(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <input required placeholder="Job title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <input required placeholder="Organisation" value={newOrg} onChange={(e) => setNewOrg(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <div className="grid sm:grid-cols-2 gap-3">
              <select value={newSector} onChange={(e) => setNewSector(e.target.value as OpportunitySector)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="government">Government</option>
                <option value="psu">PSU & Banking</option>
                <option value="private">Private & Tech</option>
                <option value="academic">Academic</option>
                <option value="research">Research</option>
              </select>
              <select value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                {OPPORTUNITY_CATEGORIES.map((c) => <option key={c.id} value={c.label}>{c.label}</option>)}
              </select>
              <input placeholder="Location" value={newLocation} onChange={(e) => setNewLocation(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input type="date" value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input placeholder="Vacancies" value={newVacancies} onChange={(e) => setNewVacancies(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              <input placeholder="Salary / Stipend" value={newSalary} onChange={(e) => setNewSalary(e.target.value)} className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <input required type="url" placeholder="Official Apply URL (https://...)" value={newApplyUrl} onChange={(e) => setNewApplyUrl(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <textarea rows={3} placeholder="Brief description & eligibility..." value={newSummary} onChange={(e) => setNewSummary(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer">Cancel</button>
              <button type="submit" disabled={busy} className="px-5 py-2 text-xs font-semibold bg-indigo-800 text-white rounded-lg cursor-pointer">Publish Live & Alert Users</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
