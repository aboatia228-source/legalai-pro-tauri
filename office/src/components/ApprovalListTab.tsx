import React from 'react';
import { X, Check, RefreshCw, ClipboardCheck, WifiOff, ShieldAlert, Link2Off, Inbox } from 'lucide-react';
import { SwipeToConfirm } from './ui/SwipeToConfirm';
import { isDemoMode } from '../demo/demoMode';
import { formatDateTime } from '../lib/format';
import { syncChannelLabel } from '../config/syncChannels';
import { canAccessModule, type RoleProfile } from '../auth/roles';
import { deviceChannelHeaders, hubHeaders, readHubIdentity } from '../auth/hubClient';
import { fetchWithDeadline } from '../lib/hubEndpoint';
import { notifyApprovalsChanged } from '../lib/approvalInbox';

/** وضع العرض وقت البناء: بيتحوّل false في نسخة الإنتاج، فالفرع كله بيتشال. */
const DEMO_BUILD = String((import.meta as any).env?.VITE_DEMO_MODE || '') === '1';

/**
 * قائمة الاعتماد: كل تعديل جاي من جهاز بيتعرض هنا بقيمته المكتبية الحالية
 * جنب كل نسخة مستنية، حقل بحقل ومعاه اسم صاحب التعديل. المكتب بيقارن
 * ويختار الأنسب — القيمة المكتبية مش محمية من الاستبدال، هي محمية بس من
 * إنها تتغير في السكوت. الاعتماد بيرجّع نسخة الجهاز، والرفض بيسيب المكتب زي ما هو.
 */
type Candidate = {
  deviceId: string;
  deviceName?: string;
  authorName?: string;
  authorUid?: string;
  channel?: string;
  submittedAt?: string;
  row?: Record<string, any>;
  fields?: Array<{ field: string; oldValue: unknown; newValue: unknown }>;
};
type ReviewItem = {
  collection: string;
  id: string;
  status: string;
  openedAt?: string;
  baseRow?: Record<string, any> | null;
  candidates?: Candidate[];
};

const COLLECTION_LABEL: Record<string, string> = {
  clients: 'الموكلون',
  cases: 'القضايا',
  sessions: 'الجلسات',
  financeTransactions: 'المالية',
  notes: 'الملاحظات',
  documents: 'المستندات',
  executions: 'الإعلانات والتنفيذ',
  borrowings: 'الإعارة والتوكيلات',
  archive: 'الأرشيف',
  audio_notes: 'الملاحظات الصوتية',
  reviewCases: 'قضايا قيد الاطلاع',
  hearings: 'الجلسات',
};

const FIELD_LABEL: Record<string, string> = {
  caseType: 'نوع القضية',
  caseNo: 'رقم الدعوى',
  no: 'رقم الدعوى',
  client: 'الموكل',
  clientName: 'اسم الموكل',
  court: 'المحكمة',
  status: 'الحالة',
  decision: 'القرار',
  requiredAction: 'المطلوب',
  date: 'التاريخ',
  amount: 'المبلغ',
  description: 'الوصف',
  title: 'العنوان',
  name: 'الاسم',
  phone: 'التليفون',
  notes: 'ملاحظات',
  subject: 'الموضوع',
  opponent: 'الخصم',
  opponentName: 'اسم الخصم',
  assigned_to: 'المسؤول',
  sessionDate: 'تاريخ الجلسة',
  totalAmount: 'إجمالي المبلغ',
  paidAmount: 'المدفوع',
  category: 'التصنيف',
  type: 'النوع',
  branchId: 'الفرع',
};

const fieldLabel = (key: string) => FIELD_LABEL[key] || key;

/**
 * القيمة كما يشوفها المدير العام: كلام عربي، مش JSON.
 * سجل التعديلات وباقي الكوائن الداخلية عمرها ما تتطبع خام في كارت اعتماد.
 */
const describeValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'أيوه' : 'لأ';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    const simple = value.every((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item));
    if (simple && value.length <= 4) return value.map(describeValue).join('، ');
    return `${value.length} عنصر`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item === null || ['string', 'number', 'boolean'].includes(typeof item));
    if (entries.length === 0) return 'بيانات محفوظة';
    return entries.slice(0, 3).map(([key, item]) => `${fieldLabel(key)}: ${describeValue(item)}`).join(' — ');
  }
  const text = String(value);
  return text.length > 140 ? `${text.slice(0, 137)}…` : text;
};

/** اسم الجهاز كما يعرفه المكتب — معرّف فنيش ما يتعرضش لوحده. */
const DEVICE_LABEL: Record<string, string> = {
  office_main: 'جهاز المكتب',
  office_v2: 'جهاز المكتب (النسخة التانية)',
  pc_local: 'كمبيوتر المكتب',
};
const deviceLabel = (deviceId?: string, nameOrChannel?: string) => {
  const id = String(deviceId || '');
  const raw = String(nameOrChannel || '');
  const known = DEVICE_LABEL[id];
  if (known) return known;
  // القناة بتتخزن مفتاح ('assistant')، والجهاز بيتخزن باسمه ('موبايل حسام').
  const mapped = syncChannelLabel(raw);
  if (mapped) return mapped;
  if (raw) return raw;
  return id ? `جهاز ${id}` : 'جهاز غير معروف';
};


/** سبب تعذّر قراءة القائمة كما يشوفه المستخدم: عنوان + شرح + سطر تفاصيل للدعم. */
type LoadFailure = {
  kind: 'unreachable' | 'not-paired' | 'not-manager' | 'old-office' | 'unknown';
  title: string;
  body: string;
  detail: string;
};

const FAILURE_TEXT: Record<LoadFailure['kind'], { title: string; body: string }> = {
  unreachable: {
    title: 'المكتب مش واصل من الجهاز ده',
    body: 'القائمة بتتقرأ من المكتب مباشرةً، فمحتاجة الاتصال شغال. جرّب تاني لما الاتصال يرجع.',
  },
  'not-paired': {
    title: 'الجهاز مش مربوط بالمكتب',
    body: 'امسح QR جديد من شاشة الربط على جهاز المكتب، وبعدها القائمة هتفتح.',
  },
  'not-manager': {
    title: 'الحساب اللي على الجهاز ده مش من حقه يفتح القائمة',
    body: 'قائمة الاعتماد للمدير العام بس، والدور بيتحدد من المكتب مش من الجهاز. لو المفروض إنك مدير عام، راجع حسابك من شاشة المستخدمين على المكتب.',
  },
  'old-office': {
    title: 'نسخة المكتب على الكمبيوتر أقدم من التطبيق',
    body: 'المكتب مش عارف يفتح القائمة للنسخة دي. حدّث نسخة المكتب ثم جرّب تاني.',
  },
  unknown: {
    title: 'المكتب رد برد غير متوقع',
    body: 'جرّب تاني. لو المشكلة فضلت، ابعت سطر التفاصيل اللي تحت للمكتب.',
  },
};

/** كود الرد ← سبب مفهوم. من غير الخريطة دي الشاشة كانت بتقول «المكتب رد 403» وخلاص. */
function explainFailure(status: number, code: string, message: string): LoadFailure {
  const detail = [status ? String(status) : '', code || message].filter(Boolean).join(' · ');
  if (!status) return { kind: 'unreachable', ...FAILURE_TEXT.unreachable, detail };
  if (status === 401) return { kind: 'not-paired', ...FAILURE_TEXT['not-paired'], detail };
  if (status === 403) return { kind: 'not-manager', ...FAILURE_TEXT['not-manager'], detail };
  if (status === 404) return { kind: 'old-office', ...FAILURE_TEXT['old-office'], detail };
  return { kind: 'unknown', ...FAILURE_TEXT.unknown, detail };
}

const FAILURE_ICON: Record<LoadFailure['kind'], typeof WifiOff> = {
  unreachable: WifiOff,
  'not-paired': Link2Off,
  'not-manager': ShieldAlert,
  'old-office': ShieldAlert,
  unknown: ShieldAlert,
};

/** هوية الجهاز على كل نداء: المكتب بيقرر من التوكن، مش من الشاشة. */
function approvalHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { ...hubHeaders(readHubIdentity()), ...deviceChannelHeaders(), ...extra };
}

export const ApprovalListTab: React.FC<{ onNotify?: (message: string) => void; profile?: RoleProfile | null }> = ({ onNotify, profile = null }) => {
  // الشاشة للمدير العام وللمكتب بس. الدور اللي مش من حقه مايشوفش الشاشة أصلًا
  // ومايبعتش طلب يترفض: القاعدة المتفق عليها إن الصلاحية المقفولة = الشاشة مش
  // موجودة، مش رسالة خطأ. (المحامي المساعد مش طرف في الخلاف اللي بيتحسم.)
  const maySee = canAccessModule(profile, 'approvals');
  const [items, setItems] = React.useState<ReviewItem[]>([]);
  const [decided, setDecided] = React.useState<ReviewItem[]>([]);
  const [status, setStatus] = React.useState<'reading' | 'ok' | 'failed'>('reading');
  const [failure, setFailure] = React.useState<LoadFailure | null>(null);
  const [busy, setBusy] = React.useState('');

  const load = React.useCallback(() => {
    if (!maySee) {
      setItems([]);
      setDecided([]);
      setStatus('ok');
      setFailure(null);
      return;
    }
    // وضع العرض: قائمة محلية جاهزة بدل النداء على المكتب.
    // الملف بيتحمّل ديناميكيًا ووقت البناء بس لما VITE_DEMO_MODE=1،
    // فنسخة الإنتاج مابتشيلش أي بيانات عرض.
    if (DEMO_BUILD && isDemoMode()) {
      setStatus('reading');
      void import('../demo/approvalFixture')
        .then((mod) => {
          setItems(mod.DEMO_REVIEWS as unknown as ReviewItem[]);
          setDecided(mod.DEMO_DECIDED as unknown as ReviewItem[]);
          setStatus('ok');
          setFailure(null);
        })
        .catch(() => setStatus('ok'));
      return;
    }
    setStatus('reading');
    setFailure(null);
    // الهوية مع الطلب: من غيرها المكتب بيرد 403 لأي جهاز مش واجهة المكتب —
    // وده اللي كان بيخلّي تليفون المدير العام يقول «مش قادر أقرأ القائمة».
    fetchWithDeadline('/api/sync/reviews', {
      headers: approvalHeaders({ 'Cache-Control': 'no-store' }),
    })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) {
          const err: any = new Error(String(body?.message || body?.error || `HTTP ${r.status}`));
          err.status = r.status;
          err.body = body;
          throw err;
        }
        return body;
      })
      .then((body) => {
        setItems(Array.isArray(body?.reviews) ? body.reviews : []);
        setDecided(Array.isArray(body?.decided) ? body.decided : []);
        setStatus('ok');
      })
      .catch((err) => {
        setItems([]);
        setDecided([]);
        setStatus('failed');
        setFailure(
          explainFailure(
            Number((err as any)?.status || 0),
            String((err as any)?.body?.error || ''),
            String((err as any)?.message || err)
          )
        );
      });
  }, [maySee]);
  React.useEffect(load, [load]);

  // اعتماد الكل: بيعتمد كل بند له مرشّح واحد بس — البند اللي فيه أكتر من جهاز
  // محتاج اختيار المدير، فما بيتعمدش بالجملة عشان ما نختارش عنه.
  const [confirmAll, setConfirmAll] = React.useState(false);
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const bulkApprovable = items.filter((item) => (Array.isArray(item.candidates) ? item.candidates : []).length === 1);
  const approveAll = async () => {
    setBulkBusy(true);
    let ok = 0;
    let failed = 0;
    try {
      for (const item of bulkApprovable) {
        const deviceId = (Array.isArray(item.candidates) ? item.candidates : [])[0]?.deviceId;
        try {
          const res = await fetch('/api/sync/reviews/decide', {
            method: 'POST',
            headers: approvalHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ collection: item.collection, id: item.id, approveDeviceId: deviceId }),
          });
          const json = await res.json().catch(() => null);
          if (res.ok && json?.success === true) ok += 1;
          else failed += 1;
        } catch {
          failed += 1;
        }
      }
      notifyApprovalsChanged();
      onNotify?.(
        failed
          ? `اتعمد ${ok} تعديل، و${failed} مااتعمدوش — جرّب تاني`
          : `اتعمد ${ok} تعديل وبقوا هم المعتمدين`
      );
      await load();
    } finally {
      setBulkBusy(false);
      setConfirmAll(false);
    }
  };

  const decide = async (item: ReviewItem, body: Record<string, unknown>) => {
    if (DEMO_BUILD && isDemoMode()) {
      // وضع العرض: القرار بيتطبق على القائمة المحلية عشان الشاشة تتصرّف زي الحقيقية.
      setBusy(`${item.collection}:${item.id}`);
      setItems((rows) => rows.filter((row) => !(row.collection === item.collection && row.id === item.id)));
      setBusy('');
      onNotify?.(body.rejectBoth ? 'اترفض التعديل، والمكتب فضل بنسخته' : 'اتعتمد التعديل وبقى هو المعتمد');
      return;
    }
    setBusy(`${item.collection}:${item.id}`);
    try {
      const res = await fetch('/api/sync/reviews/decide', {
        method: 'POST',
        headers: approvalHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ collection: item.collection, id: item.id, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.success !== true) {
        onNotify?.(String(json?.message || json?.error || 'القرار ما اتسجلش'));
        return;
      }
      onNotify?.(body.rejectBoth ? 'اترفض التعديل، والمكتب فضل بنسخته' : 'اتعتمد التعديل وبقى هو المعتمد');
      // النقطة في الشريط العلوي بتقرا رقم المكتب: بعد القرار بنقولها تتحدّث فورًا.
      notifyApprovalsChanged();
      load();
    } finally {
      setBusy('');
    }
  };

  // دور مالوش صلاحية الاعتماد: مفيش شاشة ومفيش نداء. التطبيق نفسه بيحوّل
  // التبويب للرئيسية، والسطر ده بيمنع أي وميض أو طلب قبل التحويل.
  if (!maySee) return null;

  return (
    <div className="space-y-3 p-1 mx-auto w-full max-w-5xl">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-200 flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-amber-400" />
          قائمة الاعتماد
          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/40">
            {items.length}
          </span>
        </h2>
        {bulkApprovable.length > 1 && (
          <button
            type="button"
            data-approval-approve-all="1"
            disabled={bulkBusy || status !== 'ok'}
            onClick={() => (confirmAll ? void approveAll() : setConfirmAll(true))}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 disabled:opacity-60 ${
              confirmAll
                ? 'bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-100'
                : 'bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200'
            }`}
            title={confirmAll ? 'اضغط تاني للتأكيد' : `يعتمد ${bulkApprovable.length} بند لهم مرشّح واحد`}
          >
            <Check className="w-3.5 h-3.5" />
            {bulkBusy
              ? 'بيعتمد…'
              : confirmAll
                ? `تأكيد اعتماد ${bulkApprovable.length} تعديل`
                : `اعتماد الكل (${bulkApprovable.length})`}
          </button>
        )}
        <button
          type="button"
          onClick={load}
          className="px-2 py-1 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-400 text-[11px] flex items-center gap-1"
          title="اقرأ القائمة من المكتب من جديد"
        >
          <RefreshCw className="w-3.5 h-3.5" /> تحديث
        </button>
      </div>

      {/* إيه القائمة دي: كانت بتفتح على خلفية فاضية وسطر واحد، فالمستخدم
          ماكانش عارف هي بتعمل إيه ولا ليه فاضية. */}
      <p data-approval-purpose="1" className="text-[11px] leading-5 text-slate-400">
        أي تعديل جاي من جهاز وبيتعارض مع القيمة اللي عند المكتب في نفس الحقل بيوقف هنا لحد ما
        تعتمده أو ترفضه. باقي الحقول بتوصل المكتب فورًا، والبند بيخص الحقل اللي اختلف بس.
      </p>

      {status === 'reading' && (
        <p data-approval-reading="1" className="text-xs text-slate-400">
          بقرأ تعديلات الأجهزة المستنية من المكتب…
        </p>
      )}

      {status === 'failed' && failure && (() => {
        const Icon = FAILURE_ICON[failure.kind] || ShieldAlert;
        return (
          <div
            data-approval-error={failure.kind}
            role="alert"
            className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-3 space-y-2"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-rose-200">
              <Icon className="w-4 h-4 shrink-0" />
              <span>{failure.title}</span>
            </div>
            <p className="text-[11px] leading-5 text-slate-300">{failure.body}</p>
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={load}
                className="px-2.5 py-1 rounded-lg border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 text-[11px] font-bold flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> جرّب تاني
              </button>
            </div>
            {failure.detail && (
              <p data-approval-error-detail="1" dir="ltr" className="text-[10px] text-slate-500 break-words">
                {failure.detail}
              </p>
            )}
          </div>
        );
      })()}

      {status === 'ok' && items.length === 0 && (
        <div
          data-approval-empty="1"
          className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-3 flex items-start gap-2"
        >
          <Inbox className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
          <div className="space-y-1">
            <p className="text-xs font-bold text-slate-200">مفيش تعديلات مستنية الاعتماد</p>
            <p className="text-[11px] leading-5 text-slate-400">
              كل الأجهزة متطابقة مع المكتب دلوقتي. أول ما جهازين يعدّلوا نفس الحقل بقيمتين مختلفتين،
              البند هيظهر هنا لوحده.
            </p>
          </div>
        </div>
      )}

      {items.map((item) => {
        const candidates = Array.isArray(item.candidates) ? item.candidates : [];
        const officeRow = item.baseRow || {};
        const title = describeValue(officeRow.caseNo || officeRow.no || officeRow.name || officeRow.clientName || officeRow.title || item.id);
        // الخلاصة بكلام عربي: مين عدّل، إيه الحقل، القيمة على الجانبين،
        // امتى، ومن أنهي جهاز — بدل ما المدير يقرا كود أو معرّفات.
        const sentences = candidates.map((candidate) => {
          const who = candidate.authorName || candidate.authorUid || 'مستخدم';
          const when = candidate.submittedAt ? ` يوم ${formatDateTime(candidate.submittedAt)}` : '';
          const device = deviceLabel(candidate.deviceId, candidate.deviceName || candidate.channel);
          // اسم الجهاز بيتكرر مع اسم صاحب التعديل كتير (موبايل حسام / حسام):
          // بنقوله مرة واحدة بدل «حسام ... من موبايل حسام» مرتين.
          const where = device && device !== who ? ` من ${device}` : '';
          const fields = (candidate.fields || []).filter((f) => f && f.field);
          if (fields.length === 0) return `${who} عدّل السجل${when}${where}.`;
          const parts = fields.slice(0, 3).map((f) =>
            `«${fieldLabel(f.field)}» من «${describeValue((officeRow as any)[f.field])}» لـ«${describeValue(f.newValue)}»`
          );
          return `${who} عدّل ${parts.join('، و')}${when}${where}.`;
        });
        return (
          <div
            key={`${item.collection}:${item.id}`}
            data-approval-item={`${item.collection}:${item.id}`}
            className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/60 backdrop-blur-md p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/30 font-bold">
                {COLLECTION_LABEL[item.collection] || item.collection}
              </span>
              <span className="font-bold text-slate-100">
                {title}
              </span>
              {officeRow.clientName && officeRow.clientName !== officeRow.name && (
                <span className="text-slate-400">— {officeRow.clientName}</span>
              )}
            </div>

            {sentences.length > 0 && (
              <div data-approval-summary="1" className="space-y-0.5">
                {sentences.map((line, index) => (
                  <p key={`sum-${index}`} className="text-[11px] leading-5 text-slate-300">{line}</p>
                ))}
              </div>
            )}

            {/* الحقل المتعارض: قيمتين جنب بعض — مش سجلين كاملين */}
            {Array.isArray((item as any).conflictFields) && (item as any).conflictFields.length > 0 && (
              <div data-conflict-fields="1" className="rounded-lg border border-amber-400/40 bg-amber-400/5 p-2">
                <div className="text-[11px] font-bold text-amber-200 mb-1">الحقل اللي اختلف عليه:</div>
                <table className="w-full text-[11px] text-slate-200">
                  <thead>
                    <tr className="text-slate-400">
                      <th className="text-right font-normal py-0.5">الحقل</th>
                      <th className="text-right font-normal py-0.5">قيمة المكتب</th>
                      {candidates.map((candidate) => (
                        <th key={`h-${candidate.deviceId}`} className="text-right font-normal py-0.5">
                          {candidate.authorName || deviceLabel(candidate.deviceId, candidate.deviceName || candidate.channel)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {((item as any).conflictFields as string[]).map((field) => (
                      <tr key={`cf-${field}`} className="border-t border-white/10">
                        <td className="py-1 font-bold">{fieldLabel(field)}</td>
                        <td className="py-1 text-slate-300">{describeValue((officeRow as any)[field])}</td>
                        {candidates.map((candidate) => {
                          const found = (candidate.fields || []).find((f) => f.field === field);
                          return (
                            <td key={`cf-${field}-${candidate.deviceId}`} className="py-1 font-bold text-emerald-300">
                              {describeValue(found ? found.newValue : (candidate.row as any)?.[field])}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className={`grid gap-2 ${candidates.length > 1 ? 'sm:grid-cols-2' : ''}`}>
              {candidates.map((candidate) => (
                <div
                  key={candidate.deviceId}
                  className="rounded-lg border border-slate-200/60 dark:border-white/10 bg-slate-950/40 p-2 space-y-1"
                >
                  <div className="text-[11px] font-bold text-amber-300">
                    {candidate.authorName || candidate.authorUid || 'مستخدم غير معروف'}
                  </div>
                  {/* مين عدّل، وامتى، ومن أنهي جهاز — بكلام عربي بدل معرّفات فنية */}
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    {[
                      candidate.submittedAt ? formatDateTime(candidate.submittedAt) : '',
                      deviceLabel(candidate.deviceId, candidate.deviceName || candidate.channel),
                    ].filter(Boolean).join(' — ')}
                  </div>
                  <ul className="space-y-1">
                    {(candidate.fields && candidate.fields.length ? candidate.fields : []).map((f) => (
                      <li key={f.field} className="text-[11px] leading-5 text-slate-300">
                        <span className="text-slate-400">{fieldLabel(f.field)}: </span>
                        <span className="text-slate-500">المكتب عنده </span>
                        <span className="text-slate-500 line-through">{describeValue(officeRow[f.field])}</span>
                        <span className="mx-1 text-slate-500">←</span>
                        <span className="text-slate-500">الجهاز بعت </span>
                        <span className="font-bold text-emerald-300">{describeValue(f.newValue)}</span>
                      </li>
                    ))}
                    {(!candidate.fields || candidate.fields.length === 0) && (
                      <li className="text-[11px] text-slate-400">مفيش فرق في الحقول (تعديل إداري بس).</li>
                    )}
                  </ul>
                  <div className="flex items-center gap-2 pt-1">
                    {/* اعتماد تعديل جهاز: سحب للتأكيد — القرار ده مينفعش يتغلط فيه */}
                    <SwipeToConfirm
                      label="اعتمد نسخة الجهاز ده"
                      doneLabel="اتعتمد"
                      ariaLabel={`اسحب لاعتماد تعديل ${candidate.authorName || candidate.deviceId}`}
                      disabled={busy === `${item.collection}:${item.id}`}
                      onConfirm={() => void decide(item, { approveDeviceId: candidate.deviceId })}
                      className="flex-1"
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={busy === `${item.collection}:${item.id}`}
              onClick={() => void decide(item, { rejectBoth: true })}
              className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-[11px] font-bold disabled:opacity-60 flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> ارفض التعديلات والمكتب يفضل زي ما هو
            </button>
          </div>
        );
      })}

      {/* المكتب عدّل بنفسه: بيتطبق فورًا وبيظهر هنا كبند معتمد باسم صاحبه ووقته،
          عشان سجل القرارات يبقى كامل حتى في التعديلات اللي محتاجتش انتظار. */}
      {decided.length > 0 && (
        <div className="pt-2 space-y-2" data-approval-decided="1">
          <h3 className="text-xs font-bold text-slate-300">اتعتمد من المكتب</h3>
          <p className="text-[11px] text-slate-500">
            دي تعديلات اتعملت على جهاز المكتب نفسه: بتتطبق فورًا، وبتفضل مسجّلة هنا بمين عملها وامتى.
          </p>
          <ul className="space-y-1">
            {decided.map((item) => {
              const candidate = (item.candidates || [])[0];
              const officeRow = item.baseRow || candidate?.row || {};
              const name = describeValue(officeRow.caseNo || officeRow.no || officeRow.name || officeRow.clientName || officeRow.title || item.id);
              const when = candidate?.submittedAt || (item as any).decidedAt || '';
              return (
                <li key={`decided-${item.collection}:${item.id}`} className="rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-2 py-1.5 text-[11px] text-slate-300">
                  <span className="px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/30 font-bold ml-1">
                    {COLLECTION_LABEL[item.collection] || item.collection}
                  </span>
                  <b className="text-slate-100">{name}</b>
                  <span className="text-slate-400"> — {candidate?.authorName || 'المكتب'}</span>
                  {when ? <span className="text-slate-500"> — {formatDateTime(when)}</span> : null}
                  <span className="mx-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-400/30 font-bold">
                    {item.status === 'approved' ? 'معتمد' : 'مرفوض'}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};

export default ApprovalListTab;
