import React, { useMemo, useState } from 'react';
import { Plus, Search, Trash2, Pencil, Users, Phone, Landmark, X } from 'lucide-react';
import type { Expert } from '../types';

/**
 * قسم الخبراء: دليل خبراء المكتب (اسم، تخصص، تليفون، محكمة/جهة، ملاحظات).
 *
 * المكوّن بياخد القايمة والنداءات كخواص — زي باقي التبويبات — عشان يشتغل على
 * المكتب والتليفون بنفس الشكل، والبيانات بتيجي من مخزن المكتب المتزامن.
 */
interface ExpertsTabProps {
  experts: Expert[];
  onSave: (expert: Expert) => void;
  onDelete: (id: string) => void;
  onNotify?: (message: string) => void;
}

const FIELD =
  'w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500';
const LABEL = 'block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1';

const emptyDraft = (): Expert => ({ id: '', name: '', specialty: '', phone: '', court: '', notes: '' });

export const ExpertsTab: React.FC<ExpertsTabProps> = ({ experts, onSave, onDelete, onNotify }) => {
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Expert | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const rows = useMemo(() => {
    const q = query.trim();
    const live = (experts || []).filter((e) => e && !e.isDeleted);
    const filtered = q
      ? live.filter((e) =>
          [e.name, e.specialty, e.phone, e.court, e.notes]
            .map((v) => String(v || ''))
            .some((v) => v.includes(q))
        )
      : live;
    return filtered.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
  }, [experts, query]);

  const save = () => {
    if (!draft) return;
    const name = String(draft.name || '').trim();
    if (!name) {
      setError('اسم الخبير مطلوب — من غيره السجل مالوش معنى.');
      return;
    }
    const id = draft.id || `ex_${Date.now().toString(36)}`;
    onSave({
      ...draft,
      id,
      name,
      specialty: String(draft.specialty || '').trim(),
      phone: String(draft.phone || '').trim(),
      court: String(draft.court || '').trim(),
      notes: String(draft.notes || '').trim(),
      updatedAt: Date.now(),
      updated_at: new Date().toISOString(),
    });
    setDraft(null);
    setError(null);
    onNotify?.(draft.id ? 'اتحفظ تعديل الخبير' : 'اتضاف الخبير للدليل');
  };

  return (
    <div className="space-y-3 p-1 mx-auto w-full max-w-4xl" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-200 flex items-center gap-2 m-0">
          <Users className="w-4 h-4 text-amber-400" />
          الخبراء
          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/40">
            {rows.length}
          </span>
        </h2>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-lg border border-slate-200/70 dark:border-white/10 px-2 py-1">
            <Search className="w-3.5 h-3.5 text-slate-400" />
            <input
              className="bg-transparent text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none w-40"
              placeholder="ابحث بالاسم أو التخصص أو المحكمة"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button
            type="button"
            onClick={() => { setDraft(emptyDraft()); setError(null); }}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-[var(--accent-contrast)] text-[11px] font-bold flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> خبير جديد
          </button>
        </div>
      </div>

      <p className="text-[11px] leading-5 text-slate-400 m-0">
        دليل خبراء المكتب: بيتزامن بين كل الأجهزة زي دليل الموكلين، وبيتحذف عند المكتب بعلامة حذف بتوصل لباقي الأجهزة.
      </p>

      {draft && (
        <div className="rounded-xl border border-amber-400/40 bg-slate-950/50 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-slate-100 m-0">{draft.id ? 'تعديل خبير' : 'خبير جديد'}</p>
            <button type="button" onClick={() => { setDraft(null); setError(null); }} className="text-slate-400 hover:text-slate-200">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block">
              <span className={LABEL}>الاسم *</span>
              <input className={FIELD} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>التخصص</span>
              <input className={FIELD} placeholder="محاسبة، هندسة، طب..." value={draft.specialty || ''} onChange={(e) => setDraft({ ...draft, specialty: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>التليفون</span>
              <input className={FIELD} dir="ltr" inputMode="tel" value={draft.phone || ''} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            </label>
            <label className="block">
              <span className={LABEL}>المحكمة أو الجهة</span>
              <input className={FIELD} value={draft.court || ''} onChange={(e) => setDraft({ ...draft, court: e.target.value })} />
            </label>
          </div>
          <label className="block">
            <span className={LABEL}>ملاحظات</span>
            <textarea className={FIELD} rows={2} value={draft.notes || ''} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
          </label>
          {error && <p className="text-[11px] font-bold text-rose-400 m-0" role="alert">⚠️ {error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setDraft(null); setError(null); }} className="px-3 py-1.5 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-300 text-[11px] font-bold">
              إلغاء
            </button>
            <button type="button" onClick={save} className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-[11px] font-bold">
              حفظ الخبير
            </button>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-4 text-center">
          <p className="text-xs font-bold text-slate-200 m-0">مفيش خبراء في الدليل</p>
          <p className="text-[11px] text-slate-400 mt-1 m-0">أضف أول خبير بالاسم والتخصص، وهيظهر لكل الأجهزة المربوطة بالمكتب.</p>
        </div>
      ) : (
        <ul className="space-y-2 list-none p-0 m-0">
          {rows.map((expert) => (
            <li key={expert.id} className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-3 flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-bold text-slate-100 m-0">{expert.name}</p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  {expert.specialty && <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200">{expert.specialty}</span>}
                  {expert.court && <span className="flex items-center gap-1"><Landmark className="w-3 h-3" /> {expert.court}</span>}
                  {expert.phone && (
                    <a href={`tel:${expert.phone}`} className="flex items-center gap-1 text-emerald-300" dir="ltr">
                      <Phone className="w-3 h-3" /> {expert.phone}
                    </a>
                  )}
                </div>
                {expert.notes && <p className="text-[11px] text-slate-400 m-0 leading-5">{expert.notes}</p>}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => { setDraft({ ...expert }); setError(null); }}
                  className="px-2 py-1 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-300 text-[11px] flex items-center gap-1"
                >
                  <Pencil className="w-3 h-3" /> تعديل
                </button>
                {confirmDelete === expert.id ? (
                  <button
                    type="button"
                    onClick={() => { onDelete(expert.id); setConfirmDelete(null); onNotify?.('اتحذف الخبير من الدليل'); }}
                    className="px-2 py-1 rounded-lg bg-rose-500/25 border border-rose-400/50 text-rose-100 text-[11px] font-bold"
                  >
                    تأكيد الحذف
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(expert.id)}
                    className="px-2 py-1 rounded-lg border border-rose-400/30 text-rose-300 text-[11px] flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" /> حذف
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
