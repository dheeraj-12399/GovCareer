export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'MODERATOR' | 'USER';

export type OpportunitySector = 'government' | 'private' | 'psu' | 'academic' | 'research';

export type OpportunityStatus =
  | 'discovered'
  | 'pending_verification'
  | 'published'
  | 'upcoming'
  | 'closing_soon'
  | 'closed'
  | 'expired'
  | 'postponed'
  | 'cancelled'
  | 'rejected';

export type ApplicationStatus =
  | 'interested'
  | 'preparing'
  | 'applied_externally'
  | 'admit_card'
  | 'exam_completed'
  | 'result_awaited'
  | 'selected'
  | 'rejected';

export type EligibilityStatus =
  | 'eligible'
  | 'needs_verification'
  | 'not_eligible'
  | 'future_eligibility';

export interface QualificationRecord {
  id: string;
  level: string;
  stream: string;
  specialisation: string;
  passingYear: string;
  scoreType: 'percentage' | 'cgpa';
  scoreValue: number;
  status: 'completed' | 'ongoing';
}

export interface ExamScoreRecord {
  id: string;
  examName: string;
  paper: string;
  score: string;
  year: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  fullName: string;
  photoURL?: string;
  authProvider?: 'google' | 'password' | string;
  dob?: string;
  state?: string;
  domicile?: string;
  reservationCategory?: 'General' | 'OBC-NCL' | 'SC' | 'ST' | 'EWS' | 'PwBD' | 'Prefer not to say';
  nationality?: string;
  qualifications?: QualificationRecord[];
  skills?: string[];
  certifications?: string[];
  experienceYears?: number;
  examScores?: ExamScoreRecord[];
  preferredCategories?: string[];
  preferredLocations?: string[];
  workModePreference?: 'any' | 'onsite' | 'hybrid' | 'remote';
  notificationCategories?: string[];
  pushEnabled?: boolean;
  status: 'active' | 'suspended';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffRole {
  uid: string;
  email: string;
  fullName?: string;
  role: UserRole;
  assignedCategories?: string[];
  assignedStates?: string[];
  active: boolean;
  grantedBy: string;
  updatedAt?: unknown;
}

export interface EligibilityConditionGroup {
  id: string;
  label: string;
  operator: 'OR' | 'AND';
  type: 'qualification' | 'skill' | 'certification' | 'exam';
  values: string[];
  mandatory: boolean;
}

export interface SourceHistoryEntry {
  at: string;
  actor: string;
  action: string;
  note?: string;
}

export interface SourceCheckEntry {
  checkedAt: string;
  httpStatus: number;
  healthStatus: 'healthy' | 'degraded' | 'error';
  error?: string;
}

export interface Opportunity {
  id: string;
  title: string;
  organisation: string;
  department?: string;
  sector: OpportunitySector;
  category: string;
  subCategory?: string;
  noticeType?: 'new' | 'corrigendum' | 'extended' | 'postponed' | 'cancelled' | string;
  states?: string[];
  locationText?: string;
  workMode?: 'onsite' | 'hybrid' | 'remote' | 'varies';
  qualifications?: string[];
  eligibilityGroups?: EligibilityConditionGroup[];
  skills?: string[];
  experienceMinYears?: number;
  experienceMaxYears?: number;
  minAge?: number;
  maxAge?: number;
  minPercentage?: number;
  salaryText?: string;
  vacanciesText?: string;
  applicationStartDate?: string;
  applicationEndDate?: string;
  examDate?: string;
  summary?: string;
  sourceName: string;
  sourceUrl: string;
  notificationUrl?: string;
  applicationUrl?: string;
  checksum?: string;
  status: OpportunityStatus;
  isVerified: boolean;
  isTestData: boolean;
  verificationNotes?: string;
  cancellationReason?: string;
  postponedNote?: string;
  sourceHistory?: SourceHistoryEntry[];
  previousChecksum?: string;
  verifiedBy?: string;
  verifiedAt?: unknown;
  lastCheckedAt?: string;
  version?: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RecruitmentSource {
  id: string;
  name: string;
  organisation: string;
  category: string;
  state?: string;
  websiteUrl: string;
  collectionMethod: 'official_portal_manual' | 'rss_feed' | 'authorized_api' | 'email_feed' | 'pdf_upload';
  schedule?: string;
  checkIntervalMinutes?: number;
  autoCollectEnabled?: boolean;
  permissionNotes?: string;
  healthStatus: 'healthy' | 'degraded' | 'unchecked' | 'error';
  lastCheckedAt?: string;
  lastSuccessfulCollectionAt?: string;
  lastContentHash?: string;
  lastRunStatus?: 'success' | 'unchanged' | 'failed' | 'draft_queued';
  consecutiveFailures?: number;
  nextScheduledAt?: string;
  lastHttpStatus?: number;
  lastError?: string;
  checkHistory?: SourceCheckEntry[];
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CollectionRun {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  triggerType: 'scheduled' | 'manual' | 'retry';
  status: 'success' | 'unchanged' | 'failed' | 'draft_queued';
  httpStatus?: number;
  contentType?: string;
  bytesFetched?: number;
  contentHash?: string;
  durationMs?: number;
  retryCount?: number;
  detectedDraftTitle?: string;
  errorMessage?: string;
  actorUid?: string;
  createdAt?: unknown;
}

export interface SavedOpportunity {
  id: string;
  userId: string;
  opportunityId: string;
  opportunityTitle: string;
  organisation: string;
  applicationEndDate?: string;
  savedAt?: unknown;
}

export interface ApplicationTrack {
  id: string;
  userId: string;
  opportunityId: string;
  opportunityTitle: string;
  organisation: string;
  applicationUrl?: string;
  status: ApplicationStatus;
  appliedDate?: string;
  nextDeadline?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LinkReport {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  reportedUrl?: string;
  reason: 'broken_link' | 'wrong_portal' | 'expired_listing' | 'misleading_info' | 'duplicate';
  details?: string;
  reporterId: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  resolutionNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExamCalendarItem {
  id: string;
  examName: string;
  conductingBody: string;
  category: string;
  stage?: string;
  expectedDate: string;
  officialUrl: string;
  isConfirmed: boolean;
  isTestData: boolean;
  notes?: string;
  updatedAt?: unknown;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  category: string;
  opportunityId?: string;
  isRead: boolean;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt?: unknown;
}

export interface EligibilityCheckItem {
  label: string;
  status: 'pass' | 'fail' | 'missing' | 'future';
  detail: string;
}

export interface EligibilityResult {
  overallStatus: EligibilityStatus;
  summary: string;
  checks: EligibilityCheckItem[];
  disclaimer: string;
}

export interface AppRelease {
  id: string;
  versionName: string;
  versionCode: number;
  releaseDate: string;
  minAndroidVersion: string;
  packageName: string;
  signingCertSha256: string;
  fileSizeBytes: number;
  sha256Checksum: string;
  objectStorageUrl: string;
  releaseNotes: string;
  updateType: 'optional' | 'critical';
  status: 'draft' | 'approved' | 'disabled' | 'archived';
  isCurrent: boolean;
  downloadCount: number;
  malwareScanStatus: 'not_configured' | 'pending' | 'clean' | 'flagged';
  approvedBy?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AppRoute =
  | 'home'
  | 'explore'
  | 'opportunity'
  | 'qualifications'
  | 'states'
  | 'exams'
  | 'eligibility'
  | 'resources'
  | 'download-app'
  | 'dashboard'
  | 'profile'
  | 'saved'
  | 'tracker'
  | 'notifications'
  | 'auth'
  | 'admin'
  | 'about'
  | 'contact'
  | 'privacy'
  | 'terms';
