/**
 * رسالة «سجل اترفض عند المكتب».
 *
 * المشكلتين اللي الرقم ده اتكتب عشانهم:
 *  1) نفس السبب كان بيتكرر جوه نفس الرسالة (سجلين بنفس السبب = الجملة مرتين).
 *  2) نفس الرفض كان بيرجع مع كل مزامنة، فالرسالة تفضل تطلع كل دورة.
 *
 * الحل: مفتاح لكل رفض (مجموعة + سجل + سبب) بيتسجّل لما الرسالة تتقال، ومفتاح
 * للعدّادات (فرع/مالية/وحدة) بعددها. اللي اتقال ما يتقالش تاني لحد ما المزامنة
 * تخلص من غير رفض — ساعتها بيتصفّر، فأي تغيير جديد يبان من أول مرة.
 */
export interface RejectReason {
  collection?: string;
  id?: string;
  reason?: string;
  error?: string;
}

export interface RejectNoticeInput {
  rejectedCount: number;
  droppedByScope: number;
  reasons: RejectReason[];
  refused?: { finance?: number; branch?: number; module?: number; managerOnly?: number };
  announced: Record<string, number>;
}

export interface RejectNoticeOutput {
  notice: string;
  next: Record<string, number>;
}

const refusalText = (code: string): string => {
  const map: Record<string, string> = {
    CLIENT_MANAGER_ONLY: 'بيانات الموكلين للمدير العام بس',
    CASE_CORE_OFFICE_ONLY: 'بيانات القضية الأساسية بتتعدل من المكتب',
    SESSION_OWNER_ONLY: 'تقدر تعدّل اللي أنت كتبته بس',
    DELETE_REQUIRES_MANAGER: 'الحذف للمدير العام بس',
    OFFICE_IS_MASTER: 'المكتب عدّل السجل ده، ونسخته هي المعتمدة',
  };
  return map[code] || code;
};

export const rejectReasonKey = (r: RejectReason): string =>
  `${String(r?.collection || '')}|${String(r?.id || '')}|${String(r?.reason || r?.error || '')}`;

export function buildRejectNotice(input: RejectNoticeInput): RejectNoticeOutput | null {
  const { rejectedCount, droppedByScope, reasons, refused = {}, announced } = input;
  if (rejectedCount <= 0 && droppedByScope <= 0) return null;

  const freshReasons = reasons.filter((r) => {
    const key = rejectReasonKey(r);
    return key !== '||' && !announced[key];
  });
  // نص واحد لكل سبب: التكرار جوه الرسالة كان بيخلي الجملة تطلع مرتين.
  const named = Array.from(new Set(
    freshReasons.map((r) => String(r?.reason || r?.error || '').trim()).filter(Boolean).map(refusalText)
  ))
    .slice(0, 3)
    .join(' — ');

  const scopeSig = `scope|${droppedByScope}|${Number(refused.finance || 0)}|${Number(refused.branch || 0)}|${Number(refused.module || 0)}|${Number(refused.managerOnly || 0)}`;
  const freshScope = !announced[scopeSig];

  const parts: string[] = [];
  if (freshReasons.length > 0) parts.push(`${freshReasons.length} سجل اترفض عند المكتب${named ? `: ${named}` : ''}`);
  if (freshScope && Number(refused.finance || 0) > 0) parts.push(`${refused.finance} حركة مالية مرفوضة — المالية مش مفتوحة لدورك`);
  if (freshScope && Number(refused.branch || 0) > 0) parts.push(`${refused.branch} سجل من فرع تاني مرفوض`);
  if (freshScope && Number(refused.module || 0) > 0) parts.push(`${refused.module} سجل في وحدة مش مفتوحة لدورك`);
  if (freshScope && Number(refused.managerOnly || 0) > 0) parts.push(`${refused.managerOnly} سجل للمدير فقط`);
  if (freshScope && droppedByScope > 0 && parts.length === 0) parts.push(`${droppedByScope} سجل اتجاهل عند المكتب`);

  const notice = parts.join('، ');
  if (!notice) return null;

  const next = { ...announced };
  for (const r of freshReasons) next[rejectReasonKey(r)] = Date.now();
  if (freshScope) next[scopeSig] = Date.now();
  const withRestore = freshReasons.length > 0
    ? `${notice} — الصف هيرجع لقيمة المكتب في المزامنة الجاية`
    : notice;
  return { notice: withRestore, next };
}
