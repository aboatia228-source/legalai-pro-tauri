/**
 * Single role & permission module for LegalAI Pro.
 *
 * نسخة المكتب الرئيسي: كل الشاشات بتقرا صلاحياتها من هنا، والدور هو اللي
 * بيحدد اللي بيتشاف، مش نسخة تانية من الكود.
 * Every screen reads its permissions from here, and `firestore.rules` mirrors
 * this matrix so hiding a tab is never the only protection.
 */

export type UserRole = 'general_manager' | 'assistant_lawyer';

export const USER_ROLES: UserRole[] = ['general_manager', 'assistant_lawyer'];

/**
 * الأدوار الثلاثة كما حددها صاحب المكتب: المكتب، والرئيس، والمحامي.
 * المكتب والرئيس صلاحياتهم واحدة بالكامل — مفيش دور فوق التاني ولا واحد
 * بيلغي قرار التاني؛ الفرق هو مين الحساب، مش إيه اللي يقدر يعمله.
 */
export const ROLE_ORDER: UserRole[] = USER_ROLES;

export const OFFICE_AUTHORITY_LABEL = 'المكتب الرئيسي';

/**
 * المكتب والرئيس: نفس الصلاحيات بالكامل، ومفيش دور بيلغي قرار التاني.
 * الفرق إن المكتب هو جهاز المكتب الرئيسي، والرئيس حساب شخص.
 */
// قائمة سماح صريحة: أي دور جديد يظل محدودًا حتى يُعتمد صراحةً.
export const FULL_ACCESS_ROLES: UserRole[] = ['general_manager'];

export function isFullAccessRole(role: string | null | undefined): boolean {
  return (FULL_ACCESS_ROLES as string[]).includes(String(role || ''));
}

export const ROLE_LABELS: Record<UserRole, string> = {
  general_manager: 'الرئيس',
  assistant_lawyer: 'المحامي',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  general_manager: 'الرئيس: كل الأقسام وكل الفروع، وصلاحياته زي المكتب بالكامل.',
  assistant_lawyer: 'القضايا والجلسات والمستندات والملاحظات وماسح المستندات وتحليل القضايا ومراجعة القضايا والمصروفات الميدانية، مع الموسوعة والذكاء الصناعي والمتصفح الحكومي. بدون مالية وبدون حسابات موكلين.',
};

/** Every gated surface in the app. Keys match `TabId` so navigation can be filtered directly. */
export type ModuleKey =
  | 'dashboard'
  | 'clients'
  | 'calendar-sessions'
  | 'cases'
  | 'folder-tree'
  | 'finance'
  | 'field-expenses'
  | 'notes'
  | 'execution-notices'
  | 'borrowing'
  | 'ai-assistant'
  | 'gov-browser'
  | 'my-requests'
  | 'encyclopedia'
  | 'mesh-sync'
  | 'settings'
  | 'users-permissions'
  | 'users-sync'
  | 'backup'
  | 'case-document-scanner'
  | 'review-cases'
  | 'approvals';

export const ALL_MODULES: ModuleKey[] = [
  'dashboard',
  'clients',
  'calendar-sessions',
  'cases',
  'folder-tree',
  'finance',
  'field-expenses',
  'notes',
  'execution-notices',
  'borrowing',
  // قسم الذكاء القضائي بيتضاف من سطح الذكاء (مش موجود في حزمة الأندرويد).
  'gov-browser',
  'my-requests',
  'encyclopedia',
  'mesh-sync',
  'settings',
  'users-permissions',
  'users-sync',
  // النسخ الاحتياطي بيتضاف من سطح النسخ (مش موجود في حزمة الأندرويد).
  'case-document-scanner',
  'review-cases',
  'approvals',
];

/**
 * The agreed permission matrix: module -> roles allowed to see and use it.
 * A module missing a role is fully hidden for that role, and the matching
 * Firestore collection is closed to it in `firestore.rules`.
 */
import { JUDICIAL_AI_TAB_ID } from 'virtual:legalai-judicial-ai';
import { BACKUP_TAB_ID } from 'virtual:legalai-backup';

// Record<ModuleKey, …> مش ممكن هنا: قسم الذكاء القضائي بيتضاف وقت البناء على
// الكمبيوتر بس، وفي حزمة الأندرويد المفتاح مش موجود خالص.
export const PERMISSION_MATRIX = {
  dashboard: ['general_manager', 'assistant_lawyer'],
  clients: ['general_manager', 'assistant_lawyer'],
  'calendar-sessions': ['general_manager', 'assistant_lawyer'],
  cases: ['general_manager', 'assistant_lawyer'],
  // شجرة الملفات: عرض اللي على القرص وتقارير الترحيل والانحراف — أداة عمل
  // على القضايا زي الماسح، فبتفتح لنفس الأدوار.
  'folder-tree': ['general_manager', 'assistant_lawyer'],
  notes: ['general_manager', 'assistant_lawyer'],
  // المصروفات الميدانية: المحامي المساعد زي ما كان، وكمان المدير العام ومدير
  // الفرع — لأنهم بيسجلوا مصروفاتهم الميدانية من الكمبيوتر زي ما كانوا بيعملوا
  // في النسخة القديمة. ده ما بيفتحش مالية المكتب للمساعد: مالية المكتب لسه
  // مقفولة عليه نهائياً (finance)، وكل واحد بيشوف مصروفاته هو.
  'field-expenses': ['assistant_lawyer', 'general_manager'],
  // الأتعاب والدخل وحسابات الموكلين: المدير العام ومدير الفرع. المحامي المساعد
  // ما يوصلش لحسابات المكتب خالص — ولا حتى لو المكتب فتحله صلاحية المالية.
  // اللي ليه عنده: المصروفات الميدانية بس.
  finance: ['general_manager'],
  'execution-notices': ['general_manager', 'assistant_lawyer'],
  borrowing: ['general_manager', 'assistant_lawyer'],
  ...(JUDICIAL_AI_TAB_ID ? { [JUDICIAL_AI_TAB_ID]: ['general_manager', 'assistant_lawyer'] as UserRole[] } : {}),
  'gov-browser': ['general_manager', 'assistant_lawyer'],
  // «طلباتي»: مدير عام ومحامي مساعد والمكتب. مدير الفرع ممنوع (مفيش branch scope).
  'my-requests': ['general_manager', 'assistant_lawyer'],
  encyclopedia: ['general_manager', 'assistant_lawyer'],
  // الشاشة تظهر للجميع، لكن عمليات الإدارة داخلها للمدير العام فقط:
  // مدير الفرع يربط أجهزة فرعه، والمساعد يشوف الحالة ويختبر الاتصال.
  'mesh-sync': ['general_manager'],
  // قائمة الاعتماد: قرار المكتب في خلاف بين الأجهزة. مدير الفرع طرف في
  // الخلاف اللي بيتحسم، مش القاضي فيه — فمش بتتفتح له ولا للمحامي المساعد.
  'approvals': ['general_manager'],
  settings: ['general_manager', 'assistant_lawyer'],
  'users-permissions': ['general_manager'],
  // «المستخدمون والمزامنة»: عنصر واحد بشاشتين. تبويب المستخدمين جواه لسه
  // للمدير العام فقط، وتبويب المزامنة للجميع زي ما كان.
  'users-sync': ['general_manager'],
  // النسخ الاحتياطي: زي الإعدادات، متاح لكل من يستخدم البرنامج — وبيتضاف من
  // سطح النسخ وقت البناء، فمفتاحه مش موجود خالص في حزمة الأندرويد.
  ...(BACKUP_TAB_ID ? { [BACKUP_TAB_ID]: ['general_manager'] as UserRole[] } : {}),
  // أدوات عمل على القضايا: متاحة للمحامي المساعد أيضاً
  'case-document-scanner': ['general_manager', 'assistant_lawyer'],
  'review-cases': ['general_manager', 'assistant_lawyer'],
} as Record<ModuleKey, UserRole[]>;

/** Modules that expose money or client financial accounts. */
export const FINANCE_MODULES: ModuleKey[] = ['finance'];

/**
 * حسابات المكتب المالية مقفولة نهائياً على المحامي المساعد — مش افتراضي بس.
 * لو المكتب فتح صلاحية المالية على حسابه، الفتح بيسري على كل حاجة إلا دي.
 * اللي ليه عنده: المصروفات الميدانية (field-expenses) وبس.
 */
export const FINANCE_HARD_CLOSED_ROLES: UserRole[] = ['assistant_lawyer'];

/** المالية مفتوحة للدور ده ولا لأ — بغض النظر عن أي صلاحية مفتوحة للحساب. */
export function isFinanceOpenToRole(role: UserRole | null | undefined): boolean {
  const known = normalizeRole(role);
  if (!known) return false;
  if (FINANCE_HARD_CLOSED_ROLES.includes(known)) return false;
  return (PERMISSION_MATRIX.finance || []).includes(known);
}

/** Branch used for records created before branches existed, and for the first office. */
export const DEFAULT_BRANCH_ID = 'main';

export const DEFAULT_BRANCH_NAME = 'الفرع الرئيسي';

export interface RoleProfile {
  uid: string;
  email: string;
  displayName?: string;
  role: UserRole;
  branchId: string;
  disabled?: boolean;
  /**
   * Effective modules for this account, as the office hub computed them (role
   * defaults plus the manager's per-account overrides). Absent means "use the
   * role matrix", which is what older cached profiles carry.
   */
  modules?: ModuleKey[];
}

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as string[]).includes(value);
}

/** Accepts only a known role, so a corrupted or hand-edited document cannot grant access. */
export function normalizeRole(value: unknown): UserRole | null {
  return isUserRole(value) ? value : null;
}

/**
 * معرّف هوية جهاز المكتب، بيتغذّى من سجل `officeDevice` في المخزن وقت الإقلاع.
 * الحساب اللي معرّفه = المعرّف ده هو جهاز المكتب: نشط، وصلاحياته كاملة، مش
 * لأنه ليه دور — لأن هويته موثقة في السجل.
 */
let officeIdentityUid = '';
export function setOfficeIdentityUid(uid: string): void {
  officeIdentityUid = String(uid || '').trim();
}
export const officeIdentityUidOf = (): string => officeIdentityUid;
export function isOfficeIdentityProfile(profile: RoleProfile | null | undefined): boolean {
  return Boolean(profile && officeIdentityUid && String(profile.uid || '') === officeIdentityUid);
}

export function isActiveProfile(profile: RoleProfile | null | undefined): profile is RoleProfile {
  if (!profile || profile.disabled) return false;
  // جهاز المكتب نشط بهويته، مش بدور.
  if (isOfficeIdentityProfile(profile)) return true;
  return Boolean(normalizeRole(profile.role));
}

/** General manager or branch manager: the roles that see money and client accounts. */
export function isManager(profile: RoleProfile | null | undefined): boolean {
  return isActiveProfile(profile) && (profile.role === 'general_manager' || isOfficeIdentityProfile(profile));
}

export function canAccessModule(
  profile: RoleProfile | null | undefined,
  module: ModuleKey | string
): boolean {
  if (!isActiveProfile(profile)) return false;
  // حسابات المكتب المالية: مقفولة على المحامي المساعد قفلة نهائية. فتح المكتب
  // لأي صلاحية على حسابه بيسري على كل حاجة إلا المالية — مش استثناء بيتفادى.
  if (FINANCE_MODULES.includes(module as ModuleKey) && FINANCE_HARD_CLOSED_ROLES.includes(profile.role)) {
    return false;
  }
  // The general manager's own account is never restricted by an override.
  if (profile.role === 'general_manager' || isOfficeIdentityProfile(profile)) return Boolean(PERMISSION_MATRIX[module as ModuleKey]);
  // Per-account override from the hub wins over the role defaults.
  if (Array.isArray(profile.modules)) {
    return profile.modules.includes(module as ModuleKey);
  }
  const allowed = PERMISSION_MATRIX[module as ModuleKey];
  if (!allowed) return false;
  return allowed.includes(profile.role);
}

export function allowedModules(profile: RoleProfile | null | undefined): ModuleKey[] {
  return ALL_MODULES.filter((module) => canAccessModule(profile, module));
}

/** The role's default modules, ignoring any per-account override. */
export function roleDefaultModules(role: UserRole): ModuleKey[] {
  return ALL_MODULES.filter((module) => (PERMISSION_MATRIX[module] || []).includes(role));
}

/** Client financial accounts (statements, agreed fees, settlements) are manager-only. */
export function canViewClientAccounts(profile: RoleProfile | null | undefined): boolean {
  return isManager(profile);
}

/** الحذف للمدير العام فقط (أو للمكتب الرئيسي نفسه). مفيش حذف من أي دور تاني. */
export function canDeleteRecords(profile: RoleProfile | null | undefined): boolean {
  return isFullAccessRole(profile?.role);
}

/** نفس القاعدة لما يكون معانا الدور بس (مش الحساب كامل). */
export function canRoleDelete(role: UserRole | null | undefined): boolean {
  return role === 'general_manager';
}

/** رسالة الرفض الموحّدة لأي محاولة حذف من غير صلاحية. */
export const DELETE_REFUSED_MESSAGE = 'الحذف للمدير العام أو المكتب الرئيسي فقط. العملية ما اتعملتش.';

export function canManageUsers(profile: RoleProfile | null | undefined): boolean {
  return isFullAccessRole(profile?.role);
}

/**
 * The bulk `office_workspaces/{id}` document holds every branch in one payload,
 * so Firestore cannot scope it per branch. Only the general manager may read or
 * write it until the sync is split per collection / per branch.
 */
export function canSyncOfficeWorkspace(profile: RoleProfile | null | undefined): boolean {
  return isFullAccessRole(profile?.role);
}

/** Only the general manager sees every branch; everyone else is pinned to their own. */
export function canSeeAllBranches(profile: RoleProfile | null | undefined): boolean {
  return isFullAccessRole(profile?.role);
}

/**
 * Branch scoping for any record that carries `branchId`.
 * Records with no branch are legacy records: visible to the general manager only.
 */
export function scopeToBranch<T extends { branchId?: string | null }>(
  rows: T[],
  profile: RoleProfile | null | undefined
): T[] {
  if (!isActiveProfile(profile)) return [];
  if (canSeeAllBranches(profile)) return rows;
  // Strict per branch, with one exception: a record with no branch field at all
  // belongs to the default branch (that is what branchStamp writes for new rows).
  // Before this, every older untagged case/session was invisible to a branch
  // manager or an assistant, which looked like "the assistant has no cases".
  return rows.filter((row) => (row.branchId || DEFAULT_BRANCH_ID) === profile.branchId);
}

/** Stamp the actor's branch on a record being created. */
export function branchStamp(profile: RoleProfile | null | undefined): { branchId: string } {
  return { branchId: profile?.branchId || DEFAULT_BRANCH_ID };
}

/** Whether the actor may act on this record at all (read or write). */
export function canReachBranch(
  profile: RoleProfile | null | undefined,
  branchId: string | null | undefined
): boolean {
  if (!isActiveProfile(profile)) return false;
  if (canSeeAllBranches(profile)) return true;
  return Boolean(branchId) && branchId === profile.branchId;
}

/** First module a role is allowed to land on. */
export function resolveHomeModule(profile: RoleProfile | null | undefined): ModuleKey {
  const modules = allowedModules(profile);
  return modules.includes('dashboard') ? 'dashboard' : modules[0] || 'dashboard';
}

/** Human readable summary of one role, used by the users screen. */
export function describeRole(role: UserRole): string {
  return `${ROLE_LABELS[role]} — ${ROLE_DESCRIPTIONS[role]}`;
}

/** Matrix rows as a table for the in-app explanation and the docs. */
export function permissionMatrixRows(): { module: ModuleKey; roles: UserRole[] }[] {
  return ALL_MODULES.map((module) => ({ module, roles: PERMISSION_MATRIX[module] }));
}
