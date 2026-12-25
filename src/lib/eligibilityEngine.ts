import type { EligibilityCheckItem, EligibilityResult, Opportunity, UserProfile } from '../types/govcareer.ts';

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9+]/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchesToken(userText: string, requirement: string): boolean {
  const u = normalize(userText);
  const r = normalize(requirement);
  if (!u || !r) return false;
  if (u === r || u.includes(r) || r.includes(u)) return true;
  if (r.includes('any bachelor') || r.includes('any degree') || r.includes('any graduate')) {
    return ['ba', 'bsc', 'bcom', 'bba', 'bca', 'btech', 'be', 'mbbs', 'bpharm', 'bed', 'nursing', 'graduate'].some(
      (deg) => u.includes(deg)
    );
  }
  return false;
}

function calculateAgeOnDate(dobStr: string, refDateStr?: string): number | null {
  const dob = new Date(dobStr);
  if (Number.isNaN(dob.getTime())) return null;
  const ref = refDateStr ? new Date(refDateStr) : new Date();
  const safeRef = Number.isNaN(ref.getTime()) ? new Date() : ref;
  let age = safeRef.getFullYear() - dob.getFullYear();
  const m = safeRef.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && safeRef.getDate() < dob.getDate())) {
    age -= 1;
  }
  return age;
}

function toPercentageEquivalent(scoreType: 'percentage' | 'cgpa', val: number): number {
  if (scoreType === 'percentage') return val;
  // Standard Indian conversion notice (9.5 multiplier estimate)
  return val <= 10 ? val * 9.5 : val;
}

export function evaluateEligibility(profile: UserProfile | null, opp: Opportunity): EligibilityResult {
  const disclaimer =
    'Rule-based pre-check only. The recruiting organisation makes the final eligibility decision based on the official notification.';

  if (!profile) {
    return {
      overallStatus: 'needs_verification',
      summary: 'Complete your career profile to evaluate qualification, age, skills, and exam score rules.',
      checks: [
        {
          label: 'Career profile',
          status: 'missing',
          detail: 'Sign in and save your qualifications, date of birth, skills, and exam scores.',
        },
      ],
      disclaimer,
    };
  }

  const checks: EligibilityCheckItem[] = [];
  const quals = profile.qualifications ?? [];
  const qualTexts = quals.map((q) => `${q.level} ${q.stream} ${q.specialisation}`.trim());
  const ongoingQualTexts = quals
    .filter((q) => q.status === 'ongoing')
    .map((q) => `${q.level} ${q.stream} ${q.specialisation}`.trim());
  const skills = profile.skills ?? [];
  const certs = profile.certifications ?? [];
  const exams = (profile.examScores ?? []).map((e) => `${e.examName} ${e.paper}`.trim());

  // 1. Structured AND/OR eligibility condition groups
  if (opp.eligibilityGroups && opp.eligibilityGroups.length > 0) {
    for (const group of opp.eligibilityGroups) {
      const pool =
        group.type === 'qualification'
          ? qualTexts
          : group.type === 'skill'
          ? skills
          : group.type === 'certification'
          ? certs
          : exams;

      if (pool.length === 0) {
        checks.push({
          label: group.label,
          status: 'missing',
          detail: `No ${group.type} entries found in your profile. Required (${group.operator}): ${group.values.join(', ')}.`,
        });
        continue;
      }

      const matched = group.values.filter((reqVal) => pool.some((uVal) => matchesToken(uVal, reqVal)));
      const passes = group.operator === 'OR' ? matched.length > 0 : matched.length === group.values.length;

      if (passes) {
        const onlyOngoing =
          group.type === 'qualification' &&
          ongoingQualTexts.length > 0 &&
          group.values.some((reqVal) => ongoingQualTexts.some((o) => matchesToken(o, reqVal))) &&
          !quals
            .filter((q) => q.status === 'completed')
            .some((q) => group.values.some((reqVal) => matchesToken(`${q.level} ${q.stream} ${q.specialisation}`, reqVal)));

        if (onlyOngoing) {
          checks.push({
            label: group.label,
            status: 'future',
            detail: `Matches ongoing qualification (${matched.join(', ')}). Check if final-year candidates are permitted.`,
          });
        } else {
          checks.push({
            label: group.label,
            status: 'pass',
            detail: `Matched ${group.operator} rule: ${matched.join(', ')}.`,
          });
        }
      } else {
        const missingVals = group.values.filter((v) => !matched.includes(v));
        checks.push({
          label: group.label,
          status: group.mandatory ? 'fail' : 'missing',
          detail:
            group.operator === 'OR'
              ? `Requires any one of: ${group.values.join(' OR ')}.`
              : `Missing mandatory conditions: ${missingVals.join(', ')}.`,
        });
      }
    }
  } else if (opp.qualifications && opp.qualifications.length > 0) {
    if (quals.length === 0) {
      checks.push({
        label: 'Qualification',
        status: 'missing',
        detail: `Add your education history to check against: ${opp.qualifications.join(' OR ')}.`,
      });
    } else {
      const matched = opp.qualifications.filter((reqVal) => qualTexts.some((uVal) => matchesToken(uVal, reqVal)));
      if (matched.length > 0) {
        const completedMatch = quals
          .filter((q) => q.status === 'completed')
          .some((q) => opp.qualifications!.some((r) => matchesToken(`${q.level} ${q.stream} ${q.specialisation}`, r)));
        checks.push({
          label: 'Qualification',
          status: completedMatch ? 'pass' : 'future',
          detail: completedMatch
            ? `Matches required qualification: ${matched.join(', ')}.`
            : `Matches ongoing qualification (${matched.join(', ')}). Confirm final-year eligibility in the official PDF.`,
        });
      } else {
        checks.push({
          label: 'Qualification',
          status: 'fail',
          detail: `Requires ${opp.qualifications.join(' OR ')}. No exact match found in your saved qualifications.`,
        });
      }
    }
  }

  // 2. Minimum percentage / CGPA check
  if (typeof opp.minPercentage === 'number' && opp.minPercentage > 0) {
    if (quals.length === 0) {
      checks.push({
        label: 'Minimum marks',
        status: 'missing',
        detail: `Requires at least ${opp.minPercentage}%. Add scores to your profile.`,
      });
    } else {
      const bestPct = Math.max(...quals.map((q) => toPercentageEquivalent(q.scoreType, Number(q.scoreValue) || 0)));
      if (bestPct >= opp.minPercentage) {
        checks.push({
          label: 'Minimum marks',
          status: 'pass',
          detail: `Highest recorded score (~${bestPct.toFixed(1)}%) meets minimum ${opp.minPercentage}%.`,
        });
      } else {
        checks.push({
          label: 'Minimum marks',
          status: 'fail',
          detail: `Highest recorded score (~${bestPct.toFixed(1)}%) is below minimum ${opp.minPercentage}%. Check category relaxations if applicable.`,
        });
      }
    }
  }

  // 3. Age limit check
  if ((typeof opp.minAge === 'number' && opp.minAge > 0) || (typeof opp.maxAge === 'number' && opp.maxAge > 0)) {
    if (!profile.dob) {
      checks.push({
        label: 'Age limit',
        status: 'missing',
        detail: `Add date of birth to verify ${opp.minAge ?? 18}–${opp.maxAge ?? 'No max'} years (before any reservation relaxation).`,
      });
    } else {
      const age = calculateAgeOnDate(profile.dob, opp.applicationEndDate);
      if (age === null) {
        checks.push({
          label: 'Age limit',
          status: 'missing',
          detail: 'Saved date of birth could not be parsed.',
        });
      } else if (typeof opp.minAge === 'number' && age < opp.minAge) {
        checks.push({
          label: 'Age limit',
          status: 'future',
          detail: `Calculated age is ${age}, below minimum ${opp.minAge}. You may qualify in a future cycle.`,
        });
      } else if (typeof opp.maxAge === 'number' && age > opp.maxAge) {
        const hasRelaxationNote =
          profile.reservationCategory && profile.reservationCategory !== 'General' && profile.reservationCategory !== 'Prefer not to say';
        checks.push({
          label: 'Age limit',
          status: hasRelaxationNote ? 'missing' : 'fail',
          detail: hasRelaxationNote
            ? `Base age is ${age} (above general max ${opp.maxAge}). Verify official ${profile.reservationCategory} age relaxation in the notification PDF.`
            : `Calculated age is ${age}, above stated general maximum of ${opp.maxAge} years.`,
        });
      } else {
        checks.push({
          label: 'Age limit',
          status: 'pass',
          detail: `Calculated age (${age} years) is within ${opp.minAge ?? 18}–${opp.maxAge ?? 'No upper limit'} years.`,
        });
      }
    }
  }

  // 4. Work experience check
  if (typeof opp.experienceMinYears === 'number' && opp.experienceMinYears > 0) {
    if (typeof profile.experienceYears !== 'number') {
      checks.push({
        label: 'Work experience',
        status: 'missing',
        detail: `Requires ${opp.experienceMinYears}+ years of experience. Update your profile.`,
      });
    } else if (profile.experienceYears >= opp.experienceMinYears) {
      checks.push({
        label: 'Work experience',
        status: 'pass',
        detail: `${profile.experienceYears} years recorded meets minimum ${opp.experienceMinYears} years.`,
      });
    } else {
      checks.push({
        label: 'Work experience',
        status: 'fail',
        detail: `${profile.experienceYears} years recorded is below required ${opp.experienceMinYears} years.`,
      });
    }
  }

  // 5. State / domicile note (informational unless specific single state)
  if (opp.states && opp.states.length > 0 && !opp.states.includes('All India')) {
    if (!profile.state && !profile.domicile) {
      checks.push({
        label: 'Location / domicile',
        status: 'missing',
        detail: `Opportunity covers ${opp.states.join(', ')}. Verify domicile rules in the original notification.`,
      });
    } else {
      const userRegion = profile.domicile || profile.state || '';
      const inState = opp.states.some((s) => normalize(s) === normalize(userRegion));
      checks.push({
        label: 'Location / domicile',
        status: inState ? 'pass' : 'missing',
        detail: inState
          ? `Your state/domicile (${userRegion}) is listed.`
          : `Listed for ${opp.states.join(', ')}. Check if out-of-state candidates are eligible under General category.`,
      });
    }
  }

  // Determine overall deterministic outcome
  const hasFail = checks.some((c) => c.status === 'fail');
  const hasFuture = checks.some((c) => c.status === 'future');
  const hasMissing = checks.some((c) => c.status === 'missing');

  if (checks.length === 0) {
    return {
      overallStatus: 'needs_verification',
      summary: 'No machine-readable eligibility criteria are stored yet. Review the official notification.',
      checks: [],
      disclaimer,
    };
  }

  if (hasFail) {
    return {
      overallStatus: 'not_eligible',
      summary: 'One or more mandatory criteria did not match your current profile. Verify official relaxations before ruling it out.',
      checks,
      disclaimer,
    };
  }
  if (hasFuture) {
    return {
      overallStatus: 'future_eligibility',
      summary: 'You match ongoing or upcoming criteria. Confirm final-year or future-cycle eligibility in the official notification.',
      checks,
      disclaimer,
    };
  }
  if (hasMissing) {
    return {
      overallStatus: 'needs_verification',
      summary: 'No disqualifying mismatch found, but some profile details or official clauses need verification.',
      checks,
      disclaimer,
    };
  }

  return {
    overallStatus: 'eligible',
    summary: 'All evaluated criteria match your saved profile. Confirm final clauses on the official portal before applying.',
    checks,
    disclaimer,
  };
}

export function calculateProfileCompletion(profile: UserProfile | null): number {
  if (!profile) return 0;
  const checks = [
    Boolean(profile.fullName?.trim()),
    Boolean(profile.dob),
    Boolean(profile.state),
    Boolean(profile.reservationCategory),
    (profile.qualifications?.length ?? 0) > 0,
    (profile.skills?.length ?? 0) > 0,
    typeof profile.experienceYears === 'number',
    (profile.preferredCategories?.length ?? 0) > 0,
    (profile.preferredLocations?.length ?? 0) > 0,
  ];
  const done = checks.filter(Boolean).length;
  return Math.round((done / checks.length) * 100);
}
