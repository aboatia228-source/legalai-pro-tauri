/** مسودات «طلباتي»: حفظ محلي + سجل إصدارات.
 *
 * المرحلة الأولى: التخزين على الجهاز (نفس أسلوب الشاشات التانية اللي
 * بتقرا من الكاش المحلي)، والبيانات كلها من مكتبة الصيغ الحقيقية.
 * نموذج البيانات مطابق للمواصفة: id, title, category, status, body,
 * templateId, caseId, clientId, createdAt, updatedAt, createdBy, updatedBy.
 * سجل الإصدارات: كل حفظ بيضيف نسخة، والاسترجاع بيرجّع نسخة كنسخة جديدة
 * (مش بيمسح اللي بعدها) عشان ما يضيعش شغل.
 */

export type RequestStatus = 'draft' | 'review' | 'final';

export interface RequestVersion {
  at: string;
  by: string;
  body: string;
  values: Record<string, string>;
  title: string;
}

export interface RequestRecord {
  id: string;
  title: string;
  category: string;
  status: RequestStatus;
  /** المتن نصًّا — للبحث والطباعة. */
  body: string;
  /** المتن بتنسيقه زي ما اتكتب في محرر الطلبات (لو موجود). */
  bodyHtml?: string;
  /** مثبّت ★ فوق سجل «طلباتي». */
  pinned?: boolean;
  /** نص خانة الهامش زي ما اتحفظ وقت الكتابة. */
  margin?: string;
  /** المستخدم خبّى خانة الهامش (الصندوق ونصه) — الحالة بتتحفظ وتتطبع زي ما هي. */
  marginHidden?: boolean;
  templateId: string | null;
  caseId: string | null;
  clientId: string | null;
  values: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
  versions: RequestVersion[];
}

const KEY = 'legalai_my_requests_v1';

export const STATUS_LABELS: Record<RequestStatus, string> = {
  draft: 'مسودة',
  review: 'تحت المراجعة',
  final: 'نهائي',
};

function readRequestRows(): RequestRecord[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RequestRecord[]) : [];
  } catch {
    return [];
  }
}

/** بيرجّع false لو الكتابة فشلت (مساحة ممتلئة أو تخزين ممنوع) — عشان الشاشة
 *  تقول للمستخدم الحقيقة بدل ما تسيبه فاكر إن الحفظ تم. */
function writeRequestRows(rows: RequestRecord[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(rows));
    return true;
  } catch {
    return false;
  }
}

export class SaveFailedError extends Error {
  constructor() {
    super('تعذّر الحفظ على الجهاز');
    this.name = 'SaveFailedError';
  }
}

export function listRequests(): RequestRecord[] {
  return readRequestRows().sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}



export interface SaveInput {
  id?: string;
  title: string;
  category: string;
  body: string;
  bodyHtml?: string;
  margin?: string;
  marginHidden?: boolean;
  values: Record<string, string>;
  templateId: string | null;
  status: RequestStatus;
  user: string;
}

/** حفظ: بيضيف نسخة للسجل كل مرة، وبيعمل صف جديد لو مفيش id. */
export function saveRequest(input: SaveInput): RequestRecord {
  const now = new Date().toISOString();
  const rows = readRequestRows();
  const existing = input.id ? rows.find((r) => r.id === input.id) : undefined;
  if (existing) {
    existing.title = input.title;
    existing.category = input.category;
    existing.body = input.body;
    existing.bodyHtml = input.bodyHtml;
    existing.margin = input.margin;
    existing.marginHidden = input.marginHidden ?? false;
    existing.values = input.values;
    existing.status = input.status;
    existing.templateId = input.templateId;
    existing.updatedAt = now;
    existing.updatedBy = input.user;
    existing.versions = [
      ...(existing.versions ?? []),
      { at: now, by: input.user, body: input.body, values: input.values, title: input.title },
    ];
    if (!writeRequestRows(rows)) throw new SaveFailedError();
    return existing;
  }
  const record: RequestRecord = {
    id: `req-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    title: input.title,
    category: input.category,
    status: input.status,
    body: input.body,
    bodyHtml: input.bodyHtml,
    margin: input.margin,
    marginHidden: input.marginHidden ?? false,
    templateId: input.templateId,
    caseId: null,
    clientId: null,
    values: input.values,
    createdAt: now,
    updatedAt: now,
    createdBy: input.user,
    updatedBy: input.user,
    versions: [{ at: now, by: input.user, body: input.body, values: input.values, title: input.title }],
  };
  if (!writeRequestRows([...rows, record])) throw new SaveFailedError();
  return record;
}

export function deleteRequest(id: string) {
  writeRequestRows(readRequestRows().filter((r) => r.id !== id));
}

/** تثبيت/فك تثبيت ناتج في سجل «طلباتي» — المثبّت بيقعد فوق. */
export function setPinned(id: string, pinned: boolean): RequestRecord | null {
  const rows = readRequestRows();
  const row = rows.find((r) => r.id === id);
  if (!row) return null;
  row.pinned = pinned;
  if (!writeRequestRows(rows)) throw new SaveFailedError();
  return row;
}

/** ترتيب السجل: المثبّت الأول، وبعده الأحدث تعديلًا. */
export function sortForLog(rows: RequestRecord[]): RequestRecord[] {
  return [...rows].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return a.updatedAt < b.updatedAt ? 1 : -1;
  });
}

/** استرجاع نسخة: بتتحفظ كنسخة جديدة، فالسجل ما بيرجعش لورا ولا بيضيع. */
export function restoreVersion(id: string, at: string, user: string): RequestRecord | null {
  const rows = readRequestRows();
  const row = rows.find((r) => r.id === id);
  if (!row) return null;
  const version = (row.versions ?? []).find((v) => v.at === at);
  if (!version) return null;
  const now = new Date().toISOString();
  row.body = version.body;
  row.values = version.values;
  row.title = version.title;
  row.updatedAt = now;
  row.updatedBy = user;
  row.versions = [...(row.versions ?? []), { at: now, by: user, body: version.body, values: version.values, title: version.title }];
  if (!writeRequestRows(rows)) throw new SaveFailedError();
  return row;
}
