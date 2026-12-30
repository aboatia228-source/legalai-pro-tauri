/**
 * Types for the deadline engine.
 *
 * The engine computes procedural periods from the article text, never from a model. A rule that
 * cannot be applied returns a reason instead of a date: either the fact that starts the count is
 * missing, or the article itself is not cleared for use yet.
 */

export type DeadlineBranch = 'civil' | 'criminal' | 'administrative' | 'arbitration' | 'family' | 'parked';

export interface DeadlineCitation {
  /** Code number, e.g. 13/1968 */
  code: string;
  /** Article number, in Arabic-Indic digits as printed */
  number: string;
  /** The operative sentence the rule was read out of */
  quote: string;
  /** Which code is in force today, when a code that is not yet applicable also governs the point */
  note?: string;
}

export type DeadlineRuleStatus = 'active' | 'needs-verification' | 'parked';

export type JudgmentKind = 'in_present' | 'in_absentia' | 'after_objection';

export interface DeadlineFacts {
  /** تاريخ صدور الحكم أو النطق به */
  judgmentDate?: string | null;
  judgmentKind?: JudgmentKind | null;
  /** تاريخ إعلان الحكم */
  serviceDate?: string | null;
  /** هل الإعلان لشخص المحكوم عليه */
  servedInPerson?: boolean | null;
  /** هل حضر المحكوم عليه أي جلسة أو قدّم مذكرة بدفاعه */
  attendedAllSessions?: boolean | null;
  role?: 'party' | 'public_prosecutor' | null;
  urgency?: 'urgent' | 'substantive' | null;
  /** تاريخ نشر القرار الإداري أو إعلان صاحب الشأن به */
  noticeDate?: string | null;
  /** تاريخ التظلم الإداري */
  grievanceDate?: string | null;
  /** تاريخ إعلان حكم التحكيم */
  awardServiceDate?: string | null;
  /** تاريخ وقوع الجريمة */
  crimeDate?: string | null;
  /** تاريخ ظهور سبب الالتماس */
  reasonDate?: string | null;
  /** مسافة الانتقال بالكيلومتر */
  distanceKm?: number | null;
  /** موطن المحكوم عليه خارج مصر */
  domicileAbroad?: boolean | null;
}

export type FactField = keyof DeadlineFacts;

export interface MissingFact {
  field: FactField;
  label: string;
  why: string;
}

export type DeadlineStepKind = 'start' | 'rule' | 'arithmetic' | 'distance' | 'holiday' | 'warning';

export interface DeadlineStep {
  kind: DeadlineStepKind;
  text: string;
}

export interface DeadlineRule {
  id: string;
  name: string;
  branch: DeadlineBranch;
  citation: DeadlineCitation;
  status: DeadlineRuleStatus;
  /** Why the rule is not usable yet; shown to the lawyer verbatim */
  statusReason?: string;
  /** First day this version of the rule applies to a trigger event */
  effectiveFrom: string;
  /** Last day it applies; null means still in force */
  effectiveTo?: string | null;
  unit: 'days' | 'months' | 'years';
  /** Fixed amount, or an amount that depends on the party moving */
  amount: number | { party: number; public_prosecutor: number };
  start: 'judgment' | 'service' | 'notice' | 'award' | 'crime' | 'reason';
  /** Facts that must be known before the count can run */
  needs: Array<{ field: FactField; label: string; why: string }>;
  /** Returns a reason when the rule does not apply to these facts at all */
  appliesWhen?: (facts: DeadlineFacts) => string | null;
  /** Add the distance period of article 16 */
  addDistance?: boolean;
  /** How the last day moves off a weekend or an official holiday */
  holidayRule: 'article18' | 'practice' | 'none';
  /** What interrupts or suspends the period, shown with the result */
  interruption?: string;
}

export interface ComputedDeadline {
  status: 'computed';
  rule: DeadlineRule;
  /** YYYY-MM-DD */
  lastDay: string;
  /** Whole days from today to the last day; negative when it has passed */
  daysRemaining: number;
  steps: DeadlineStep[];
  /** True when a step warns that the lawyer must check something by hand */
  caution: boolean;
}

export interface MissingDeadline {
  status: 'missing';
  rule: DeadlineRule;
  missing: MissingFact[];
}

export interface InactiveDeadline {
  status: 'inactive';
  rule: DeadlineRule;
  reason: string;
}

export interface ParkedDeadline {
  status: 'parked';
  rule: DeadlineRule;
  reason: string;
}

export interface NotApplicableDeadline {
  status: 'not-applicable';
  rule: DeadlineRule;
  reason: string;
}

export type DeadlineOutcome =
  | ComputedDeadline
  | MissingDeadline
  | InactiveDeadline
  | ParkedDeadline
  | NotApplicableDeadline;
