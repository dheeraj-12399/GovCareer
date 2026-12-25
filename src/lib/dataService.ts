import { authFetch } from './firebase.ts';
import type {
  AppRelease,
  ApplicationTrack,
  AuditLog,
  CollectionRun,
  ExamCalendarItem,
  LinkReport,
  NotificationItem,
  Opportunity,
  RecruitmentSource,
  SavedOpportunity,
  StaffRole,
  UserProfile,
  UserRole,
} from '../types/govcareer.ts';
import { REFERENCE_EXAM_CALENDAR } from '../data/taxonomy.ts';
import { INDIA_SOURCE_NETWORK, toFirestoreSourcePayload } from '../data/indiaSourceNetwork.ts';

export type Unsubscribe = () => void;

export const PUBLIC_STATUSES = ['published', 'upcoming', 'closing_soon', 'postponed'];

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}-${ts}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
}

async function readJson<T>(resp: Response): Promise<T> {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (HTTP ${resp.status}).`);
  }
  return data as T;
}

// Shared SSE EventSource singleton for instant real-time updates across the entire app
let sseInstance: EventSource | null = null;
const sseListeners = new Map<string, Set<(payload: Record<string, unknown>) => void>>();

export function subscribeLiveEvent(
  eventName: string,
  handler: (payload: Record<string, unknown>) => void
): Unsubscribe {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return () => {};
  if (!sseInstance) {
    sseInstance = new EventSource('/api/events');
    const knownEvents = [
      'connected',
      'opportunities_changed',
      'opportunity_expired',
      'sources_changed',
      'notification_created',
      'exams_changed',
      'scheduler_status',
      'releases_changed',
    ];
    for (const evt of knownEvents) {
      sseInstance.addEventListener(evt, (e) => {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse((e as MessageEvent).data);
        } catch {
          parsed = {};
        }
        sseListeners.get(evt)?.forEach((fn) => fn(parsed));
      });
    }
  }
  if (!sseListeners.has(eventName)) sseListeners.set(eventName, new Set());
  sseListeners.get(eventName)!.add(handler);
  return () => {
    sseListeners.get(eventName)?.delete(handler);
  };
}

// ── User Profile ─────────────────────────────────────────────────────────────
export async function fetchUserProfile(_uid: string): Promise<UserProfile | null> {
  const resp = await authFetch('/api/auth/me');
  if (!resp.ok) return null;
  const data = (await resp.json()) as { profile: UserProfile };
  return data.profile;
}

export async function ensureUserProfile(_uid: string, _email: string, _fullName: string): Promise<UserProfile> {
  const prof = await fetchUserProfile(_uid);
  if (!prof) throw new Error('Profile not found.');
  return prof;
}

export async function saveUserProfile(_uid: string, patch: Partial<UserProfile>): Promise<void> {
  const resp = await authFetch('/api/auth/profile', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  await readJson(resp);
}

export async function listAllUsers(): Promise<UserProfile[]> {
  const data = await readJson<{ items: UserProfile[] }>(await authFetch('/api/admin/users'));
  return data.items;
}

export async function setUserAccountStatus(uid: string, status: 'active' | 'suspended'): Promise<void> {
  await readJson(
    await authFetch(`/api/admin/users/${encodeURIComponent(uid)}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    })
  );
}

// ── Staff Roles (RBAC) ───────────────────────────────────────────────────────
export async function fetchStaffRole(_uid: string): Promise<StaffRole | null> {
  const resp = await authFetch('/api/auth/me');
  if (!resp.ok) return null;
  const data = (await resp.json()) as { staffRole: StaffRole | null };
  return data.staffRole;
}

export async function listStaffRoles(): Promise<StaffRole[]> {
  const data = await readJson<{ items: StaffRole[] }>(await authFetch('/api/admin/staff-roles'));
  return data.items;
}

export async function upsertStaffRole(
  _grantedBy: string,
  roleData: {
    uid: string;
    email: string;
    fullName?: string;
    role: UserRole;
    assignedCategories?: string[];
    assignedStates?: string[];
    active: boolean;
  }
): Promise<void> {
  await readJson(
    await authFetch('/api/admin/staff-roles', {
      method: 'POST',
      body: JSON.stringify(roleData),
    })
  );
}

// ── Opportunities (Public excludes expired/finished jobs automatically!) ─────
export async function listPublicOpportunities(): Promise<Opportunity[]> {
  const data = await readJson<{ items: Opportunity[] }>(await fetch('/api/opportunities', { cache: 'no-store' }));
  return data.items;
}

export function subscribePublicOpportunities(
  onData: (opps: Opportunity[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const load = () => {
    listPublicOpportunities().then(onData).catch((err) => onError?.(err));
  };
  load();
  const unsub1 = subscribeLiveEvent('opportunities_changed', load);
  const unsub2 = subscribeLiveEvent('opportunity_expired', load);
  return () => {
    unsub1();
    unsub2();
  };
}

export async function fetchOpportunityWithChanges(oppId: string): Promise<{
  opportunity: Opportunity;
  changes: Array<{
    id: string;
    changeType: string;
    changedFields: string[];
    summary: string;
    actor: string;
    createdAt: string;
  }>;
}> {
  return readJson(await fetch(`/api/opportunities/${encodeURIComponent(oppId)}`, { cache: 'no-store' }));
}

export async function listAllOpportunitiesForStaff(): Promise<Opportunity[]> {
  const data = await readJson<{ items: Opportunity[] }>(await authFetch('/api/admin/opportunities'));
  return data.items;
}

export async function saveOpportunity(
  opp: Omit<Opportunity, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const cleanId = opp.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  if (isNew) {
    await readJson(
      await authFetch('/api/opportunities', {
        method: 'POST',
        body: JSON.stringify({ ...opp, id: cleanId }),
      })
    );
  } else {
    await readJson(
      await authFetch(`/api/opportunities/${encodeURIComponent(cleanId)}`, {
        method: 'PUT',
        body: JSON.stringify({ ...opp, id: cleanId }),
      })
    );
  }
}

export async function extendOpportunityDeadline(
  oppId: string,
  applicationEndDate: string
): Promise<Opportunity> {
  const data = await readJson<{ opportunity: Opportunity }>(
    await authFetch(`/api/opportunities/${encodeURIComponent(oppId)}/extend`, {
      method: 'POST',
      body: JSON.stringify({ applicationEndDate }),
    })
  );
  return data.opportunity;
}

export async function deleteOpportunity(oppId: string): Promise<void> {
  await readJson(
    await authFetch(`/api/opportunities/${encodeURIComponent(oppId)}`, { method: 'DELETE' })
  );
}

export async function triggerExpirySweepNow(): Promise<{
  ranAt: string;
  istToday: string;
  expiredIds: string[];
  closingSoonIds: string[];
  activatedIds: string[];
  summary: string;
}> {
  return readJson(await authFetch('/api/admin/run-expiry-sweep', { method: 'POST' }));
}

export async function triggerDueSourcesSweepNow(maxBatch = 6): Promise<{
  checked: number;
  message: string;
}> {
  return readJson(
    await authFetch('/api/admin/run-due-sources', {
      method: 'POST',
      body: JSON.stringify({ maxBatch }),
    })
  );
}

// ── Recruitment Sources ──────────────────────────────────────────────────────
export async function listPublicSources(): Promise<RecruitmentSource[]> {
  try {
    const data = await readJson<{ items: RecruitmentSource[] }>(
      await fetch('/api/sources', { cache: 'no-store' })
    );
    if (!data.items.length) return INDIA_SOURCE_NETWORK.map((s) => toFirestoreSourcePayload(s));
    return data.items;
  } catch {
    return INDIA_SOURCE_NETWORK.map((s) => toFirestoreSourcePayload(s));
  }
}

export function subscribePublicSources(onData: (srcs: RecruitmentSource[]) => void): Unsubscribe {
  const load = () => {
    listPublicSources().then(onData).catch(() => undefined);
  };
  load();
  return subscribeLiveEvent('sources_changed', load);
}

export async function saveSource(
  src: Omit<RecruitmentSource, 'createdAt' | 'updatedAt'>,
  _isNew: boolean
): Promise<void> {
  await readJson(
    await authFetch('/api/sources', {
      method: 'POST',
      body: JSON.stringify(src),
    })
  );
}

export async function recordCollectionRun(run: Omit<CollectionRun, 'id' | 'createdAt'>): Promise<string> {
  const data = await readJson<{ id: string }>(
    await authFetch('/api/collection-runs', {
      method: 'POST',
      body: JSON.stringify(run),
    })
  );
  return data.id;
}

export async function listCollectionRuns(): Promise<CollectionRun[]> {
  const data = await readJson<{ items: CollectionRun[] }>(await authFetch('/api/collection-runs'));
  return data.items;
}

export function normalizeOpportunityKey(title: string, organisation: string): string {
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${clean(organisation)}::${clean(title)}`;
}

export function detectDuplicateOpportunity(
  existingList: Opportunity[],
  candidate: { title: string; organisation: string; checksum?: string; sourceUrl?: string }
): Opportunity | null {
  const targetKey = normalizeOpportunityKey(candidate.title, candidate.organisation);
  return (
    existingList.find((o) => {
      if (candidate.checksum && o.checksum && o.checksum === candidate.checksum) return true;
      if (normalizeOpportunityKey(o.title, o.organisation) === targetKey && targetKey.length > 6) return true;
      return false;
    }) ?? null
  );
}

export interface ExpiryAuditResult {
  expired: Opportunity[];
  closingSoon: Opportunity[];
  missingApplyUrl: Opportunity[];
}

export function auditOpportunityPipeline(opps: Opportunity[]): ExpiryAuditResult {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  const expired: Opportunity[] = [];
  const closingSoon: Opportunity[] = [];
  const missingApplyUrl: Opportunity[] = [];

  for (const o of opps) {
    if (['rejected', 'cancelled', 'expired', 'closed'].includes(o.status)) continue;
    if (!o.applicationUrl || !/^https?:\/\//i.test(o.applicationUrl)) {
      missingApplyUrl.push(o);
    }
    if (o.applicationEndDate) {
      const end = new Date(o.applicationEndDate);
      if (!Number.isNaN(end.getTime())) {
        end.setHours(23, 59, 59, 999);
        const diff = end.getTime() - today.getTime();
        if (diff < 0) expired.push(o);
        else if (diff <= sevenDaysMs && o.status !== 'closing_soon') closingSoon.push(o);
      }
    }
  }
  return { expired, closingSoon, missingApplyUrl };
}

// ── Saved Opportunities ──────────────────────────────────────────────────────
export async function listSavedOpportunities(_uid: string): Promise<SavedOpportunity[]> {
  const data = await readJson<{ items: SavedOpportunity[] }>(await authFetch('/api/saved'));
  return data.items;
}

export async function toggleSavedOpportunity(
  _uid: string,
  opp: Opportunity,
  _currentlySavedId?: string
): Promise<boolean> {
  const data = await readJson<{ saved: boolean }>(
    await authFetch('/api/saved/toggle', {
      method: 'POST',
      body: JSON.stringify({
        opportunityId: opp.id,
        opportunityTitle: opp.title,
        organisation: opp.organisation,
        applicationEndDate: opp.applicationEndDate ?? '',
      }),
    })
  );
  return data.saved;
}

// ── Application Tracker ──────────────────────────────────────────────────────
export async function listApplications(_uid: string): Promise<ApplicationTrack[]> {
  const data = await readJson<{ items: ApplicationTrack[] }>(await authFetch('/api/applications'));
  return data.items;
}

export async function upsertApplicationTrack(
  _uid: string,
  payload: {
    opportunityId: string;
    opportunityTitle: string;
    organisation: string;
    applicationUrl?: string;
    status: ApplicationTrack['status'];
    appliedDate?: string;
    nextDeadline?: string;
    notes?: string;
  }
): Promise<void> {
  await readJson(
    await authFetch('/api/applications', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  );
}

export async function deleteApplicationTrack(appId: string): Promise<void> {
  await readJson(
    await authFetch(`/api/applications/${encodeURIComponent(appId)}`, { method: 'DELETE' })
  );
}

// ── Link Reports ─────────────────────────────────────────────────────────────
export async function submitLinkReport(report: {
  opportunityId: string;
  opportunityTitle: string;
  reportedUrl?: string;
  reason: LinkReport['reason'];
  details?: string;
  reporterId: string;
}): Promise<void> {
  await readJson(
    await authFetch('/api/link-reports', {
      method: 'POST',
      body: JSON.stringify(report),
    })
  );
}

export async function listLinkReportsForStaff(): Promise<LinkReport[]> {
  const data = await readJson<{ items: LinkReport[] }>(await authFetch('/api/link-reports'));
  return data.items;
}

export async function updateLinkReport(
  reportId: string,
  status: LinkReport['status'],
  resolutionNote: string
): Promise<void> {
  await readJson(
    await authFetch(`/api/link-reports/${encodeURIComponent(reportId)}`, {
      method: 'PUT',
      body: JSON.stringify({ status, resolutionNote }),
    })
  );
}

// ── Exam Calendar ────────────────────────────────────────────────────────────
export async function listExamCalendar(): Promise<ExamCalendarItem[]> {
  try {
    const data = await readJson<{ items: ExamCalendarItem[] }>(await fetch('/api/exams', { cache: 'no-store' }));
    return data.items.length ? data.items : REFERENCE_EXAM_CALENDAR.map((e) => ({ ...e }));
  } catch {
    return REFERENCE_EXAM_CALENDAR.map((e) => ({ ...e }));
  }
}

export function subscribeExamCalendar(onData: (items: ExamCalendarItem[]) => void): Unsubscribe {
  const load = () => {
    listExamCalendar().then(onData).catch(() => undefined);
  };
  load();
  return subscribeLiveEvent('exams_changed', load);
}

// ── Notifications ────────────────────────────────────────────────────────────
export async function listNotificationsForUser(_uid: string): Promise<NotificationItem[]> {
  const resp = await authFetch('/api/notifications');
  if (!resp.ok) return [];
  const data = (await resp.json()) as { items: NotificationItem[] };
  return data.items;
}

export function subscribeNotificationsForUser(
  uid: string,
  onData: (items: NotificationItem[]) => void
): Unsubscribe {
  const load = () => {
    listNotificationsForUser(uid).then(onData).catch(() => undefined);
  };
  load();
  return subscribeLiveEvent('notification_created', load);
}

export async function createNotification(payload: {
  userId: string;
  title: string;
  message: string;
  category: string;
  opportunityId?: string;
}): Promise<void> {
  await readJson(
    await authFetch('/api/notifications', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  );
}

export async function markNotificationRead(notifId: string): Promise<void> {
  await authFetch(`/api/notifications/${encodeURIComponent(notifId)}/read`, { method: 'POST' });
}

export async function markAllNotificationsRead(): Promise<void> {
  await authFetch('/api/notifications/read-all', { method: 'POST' });
}

// ── Audit Logs ───────────────────────────────────────────────────────────────
export async function logAuditEvent(entry: {
  actorUid: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  await authFetch('/api/admin/audit-logs', {
    method: 'POST',
    body: JSON.stringify(entry),
  }).catch(() => undefined);
}

export async function listAuditLogs(): Promise<AuditLog[]> {
  const data = await readJson<{ items: AuditLog[] }>(await authFetch('/api/admin/audit-logs'));
  return data.items;
}

// ── Admin Seed Helpers ───────────────────────────────────────────────────────
export async function syncIndiaSourceNetworkToDb(
  _existingSourceIds?: Set<string>
): Promise<{
  created: number;
  skipped: number;
  totalCatalog: number;
}> {
  return readJson(await authFetch('/api/sources/sync-catalog', { method: 'POST' }));
}

export async function seedOfficialSourcesToDb(): Promise<number> {
  const res = await syncIndiaSourceNetworkToDb();
  return res.created;
}

export async function seedExamCalendarToDb(): Promise<number> {
  const res = await readJson<{ count: number }>(await authFetch('/api/exams/seed', { method: 'POST' }));
  return res.count;
}

export async function seedTestFixtureOpportunities(_actorUid: string): Promise<number> {
  const res = await readJson<{ count: number }>(
    await authFetch('/api/admin/seed-test-fixtures', { method: 'POST' })
  );
  return res.count;
}

// ── Android APK Release Management ───────────────────────────────────────────
export function subscribeApprovedAppReleases(onData: (releases: AppRelease[]) => void): Unsubscribe {
  const load = () => {
    fetch('/api/app/releases/approved', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { items?: AppRelease[] }) => onData(d.items ?? []))
      .catch(() => onData([]));
  };
  load();
  return subscribeLiveEvent('releases_changed', load);
}

export async function listAllAppReleases(): Promise<AppRelease[]> {
  const data = await readJson<{ items: AppRelease[] }>(await authFetch('/api/app/releases/all'));
  return data.items;
}

export async function saveAppRelease(
  release: Omit<AppRelease, 'createdAt' | 'updatedAt'>,
  _isNew: boolean
): Promise<void> {
  await readJson(
    await authFetch('/api/app/releases', {
      method: 'POST',
      body: JSON.stringify(release),
    })
  );
}

export async function publishOrRollbackRelease(
  targetRelease: AppRelease,
  _allReleases: AppRelease[],
  _approverUid: string
): Promise<void> {
  await readJson(
    await authFetch(`/api/app/releases/${encodeURIComponent(targetRelease.id)}/publish`, {
      method: 'POST',
    })
  );
}

export async function incrementReleaseDownloadCount(releaseId: string): Promise<void> {
  await fetch(`/api/app/releases/${encodeURIComponent(releaseId)}/download`, { method: 'POST' }).catch(
    () => undefined
  );
}

export async function deleteAppRelease(releaseId: string): Promise<void> {
  await readJson(
    await authFetch(`/api/app/releases/${encodeURIComponent(releaseId)}`, { method: 'DELETE' })
  );
}
