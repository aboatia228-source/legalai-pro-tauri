import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  FileWarning,
  ScrollText,
  Stamp,
} from 'lucide-react';
import type { CaseItem, ExecutionItem, Session } from '../types';
import {
  BRANCH_LABELS,
  DEADLINE_RULES,
  computeForBranch,
  formatArabic,
  loadedHolidayYears,
  parseIso,
  weekdayArabic,
} from '../lib/deadlines';
import type { DeadlineBranch, DeadlineFacts, DeadlineOutcome, JudgmentKind } from '../lib/deadlines';

interface Props {
  /** أول ميعاد محسوب للقضية المختارة، عشان شاشة البحث تعرضه كمقترح بمصدره. */
  onComputedDeadline?: (info: { date: string; ruleName: string; caseId: string } | null) => void;
  cases?: CaseItem[];
  onAddNotice?: (notice: Partial<ExecutionItem>) => void;
  onAddSession?: (session: Omit<Session, 'id'>) => void;
  onNotify?: (msg: string) => void;
}

const BRANCHES: DeadlineBranch[] = ['civil', 'criminal', 'administrative', 'arbitration', 'family', 'parked'];

const FIELD_CLASS =
  'w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500';
const LABEL_CLASS = 'block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1';

function isoToLabel(value?: string | null): string {
  const date = parseIso(value);
  return date ? `${formatArabic(date)} (${weekdayArabic(date)})` : '';
}

const STATUS_STYLES: Record<DeadlineOutcome['status'], { border: string; chip: string; label: string }> = {
  computed: {
    border: 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20',
    chip: 'bg-emerald-600 text-white',
    label: 'محسوب',
  },
  missing: {
    border: 'border-amber-300 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25',
    chip: 'bg-amber-500 text-[var(--accent-contrast)]',
    label: 'موقوف لنقص بيانات',
  },
  inactive: {
    border: 'border-slate-300 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900/60',
    chip: 'bg-slate-700 text-white',
    label: 'قاعدة موقوفة',
  },
  parked: {
    border: 'border-dashed border-slate-300 dark:border-slate-700 bg-white/50 dark:bg-slate-900/30',
    chip: 'bg-slate-400 text-white',
    label: 'مؤجلة',
  },
  'not-applicable': {
    border: 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40',
    chip: 'bg-slate-400 text-white',
    label: 'لا تنطبق',
  },
};

const STEP_TONE: Record<string, string> = {
  start: 'text-slate-700 dark:text-slate-300',
  rule: 'text-slate-700 dark:text-slate-300',
  arithmetic: 'text-slate-900 dark:text-slate-100 font-semibold',
  distance: 'text-sky-700 dark:text-sky-400',
  holiday: 'text-violet-700 dark:text-violet-400',
  warning: 'text-amber-700 dark:text-amber-400',
};

export const DeadlineEnginePanel: React.FC<Props> = ({ onComputedDeadline, cases = [], onAddNotice, onAddSession, onNotify }) => {
  const activeCases = useMemo(() => cases.filter((c) => !c.isDeleted), [cases]);
  const [selectedCaseId, setSelectedCaseId] = useState('');
  const [branch, setBranch] = useState<DeadlineBranch>('civil');
  const [facts, setFacts] = useState<DeadlineFacts>({
    judgmentDate: '',
    judgmentKind: null,
    serviceDate: '',
    servedInPerson: null,
    attendedAllSessions: null,
    role: 'party',
    urgency: 'substantive',
    noticeDate: '',
    grievanceDate: '',
    awardServiceDate: '',
    crimeDate: '',
    reasonDate: '',
    distanceKm: null,
    domicileAbroad: false,
  });

  const selectedCase = useMemo(
    () => (selectedCaseId ? activeCases.find((c) => c.id === selectedCaseId) || null : null),
    [activeCases, selectedCaseId]
  );

  const rules = useMemo(() => DEADLINE_RULES.filter((rule) => rule.branch === branch), [branch]);
  const outcomes = useMemo(() => computeForBranch(rules, facts), [rules, facts]);

  // نبلّغ أول ميعاد محسوب (لو فيه) بالقضية المختارة. القيمة دي هي الوحيدة اللي
  // ممكن تتحط في الرول أو الإعلانات كمقترح — محسوبة بالكود، مش من الموديل.
  React.useEffect(() => {
    if (!onComputedDeadline) return;
    const computed = outcomes.find((o) => o.status === 'computed');
    const lastDay = computed && computed.status === 'computed' ? computed.lastDay : '';
    onComputedDeadline(lastDay ? { date: lastDay, ruleName: computed!.rule.name, caseId: selectedCaseId || '' } : null);
  }, [outcomes, selectedCaseId, onComputedDeadline]);

  const patch = (next: Partial<DeadlineFacts>) => setFacts((current) => ({ ...current, ...next }));

  const setTriState = (field: 'attendedAllSessions' | 'servedInPerson', raw: string) =>
    patch({ [field]: raw === '' ? null : raw === 'yes' } as Partial<DeadlineFacts>);

  return (
    <div className="liquid-glass liquid-glass-card app-card rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden" dir="rtl">
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-[var(--accent-contrast)] flex items-center justify-center shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight m-0">
              حاسبة المواعيد الإجرائية — بالكود من نص المادة
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 m-0">
              كل ميعاد محسوب من مادته، ويظهر اشتغاله خطوة بخطوة. ما ينقص من وقائع لا يُخمَّن، والقاعدة الموقوفة لا تنتج تاريخًا.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-4 p-4 space-y-3 border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          {activeCases.length > 0 && (
            <div>
              <label className={LABEL_CLASS}>ربط بقضية من المكتب (اختياري)</label>
              <select className={FIELD_CLASS} value={selectedCaseId} onChange={(e) => setSelectedCaseId(e.target.value)}>
                <option value="">— بدون ربط —</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.no} — {c.client}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className={LABEL_CLASS}>نوع الحكم</label>
            <select
              className={FIELD_CLASS}
              value={facts.judgmentKind || ''}
              onChange={(e) => patch({ judgmentKind: (e.target.value || null) as JudgmentKind | null })}
            >
              <option value="">— غير محدد —</option>
              <option value="in_present">حضوري</option>
              <option value="in_absentia">غيابي</option>
              <option value="after_objection">صادر في معارضة</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={LABEL_CLASS}>تاريخ صدور الحكم</label>
              <input type="date" className={FIELD_CLASS} value={facts.judgmentDate || ''} onChange={(e) => patch({ judgmentDate: e.target.value })} />
            </div>
            <div>
              <label className={LABEL_CLASS}>تاريخ الإعلان</label>
              <input type="date" className={FIELD_CLASS} value={facts.serviceDate || ''} onChange={(e) => patch({ serviceDate: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={LABEL_CLASS}>حضر المحكوم عليه جلسة أو قدّم مذكرة؟</label>
              <select
                className={FIELD_CLASS}
                value={facts.attendedAllSessions === null ? '' : facts.attendedAllSessions ? 'yes' : 'no'}
                onChange={(e) => setTriState('attendedAllSessions', e.target.value)}
              >
                <option value="">— غير محدد —</option>
                <option value="yes">نعم</option>
                <option value="no">لا</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>الإعلان لشخصه؟</label>
              <select
                className={FIELD_CLASS}
                value={facts.servedInPerson === null ? '' : facts.servedInPerson ? 'yes' : 'no'}
                onChange={(e) => setTriState('servedInPerson', e.target.value)}
              >
                <option value="">— غير محدد —</option>
                <option value="yes">نعم</option>
                <option value="no">لا</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={LABEL_CLASS}>صفة الطاعن</label>
              <select className={FIELD_CLASS} value={facts.role || 'party'} onChange={(e) => patch({ role: e.target.value as 'party' | 'public_prosecutor' })}>
                <option value="party">خصم</option>
                <option value="public_prosecutor">نيابة عامة</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>نوع المادة</label>
              <select
                className={FIELD_CLASS}
                value={facts.urgency || 'substantive'}
                onChange={(e) => patch({ urgency: e.target.value as 'urgent' | 'substantive' })}
              >
                <option value="substantive">موضوعية</option>
                <option value="urgent">مستعجلة</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={LABEL_CLASS}>نشر القرار الإداري / الإعلان به</label>
              <input type="date" className={FIELD_CLASS} value={facts.noticeDate || ''} onChange={(e) => patch({ noticeDate: e.target.value })} />
            </div>
            <div>
              <label className={LABEL_CLASS}>تاريخ التظلم الإداري</label>
              <input type="date" className={FIELD_CLASS} value={facts.grievanceDate || ''} onChange={(e) => patch({ grievanceDate: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={LABEL_CLASS}>إعلان حكم التحكيم</label>
              <input type="date" className={FIELD_CLASS} value={facts.awardServiceDate || ''} onChange={(e) => patch({ awardServiceDate: e.target.value })} />
            </div>
            <div>
              <label className={LABEL_CLASS}>تاريخ الواقعة (جنائي)</label>
              <input type="date" className={FIELD_CLASS} value={facts.crimeDate || ''} onChange={(e) => patch({ crimeDate: e.target.value })} />
            </div>
          </div>

          <div>
            <label className={LABEL_CLASS}>تاريخ ظهور سبب الالتماس</label>
            <input type="date" className={FIELD_CLASS} value={facts.reasonDate || ''} onChange={(e) => patch({ reasonDate: e.target.value })} />
          </div>

          <div className="grid grid-cols-2 gap-2 items-end">
            <div>
              <label className={LABEL_CLASS}>مسافة موطن الخصم (كم)</label>
              <input
                type="number"
                min={0}
                className={FIELD_CLASS}
                value={facts.distanceKm === null || facts.distanceKm === undefined ? '' : facts.distanceKm}
                onChange={(e) => patch({ distanceKm: e.target.value === '' ? null : Number(e.target.value) })}
              />
            </div>
            <label className="flex items-center gap-2 text-[11px] font-bold text-slate-700 dark:text-slate-300 pb-2">
              <input type="checkbox" checked={Boolean(facts.domicileAbroad)} onChange={(e) => patch({ domicileAbroad: e.target.checked })} />
              <span>الموطن خارج مصر</span>
            </label>
          </div>

          <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed space-y-1">
            <div className="font-bold">جدول العطلات — باعتماد المكتب</div>
            {loadedHolidayYears().map((status) => (
              <div key={status.year}>
                {status.year}:{' '}
                {status.state === 'absent'
                  ? 'لم يصدر التقويم الرسمي بعد — أي عيد هجري هنا تقدير صحفي غير رسمي'
                  : status.state === 'tentative'
                  ? 'تقديرات صحفية للأعياد الهجرية — غير رسمية'
                  : status.loaded
                  ? 'التقويم الرسمي محمّل'
                  : 'غير محمّل'}
                {status.state !== 'absent' && ` — ${status.approved ? `معتمد${status.approvedOn ? ` في ${status.approvedOn}` : ''}` : 'غير معتمد بعد'}`}
              </div>
            ))}
            <div>الأعياد المتحركة (الفطر والأضحى والمولد) لا تُحسب تخمينًا، وأي ميعاد يقع قريبًا منها يُعلَّم للمراجعة.</div>
          </div>
        </div>

        <div className="lg:col-span-8 p-4 bg-slate-50/50 dark:bg-slate-950/40">
          <div className="flex flex-wrap items-center gap-1 p-1 mb-3 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700">
            {BRANCHES.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBranch(b)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                  branch === b
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 shadow-xs font-bold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {BRANCH_LABELS[b]}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {outcomes.map((outcome) => {
              const style = STATUS_STYLES[outcome.status];
              const rule = outcome.rule;
              return (
                <div key={rule.id} className={`rounded-xl border p-3.5 ${style.border}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">{rule.name}</div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        القانون {rule.citation.code} — المادة {rule.citation.number}
                        {rule.effectiveTo ? ` · سارية على الوقائع حتى ${rule.effectiveTo}` : ' · سارية'}
                      </div>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap ${style.chip}`}>{style.label}</span>
                  </div>

                  {outcome.status === 'computed' && (
                    <>
                      <div className="mt-2 flex flex-wrap items-baseline gap-2">
                        <span className="text-base font-bold text-slate-900 dark:text-white tabular-nums">{isoToLabel(outcome.lastDay)}</span>
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          {outcome.daysRemaining >= 0 ? `المتبقي ${outcome.daysRemaining} يومًا` : `فات منذ ${Math.abs(outcome.daysRemaining)} يومًا`}
                        </span>
                        {outcome.caution && <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
                      </div>
                      <ol className="mt-2 space-y-1 pr-4 list-decimal m-0">
                        {outcome.steps.map((step, i) => (
                          <li key={i} className={`text-[11px] leading-relaxed ${STEP_TONE[step.kind] || ''}`}>
                            {step.text}
                          </li>
                        ))}
                      </ol>
                      <details className="mt-2">
                        <summary className="text-[11px] font-bold text-slate-700 dark:text-slate-300 cursor-pointer flex items-center gap-1">
                          <ScrollText className="w-3.5 h-3.5" />
                          <span>نص المادة</span>
                        </summary>
                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 m-0">«{rule.citation.quote}»</p>
                        {rule.citation.note && (
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 m-0">{rule.citation.note}</p>
                        )}
                      </details>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {onAddSession && (
                          <button
                            type="button"
                            onClick={() => {
                              onAddSession({
                                date: outcome.lastDay,
                                no: selectedCase?.no || rule.name,
                                client: selectedCase?.client || 'الموكل',
                                caseId: selectedCase?.id,
                                court: selectedCase?.court || '',
                                action: `آخر ميعاد — ${rule.name} (${rule.citation.code} م ${rule.citation.number})`,
                              });
                              onNotify?.('تمت إضافة آخر ميعاد إلى الرول');
                            }}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            <CalendarPlus className="w-3.5 h-3.5" />
                            <span>إضافة للرول</span>
                          </button>
                        )}
                        {onAddNotice && (
                          <button
                            type="button"
                            onClick={() => {
                              onAddNotice({
                                type: 'إعلان قضائي',
                                caseNo: selectedCase?.no || rule.name,
                                client: selectedCase?.client || 'الموكل',
                                court: selectedCase?.court || '',
                                caseType: rule.name,
                                date: outcome.lastDay,
                                action: `آخر ميعاد — ${rule.name} (${rule.citation.code} م ${rule.citation.number})`,
                              });
                              onNotify?.('تم إدراج الميعاد في جدول الإعلانات');
                            }}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[var(--accent-contrast)] text-[11px] font-bold cursor-pointer whitespace-nowrap"
                          >
                            <Stamp className="w-3.5 h-3.5" />
                            <span>إدراج بجدول الإعلانات</span>
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {outcome.status === 'missing' && (
                    <div className="mt-2 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                        <FileWarning className="w-3.5 h-3.5" />
                        <span>لا يُحسب تاريخ قبل تسجيل:</span>
                      </div>
                      <ul className="pr-4 list-disc m-0 space-y-0.5">
                        {outcome.missing.map((m) => (
                          <li key={m.field} className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                            {m.label} — {m.why}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(outcome.status === 'inactive' || outcome.status === 'parked') && (
                    <div className="mt-2 flex items-start gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                      <Ban className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{outcome.reason}</span>
                    </div>
                  )}

                  {outcome.status === 'not-applicable' && (
                    <div className="mt-2 flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{outcome.reason}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DeadlineEnginePanel;
