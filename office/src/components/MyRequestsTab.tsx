import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Plus, Search, Printer, Save, History, Trash2, ChevronRight, Loader2 } from 'lucide-react';
import type { RequestTemplate, RequestField } from '../lib/requests/types';
import { categoriesOf, filterTemplates, loadTemplates } from '../lib/requests/library';
import { fillBody, missingFields } from '../lib/requests/fields';
import {
  STATUS_LABELS,
  SaveFailedError,
  deleteRequest,
  listRequests,
  restoreVersion,
  saveRequest,
} from '../lib/requests/store';
import type { RequestRecord, RequestStatus } from '../lib/requests/store';

interface Props {
  onNotify?: (message: string) => void;
  /** اسم/معرّف المستخدم الحالي — بيتحفظ في createdBy/updatedBy. */
  userName?: string;
}

type View = 'templates' | 'drafts' | 'editor';

const STATUS_ORDER: RequestStatus[] = ['draft', 'review', 'final'];

const statusClass = (status: RequestStatus) =>
  status === 'final'
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800'
    : status === 'review'
      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800'
      : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';

/** يبني صفحة A4 للطباعة/الحفظ PDF: ترويسة المكتب + المتن المعبّى. */
function buildPrintableHtml(template: RequestTemplate | null, title: string, body: string): string {
  const header = template?.header;
  const headerHtml = header
    ? `<div class="head">
         <div class="office">${header.officeName ?? ''}</div>
         <div class="cap">${header.capacity ?? ''}</div>
         <div class="addr">${header.address ?? ''}</div>
         <div class="tel">${header.phones ?? ''}</div>
       </div><hr/>`
    : '';
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br/>')}</p>`)
    .join('');
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"/>
  <title>${title}</title>
  <style>
    @page { size: A4; margin: 18mm 16mm; }
    body { font-family: "Noto Naskh Arabic", "Traditional Arabic", serif; font-size: 10.5pt; color: ${PAPER_INK}; line-height: 1.9; }
    .head { text-align: center; margin-bottom: 6pt; }
    .office { font-size: 18pt; font-weight: 700; }
    .cap, .addr, .tel { font-size: 9pt; color: ${PAPER_INK_SOFT}; }
    hr { border: 0; border-top: 1.2pt solid ${PAPER_INK}; margin: 6pt 0 12pt; }
    h1 { font-size: 13pt; text-align: center; margin: 0 0 10pt; }
    p { margin: 0 0 8pt; text-align: justify; }
  </style></head><body>${headerHtml}<h1>${title}</h1>${paragraphs}</body></html>`;
}

// ورقة A4 للطباعة والمعاينة: أسود على أبيض مهما كان الثيم، لأن الورق مش شاشة.
const PAPER_INK = '#111111'; // color-gate-allow: ورق الطباعة أسود على أبيض مقصود، مش لون ثيم
const PAPER_INK_SOFT = '#333333'; // color-gate-allow: ورق الطباعة رمادي مقصود، مش لون ثيم
const PAPER_BG = '#ffffff'; // color-gate-allow: ورق الطباعة أبيض مقصود، مش لون ثيم
const ACCENT_FALLBACK = '#8a6a2f'; // color-gate-allow: احتياطي لقيمة الأكسنت لو المتغير مش محمّل (نفس لون rgold)

export const MyRequestsTab: React.FC<Props> = ({ onNotify, userName = 'المستخدم الحالي' }) => {
  const [templates, setTemplates] = useState<RequestTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>('templates');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RequestStatus | 'all'>('all');
  const [drafts, setDrafts] = useState<RequestRecord[]>([]);
  const [activeTemplate, setActiveTemplate] = useState<RequestTemplate | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [draftStatus, setDraftStatus] = useState<RequestStatus>('draft');
  const [showVersions, setShowVersions] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // صفحة القوالب: 60 في المرة، والبحث والتصفية بيشتغلوا على المكتبة كلها.
  const PAGE_SIZE = 60;
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  // إعادة تحميل القوالب من نفس التاب بدل ما الشاشة تفضل ميتة لحد ما يقفل
  // البرنامج. القوالب ملفات جوه البرنامج — مش محتاجة إنترنت ولا محرك ذكاء.
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    setPageSize(PAGE_SIZE);
  }, [query, category]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(null);
    loadTemplates()
      .then((all) => {
        if (!alive) return;
        setTemplates(all);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLoadError(err instanceof Error ? err.message : 'تعذّر تحميل القوالب');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reloadNonce]);

  useEffect(() => {
    setDrafts(listRequests());
  }, []);

  const categories = useMemo(() => categoriesOf(templates), [templates]);
  // البحث والتصفية على المكتبة كلها الأول، وبعدين بنعرض صفحة صفحة.
  const matchedTemplates = useMemo(
    () => filterTemplates(templates, query, category),
    [templates, query, category],
  );
  // القالب من غير معرّف ما يترسمش: البطاقة بتاخد data-mr-template من المعرّف،
  // وبوابتنا (وبوابة «طلباتي») بتقراه — قالب بلا معرّف كان بيطلّع عنصر
  // data-mr-template="undefined" ومكانه في القايمة بيضيع.
  const usableTemplates = useMemo(
    () => matchedTemplates.filter((t) => String(t?.id || '').trim() !== ''),
    [matchedTemplates],
  );
  const visibleTemplates = useMemo(
    () => usableTemplates.slice(0, pageSize),
    [usableTemplates, pageSize],
  );
  const visibleDrafts = useMemo(() => {
    const q = query.trim();
    return drafts.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (category && d.category !== category) return false;
      if (!q) return true;
      return d.title.includes(q) || d.body.includes(q);
    });
  }, [drafts, query, category, statusFilter]);

  const fields: RequestField[] = activeTemplate?.fields ?? [];
  const missing = missingFields(fields, values);
  const filledBody = fillBody(activeTemplate?.body ?? body, fields, values);

  const openTemplate = (template: RequestTemplate) => {
    setActiveTemplate(template);
    setActiveId(null);
    setTitle(template.title);
    setValues({});
    setBody(template.body);
    setDraftStatus('draft');
    setShowVersions(false);
    setView('editor');
    document.getElementById('app-main')?.scrollTo({ top: 0 });
    window.scrollTo(0, 0);
  };

  const openDraft = (record: RequestRecord) => {
    const template = templates.find((t) => t.id === record.templateId) ?? null;
    setActiveTemplate(template);
    setActiveId(record.id);
    setTitle(record.title);
    setValues(record.values ?? {});
    setBody(record.body);
    setDraftStatus(record.status);
    setShowVersions(false);
    setView('editor');
  };

  const startBlank = () => {
    setActiveTemplate(null);
    setActiveId(null);
    setTitle('طلب قانوني جديد');
    setValues({});
    setBody('');
    setDraftStatus('draft');
    setView('editor');
  };

  const handleSave = (status: RequestStatus = draftStatus) => {
    try {
      const saved = saveRequest({
      id: activeId ?? undefined,
      title: title.trim() || 'طلب بدون عنوان',
      category: activeTemplate?.category ?? category ?? 'أخرى',
      body: filledBody,
      values,
      templateId: activeTemplate?.id ?? null,
      status,
        user: userName,
      });
      setActiveId(saved.id);
      setDraftStatus(saved.status);
      setDrafts(listRequests());
      onNotify?.('تم حفظ الطلب وإضافة نسخة في السجل');
    } catch (err) {
      // الحفظ فشل (مساحة ممتلئة أو تخزين ممنوع): بنقولها صريح بدل ما نسيب
      // المستخدم فاكر إن الشغل اتحفظ.
      setSaveError(err instanceof SaveFailedError ? 'تعذّر الحفظ على الجهاز — المساحة ممتلئة أو التخزين ممنوع.' : 'تعذّر الحفظ.');
      onNotify?.('الحفظ ما تمّش');
    }
  };

  const handleDelete = (id: string) => {
    deleteRequest(id);
    setDrafts(listRequests());
    if (activeId === id) {
      setActiveId(null);
      setView('drafts');
    }
    onNotify?.('تم حذف الطلب');
  };

  const handlePrint = () => {
    const html = buildPrintableHtml(activeTemplate, title, filledBody);
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.right = '-10000px';
    frame.style.width = '794px';
    frame.style.height = '1123px';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    if (!doc) return;
    doc.open();
    doc.write(html);
    doc.close();
    const done = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } finally {
        window.setTimeout(() => frame.remove(), 2000);
      }
    };
    if (doc.readyState === 'complete') window.setTimeout(done, 300);
    else frame.onload = () => window.setTimeout(done, 300);
  };

  const tabs: { id: View; label: string }[] = [
    { id: 'templates', label: 'القوالب' },
    { id: 'drafts', label: 'مسوداتي' },
    { id: 'editor', label: 'التحرير' },
  ];

  return (
    <div dir="rtl" className="flex flex-col gap-3 animate-fadeIn" data-my-requests="1">
      <div className="liquid-glass liquid-glass-card rounded-2xl border px-4 py-3 flex flex-wrap items-center gap-2">
        <div className="text-sm font-bold text-slate-800 dark:text-slate-100">طلباتي</div>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/90">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              data-mr-tab={t.id}
              onClick={() => setView(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                view === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-amber-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 ms-auto">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute right-2 top-2.5 text-slate-400" />
            <input
              data-mr-search="1"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث في العنوان أو المتن"
              className="w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 pr-7 pl-2 py-1.5 text-xs"
            />
          </div>
          <button
            type="button"
            data-mr-new="1"
            onClick={startBlank}
            className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-white"
            style={{ background: `var(--app-accent, ${ACCENT_FALLBACK})` }}
          >
            <Plus className="w-3.5 h-3.5" /> طلب جديد
          </button>
        </div>
      </div>

      {(view === 'templates' || view === 'drafts') && (
        <div className="liquid-glass liquid-glass-card rounded-2xl border px-3 py-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-mr-cat="all"
            onClick={() => setCategory(null)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
              category === null ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-500 dark:text-slate-900' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            الكل ({templates.length + drafts.length})
          </button>
          {categories.map((c) => (
            <button
              key={c.name}
              type="button"
              data-mr-cat={c.name}
              onClick={() => setCategory(c.name === category ? null : c.name)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                category === c.name ? 'bg-slate-900 text-white border-slate-900 dark:bg-amber-500 dark:text-slate-900' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {c.name} ({c.count})
            </button>
          ))}
          {view === 'drafts' && (
            <div className="flex items-center gap-1 ms-auto">
              <button
                type="button"
                data-mr-status="all"
                onClick={() => setStatusFilter('all')}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${statusFilter === 'all' ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
              >
                كل الحالات
              </button>
              {STATUS_ORDER.map((s) => (
                <button
                  key={s}
                  type="button"
                  data-mr-status={s}
                  onClick={() => setStatusFilter(s)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${statusFilter === s ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
                >
                  {STATUS_LABELS[s]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {loading && (
        <div className="liquid-glass liquid-glass-card rounded-2xl border p-8 text-center text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" /> بنحمّل القوالب…
        </div>
      )}
      {loadError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 text-red-700 p-4 text-sm space-y-2">
          <div className="font-bold">تعذّر تحميل القوالب: {loadError}</div>
          <p className="text-[11px] leading-relaxed">
            القوالب ملفات جوه البرنامج — مش محتاجة إنترنت ولا محرك الذكاء المحلي. لو الرسالة اتكررت، جرّب «حاول تاني»،
            ولو لسه، ابعت الرسالة دي زي ما هي.
          </p>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white/60 px-3 py-1.5 text-[11px] font-bold hover:bg-white"
          >
            <Loader2 className="w-3.5 h-3.5" /> حاول تاني
          </button>
        </div>
      )}

      {!loading && !loadError && view === 'templates' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2" data-mr-list="templates">
          {visibleTemplates.map((t) => (
            <button
              key={t.id}
              type="button"
              data-mr-template={t.id}
              onClick={() => openTemplate(t)}
              className="text-right liquid-glass liquid-glass-card rounded-2xl border px-3 py-2.5 hover:shadow-md transition cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  {t.category}
                </span>
                <FileText className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-1.5 text-sm font-bold text-slate-800 dark:text-slate-100 leading-6">{t.title}</div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {t.fields.length} حقل · {t.origin === 'office-style' ? 'قالب المكتب' : 'من المكتبة'}
              </div>
            </button>
          ))}
          {visibleTemplates.length === 0 && (
            <div className="col-span-full text-center text-sm text-slate-500 py-8">مفيش قالب مطابق للبحث</div>
          )}
          {usableTemplates.length > 0 && (
            <div className="col-span-full flex flex-col items-center gap-2 pt-1" data-mr-count="1">
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                بيبان {visibleTemplates.length} من {usableTemplates.length}
              </div>
              {visibleTemplates.length < usableTemplates.length && (
                <button
                  type="button"
                  data-mr-more="1"
                  onClick={() => setPageSize((n) => n + PAGE_SIZE)}
                  className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:shadow-md transition"
                >
                  المزيد — {usableTemplates.length - visibleTemplates.length} قالب كمان
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!loading && view === 'drafts' && (
        <div className="flex flex-col gap-2" data-mr-list="drafts">
          {visibleDrafts.length === 0 && (
            <div className="liquid-glass liquid-glass-card rounded-2xl border p-8 text-center text-sm text-slate-500">
              مفيش مسودات لسه — ابدأ من «القوالب» أو «طلب جديد».
            </div>
          )}
          {visibleDrafts.map((d) => (
            <div key={d.id} className="liquid-glass liquid-glass-card rounded-2xl border px-3 py-2.5 flex items-center gap-3">
              <button type="button" data-mr-draft={d.id} onClick={() => openDraft(d)} className="flex-1 text-right">
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">{d.title}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {d.category} · آخر تعديل {new Date(d.updatedAt).toLocaleString('ar-EG')} · {d.versions.length} نسخة
                </div>
              </button>
              <span className={`text-[11px] px-2 py-0.5 rounded-full border ${statusClass(d.status)}`}>
                {STATUS_LABELS[d.status]}
              </span>
              <button type="button" onClick={() => handleDelete(d.id)} className="text-slate-400 hover:text-red-500" title="حذف">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {view === 'editor' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="liquid-glass liquid-glass-card rounded-2xl border p-3 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setView('templates')} className="text-slate-500 hover:text-slate-800">
                <ChevronRight className="w-4 h-4" />
              </button>
              <input
                data-mr-title="1"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 px-2 py-1.5 text-sm font-bold"
              />
            </div>
            {fields.length > 0 && (
              <div className="max-h-64 overflow-auto flex flex-col gap-1.5 pe-1" data-mr-fields="1">
                {fields.map((f) => (
                  <label key={f.key} className="text-[11px] text-slate-600 dark:text-slate-300">
                    <span className="block mb-0.5 font-semibold">{f.label}</span>
                    <input
                      data-mr-field={f.key}
                      value={values[f.key] ?? ''}
                      onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 px-2 py-1 text-xs"
                    />
                  </label>
                ))}
              </div>
            )}
            <textarea
              data-mr-body="1"
              value={activeTemplate ? filledBody : body}
              onChange={(e) => {
                if (activeTemplate) setBody(e.target.value);
                else setBody(e.target.value);
              }}
              readOnly={Boolean(activeTemplate)}
              rows={activeTemplate ? 4 : 10}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 px-2 py-2 text-xs leading-6"
            />
            {saveError && (
              <div data-mr-saveerror="1" className="rounded-lg border border-red-300 bg-red-50 text-red-700 px-2 py-1 text-[11px]">
                {saveError}
              </div>
            )}
            {missing.length > 0 && (
              <div className="text-[11px] text-amber-700 dark:text-amber-400">
                ناقص {missing.length} حقل: {missing.slice(0, 4).map((f) => f.label).join(' · ')}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-mr-save="1"
                onClick={() => handleSave()}
                className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-white"
                style={{ background: `var(--app-accent, ${ACCENT_FALLBACK})` }}
              >
                <Save className="w-3.5 h-3.5" /> حفظ
              </button>
              {STATUS_ORDER.map((s) => (
                <button
                  key={s}
                  type="button"
                  data-mr-setstatus={s}
                  onClick={() => {
                    setDraftStatus(s);
                    handleSave(s);
                  }}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border ${statusClass(s)}`}
                >
                  {STATUS_LABELS[s]}
                </button>
              ))}
              <button
                type="button"
                data-mr-print="1"
                onClick={handlePrint}
                className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700"
              >
                <Printer className="w-3.5 h-3.5" /> طباعة / PDF
              </button>
              {activeId && (
                <button
                  type="button"
                  data-mr-versions="1"
                  onClick={() => setShowVersions((v) => !v)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700"
                >
                  <History className="w-3.5 h-3.5" /> الإصدارات ({drafts.find((d) => d.id === activeId)?.versions.length ?? 0})
                </button>
              )}
            </div>
            {showVersions && activeId && (
              <div className="mt-1 border-t border-slate-200 dark:border-slate-700 pt-2 flex flex-col gap-1 max-h-40 overflow-auto" data-mr-versionlist="1">
                {(drafts.find((d) => d.id === activeId)?.versions ?? []).slice().reverse().map((v) => (
                  <button
                    key={v.at}
                    type="button"
                    onClick={() => {
                      const restored = restoreVersion(activeId, v.at, userName);
                      if (restored) {
                        setBody(restored.body);
                        setValues(restored.values);
                        setTitle(restored.title);
                        setDrafts(listRequests());
                        onNotify?.('تم استرجاع الإصدار كنسخة جديدة');
                      }
                    }}
                    className="text-right text-[11px] px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {new Date(v.at).toLocaleString('ar-EG')} — {v.by}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="liquid-glass liquid-glass-card rounded-2xl border p-3">
            <div className="text-[11px] text-slate-500 mb-2">معاينة A4 بترويسة المكتب — الصفحة كاملة، اسكرول جوّاها</div>
            <div data-mr-preview-scroll="1" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
            <div
              data-mr-preview="1"
              dir="rtl"
              className="rounded-xl shadow-inner p-6 mx-auto"
              style={{
                width: '100%',
                maxWidth: '520px',
                background: PAPER_BG,
                color: PAPER_INK,
                fontFamily: '"Noto Naskh Arabic", "Traditional Arabic", serif',
                fontSize: '12px',
                lineHeight: 1.9,
                minHeight: '1123px',
                boxSizing: 'border-box',
              }}
            >
              {activeTemplate?.header && (
                <div className="text-center mb-2">
                  <div style={{ fontSize: '15px', fontWeight: 700, color: PAPER_INK }}>{activeTemplate.header.officeName}</div>
                  <div style={{ fontSize: '10px', color: PAPER_INK_SOFT }}>{activeTemplate.header.capacity}</div>
                  <div style={{ fontSize: '10px', color: PAPER_INK_SOFT }}>{activeTemplate.header.address}</div>
                  <div style={{ fontSize: '10px', color: PAPER_INK_SOFT }}>{activeTemplate.header.phones}</div>
                  <hr style={{ border: 0, borderTop: `1.2pt solid ${PAPER_INK}`, margin: '6px 0 10px' }} />
                </div>
              )}
              <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '8px', color: PAPER_INK }}>{title}</div>
              {filledBody.split(/\n{2,}/).map((p, i) => (
                <p key={i} style={{ margin: '0 0 8px', textAlign: 'justify', whiteSpace: 'pre-wrap', color: PAPER_INK }}>
                  {p}
                </p>
              ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MyRequestsTab;
