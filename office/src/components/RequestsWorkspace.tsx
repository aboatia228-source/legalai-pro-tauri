/** صفحة الطلبات داخل «الذكاء القضائي» — شاشة واحدة، مش شاشات منفصلة.
 *
 * الشكل اللي صاحب المكتب حدّده (28 ديسمبر 2026):
 *  - فوق: أربع جهات كأزرار تنقّل (الأسرة · النيابة · المحاكم · الشرطة) +
 *    «كتابة طلب حر». الضغط على جهة بيعرض قوالبها هي في نفس الصفحة.
 *  - تحتهم: قايمة القوالب (بحث + القايمة).
 *  - «طلباتي» جوّه نفس الصفحة: سجل النواتج (طباعة / نسخ / مشاركة / حذف /
 *    تثبيت ★).
 *  - فتح قالب بيفتح محرر الصياغة في نفس الصفحة كمان: ترويسة المكتب، خانة
 *    الهامش، شريط تنسيق زي Word، خانات {{الحقول}}، معاينة، وحفظ Word.
 *
 * المرجع اللي اعتمده: تطبيق «منشئ الطلبات والدعاوى PDF». الثيم واحد غامق
 * أزرق مؤسسي (مفيش برتقالي)، والشكل مضبوط على 1366×768، والقوايم معتمة.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileText,
  Gavel,
  Eye,
  EyeOff,
  History,
  Loader2,
  PenLine,
  Printer,
  Save,
  Scale,
  Search,
  Share2,
  ShieldCheck,
  Star,
  Trash2,
  Users,
  Sparkles,
  X,
} from 'lucide-react';
import type { LawyerProfile } from '../types';
import type { RequestHeader, RequestTemplate } from '../lib/requests/types';
import { loadTemplates } from '../lib/requests/library';
import { fieldKeyOf } from '../lib/requests/fields';
import { fillPageText, pagesFor } from '../lib/requests/pages';
import type { RequestPage } from '../lib/requests/pages';
import { AUTHORITIES, authorityCounts, authorityOf, type AuthorityId } from '../lib/requests/authorities';
import {
  STATUS_LABELS,
  SaveFailedError,
  deleteRequest,
  listRequests,
  restoreVersion,
  saveRequest,
  setPinned,
  sortForLog,
} from '../lib/requests/store';
import type { RequestRecord, RequestStatus } from '../lib/requests/store';
import { WORD_TOOLBAR_SLOT_ID } from './PleadingWordEditor';
import { RequestToolbar, useRequestEditor } from './requests/RichRequestEditor';
import { WordCanvas } from './document/WordCanvas';
import {
  PAGE_CONTENT_PX,
  PAPER_FONT,
  buildPagedDocument,
  buildPaperDocument,
  pageInnerHtml,
  paperFontFaces,
} from './document/paper';
import { PAPER_POINTS, loadDesign } from '../lib/docx/design';
import type { PleadingDesign } from '../lib/docx/design';
import { buildPleadingDocx, dataUriToBytes, saveDocx } from '../lib/docx/exportPleading';
import { APP_LOGO_DATA_URI } from '../lib/appLogo';
import { FORM_WATERMARK_DATA_URI } from '../lib/docx/formAssets';
import { escapeHtml, printHtmlDocument } from '../lib/printPdfUtils';

interface Props {
  profile?: LawyerProfile;
  onNotify?: (message: string) => void;
  userName?: string;
}

const PAGE_SIZE = 60;
/** خط الورقة: Amiri المتضمّن في البرنامج (public/fonts) — مش خط نظام.
 *  الخطوط دي محزومة مع التطبيق، فالشكل واحد على ويندوز وأندرويد وأي جهاز. */

/** @font-face للورقة/الطباعة/المعاينة: مسار مطلق محسوب من document.baseURI،
 *  لأن الطباعة والمعاينة بيشتغلوا في إطار (blob/srcdoc) والمسار النسبي
 *  بيتحل على الإطار مش على التطبيق. */
const STATUS_ORDER: RequestStatus[] = ['draft', 'review', 'final'];
const AUTHORITY_ICONS: Record<AuthorityId, React.ElementType> = {
  family: Users,
  prosecution: Scale,
  courts: Gavel,
  police: ShieldCheck,
};







const escapeAttr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** نص القالب → HTML بفقرات، وكل {{حقل}} بيتحوّل لعلامة بتفضل مربوطة بالخانة. */
/** فراغات مكتبة الصيغ (471 قالب): نقاط كتير أو قالب تاريخ نقطي — نفس تعبير
 *  `extractFields` بالحرف، عشان الترقيم يتطابق مع مفاتيح الخانات f1, f2… */
const DOTTED_BLANK = /\.{4,}|\.\.-\.\.-\.{4}/g;

function templateToHtml(text: string): string {
  const safe = escapeHtml(text);
  const hasNamed = /\{\{([^}]+)\}\}/.test(safe);
  let marked = safe;
  if (hasNamed) {
    marked = safe.replace(/\{\{([^}]+)\}\}/g, (whole, raw: string) => {
      const key = fieldKeyOf(raw);
      if (!key) return whole;
      return `<span data-rq-token="${escapeAttr(key)}">${whole}</span>`;
    });
  } else {
    // قوالب المكتبة بلا أسماء: كل فراغ نقطي بياخد مفتاحه بالترتيب.
    let blank = 0;
    marked = safe.replace(DOTTED_BLANK, (whole) => {
      blank += 1;
      return `<span data-rq-token="f${blank}">${whole}</span>`;
    });
  }
  return marked
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${paragraph.replace(/\n/g, '<br/>')}</p>`)
    .join('');
}

/** بيدوّر على علامات الحقول في المتن وبيحط قيمتها (أو بيرجّع {{الاسم}} لو فاضية). */
function fillFields(html: string, values: Record<string, string>): string {
  if (!html) return '';
  try {
    const doc = new DOMParser().parseFromString(`<div id="rq-root">${html}</div>`, 'text/html');
    const root = doc.getElementById('rq-root');
    if (!root) return html;
    root.querySelectorAll('[data-rq-token]').forEach((el) => {
      const label = el.getAttribute('data-rq-token') || '';
      const value = (values[label] ?? '').trim();
      // الحقل الفاضي يبان فراغ منقّط زي النماذج الورقية — مش {{أقواس}} خام
      // في ورقة رسمية؛ اسم الحقل ظاهر في بانل الخانات.
      el.textContent = value || '................';
    });
    return root.innerHTML;
  } catch {
    return html;
  }
}

/** متن عادي من HTML — بيتخزن في السجل للبحث والطباعة. */
function htmlToPlain(html: string): string {
  return html
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}


const statusChipClass = (status: RequestStatus) =>
  status === 'final'
    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
    : status === 'review'
      ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
      : 'bg-slate-500/15 text-slate-300 border-slate-500/40';

const IconAction: React.FC<{
  label: string;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  testId?: string;
  children: React.ReactNode;
}> = ({ label, onClick, active = false, danger = false, testId, children }) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    aria-label={label}
    data-rq-action={testId}
    className={`p-1 rounded-md border transition cursor-pointer ${
      active
        ? 'border-[color:var(--accent-border)] text-[color:var(--accent-text)] bg-[color:var(--accent-bg-subtle)]'
        : danger
          ? 'border-transparent text-slate-400 hover:text-rose-400'
          : 'border-transparent text-slate-400 hover:text-slate-100'
    }`}
  >
    {children}
  </button>
);

export const RequestsWorkspace: React.FC<Props> = ({ profile, onNotify, userName = 'المستخدم الحالي' }) => {
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch('/api/ai/requests', { headers: { Accept: 'application/json' } });
        const body = await res.json().catch(() => null);
        if (live && res.ok && Array.isArray(body?.enabled)) setAiTypes(body.enabled.map(String));
      } catch {
        /* الهب لسه بيقوم — الزرار يفضل مخفي */
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const [templates, setTemplates] = useState<RequestTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [authority, setAuthority] = useState<AuthorityId>('family');
  const [query, setQuery] = useState('');
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [records, setRecords] = useState<RequestRecord[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  // المحرر: مفتوح في نفس الصفحة، وبياخد القالب أو السجل اللي اتفتح.
  const [editor, setEditor] = useState<{ template: RequestTemplate | null; recordId: string | null } | null>(null);
  const [title, setTitle] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [bodyHtml, setBodyHtml] = useState('');
  const [status, setStatus] = useState<RequestStatus>('draft');
  const [marginText, setMarginText] = useState('');
  /** إخفاء خانة الهامش (الصندوق ونصه مع بعض) — بيتحفظ مع الطلب. */
  const [marginHidden, setMarginHidden] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [copied, setCopied] = useState(false);
  // أنواع الطلبات اللي المكتب فعّل فيها الذكاء (إعداد لكل مكتب، ومفيش نوع
  // مفعّل افتراضيًا). زرار الذكاء بيظهر للنوع المفعّل بس.
  const [aiTypes, setAiTypes] = useState<string[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  /** بانل الخانات الجانبي: بيتطوى عشان الورقة تكبر على 1366×768. */
  const [showFields, setShowFields] = useState(false);
  /** معاينة قبل الطباعة: الورقة زي ما هتطلع + زرار طباعة وزرار رجوع. */
  const [preview, setPreview] = useState<{ printHtml: string; previewHtml: string; sliceHtml: string; title: string; height: number; pageCount: number; slice: number } | null>(null);

  const design: PleadingDesign = useMemo(() => loadDesign(), []);
  const deskRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.6);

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
      .catch((error: unknown) => {
        if (!alive) return;
        setLoadError(error instanceof Error ? error.message : 'تعذّر تحميل القوالب');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [reloadNonce]);

  /** سطح التحرير: Tiptap. الخانات بتولّد النص، وبعد أول تعديل يدوي النص
   *  بيبقى ملك المستخدم — مفيش إعادة توليد تفوّق على شغله. */
  const [userEdited, setUserEdited] = useState(false);
  const richEditor = useRequestEditor(bodyHtml, (html) => {
    setUserEdited(true);
    setBodyHtml(html);
  }, editor?.template?.id ?? 'blank');

  useEffect(() => {
    setRecords(sortForLog(listRequests()));
  }, []);

  // الخانات بتتعبّى في المحرر طول ما المستخدم ما عدّلش بنفسه.
  useEffect(() => {
    if (!richEditor || userEdited) return;
    const template = editor?.template;
    if (!template) return;
    const next = fillFields(templateToHtml(template.body), values);
    richEditor.commands.setContent(next || '<p></p>', { emitUpdate: false } as any);
    setBodyHtml(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, userEdited, richEditor, editor?.template?.id]);

  // مقاس الورقة على الشاشة: بتتصغّر على قد ما المكان متاح، والقيمة بتتحسب
  // من مقاس مساحة الورقة نفسها (مش من الشاشة) عشان تظبط على 1366×768.
  useEffect(() => {
    if (!editor) return;
    const desk = deskRef.current;
    const compute = () => {
      if (!desk) return;
      const width = desk.clientWidth - 8;
      const height = desk.clientHeight - 8;
      if (width <= 0 || height <= 0) return;
      // الورقة بتتعرض بمقاسها الحقيقي (595px) — مش بتتصغّر عشان تدخل في
      // المساحة. لو المساحة أصغر، الورقة بتتزحلق جوه الإطار.
      setScale(1);
    };
    compute();
    const observer = new ResizeObserver(compute);
    if (desk) observer.observe(desk);
    window.addEventListener('resize', compute);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', compute);
    };
  }, [editor, showFields]);

  useEffect(() => {
    setPageSize(PAGE_SIZE);
  }, [authority, query]);

  const counts = useMemo(() => authorityCounts(templates), [templates]);
  const searching = query.trim().length > 0;
  const visibleTemplates = useMemo(() => {
    const q = query.trim();
    const pool = q ? templates : templates.filter((template) => authorityOf(template) === authority);
    const matched = q ? pool.filter((t) => t.title.includes(q) || t.body.includes(q)) : pool;
    return matched.filter((t) => String(t?.id || '').trim() !== '');
  }, [templates, authority, query]);
  const shownTemplates = useMemo(() => visibleTemplates.slice(0, pageSize), [visibleTemplates, pageSize]);

  const freeTemplate = useMemo(() => templates.find((t) => t.id === 'OFF-026') ?? null, [templates]);

  const templateFields = editor?.template?.fields ?? [];
  /** القوالب متعددة الصفحات (OFF-023): نفس هيكل الطباعة. */
  const editorPages = editor?.template ? pagesFor(editor.template.id) : null;
  /** قاعدة محمد: الطلبات المقدمة للنيابة من غير خانة هامش خالص — لا محرر
   *  ولا معاينة ولا طباعة. مربوطة بالجهة (authorityOf) مش باسم القالب،
   *  والافتراضي (جهة غير متحددة) فيه هامش. */
  const marginAllowed = !(editor?.template && authorityOf(editor.template) === 'prosecution');
  const effectiveMargin = marginAllowed && !marginHidden ? marginText : '';
  const missingFields = templateFields.filter((field) => !(values[field.key] ?? '').trim());
  const filledHtml = useMemo(() => fillFields(bodyHtml, values), [bodyHtml, values]);
  const currentRecord = editor?.recordId ? records.find((record) => record.id === editor.recordId) : undefined;
  const profileHeader: RequestHeader | undefined = profile
    ? {
        officeName: profile.officeName || profile.name,
        capacity: profile.title,
        address: profile.address,
        phones: profile.phone,
      }
    : undefined;
  const headerForRecord = (record: RequestRecord): RequestHeader | undefined =>
    templates.find((template) => template.id === record.templateId)?.header ?? profileHeader;
  const officeHeader: RequestHeader | undefined = editor?.template?.header ?? (profile
    ? {
        officeName: profile.officeName || profile.name,
        capacity: profile.title,
        address: profile.address,
        phones: profile.phone,
      }
    : undefined);

  /**
   * صياغة متن الطلب بالذكاء — للنوع المفعّل بس (التفعيل من الإعدادات).
   * النص بيرجع لمتن الطلب، والمستخدم يعدّل بعده زي أي نص.
   */
  const handleAiDraftRequest = async () => {
    const template = editor?.template;
    if (!template) return;
    setAiBusy(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/requests/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          category: template.category,
          title: title || template.title,
          templateBody: fillFields(templateToHtml(template.body), values),
          values,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAiError(String(body?.message || body?.error || `تعذرت الصياغة (HTTP ${res.status}).`));
        return;
      }
      const text = String(body?.text || '').trim();
      if (!text) {
        setAiError('مفيش نص رجع من الذكاء. جرّب تاني.');
        return;
      }
      setBodyHtml(templateToHtml(text));
      setUserEdited(true);
      onNotify?.('اتكتب متن الطلب بالذكاء — راجعه قبل الطباعة.');
    } catch (err) {
      setAiError(`تعذرت الصياغة: ${String((err as Error)?.message || err)}`);
    } finally {
      setAiBusy(false);
    }
  };

  const openTemplate = (template: RequestTemplate) => {
    setUserEdited(false);
    setEditor({ template, recordId: null });
    setTitle(template.title);
    setValues({});
    setBodyHtml(templateToHtml(template.body));
    setStatus('draft');
    // نص الهامش: عنوان القالب (خانة قابلة للتعديل)، مش السطور الافتراضية.
    setMarginText(template.title);
    setMarginHidden(false);
    setShowVersions(false);
    setSaveError(null);
    setCopied(false);
  };

  const openBlank = () => {
    setUserEdited(false);
    if (freeTemplate) {
      openTemplate(freeTemplate);
      return;
    }
    setEditor({ template: null, recordId: null });
    setTitle('طلب حر');
    setValues({});
    setBodyHtml('');
    setStatus('draft');
    setMarginText('طلب حر');
    setMarginHidden(false);
    setShowVersions(false);
    setSaveError(null);
  };

  const openRecord = (record: RequestRecord) => {
    const template = templates.find((t) => t.id === record.templateId) ?? null;
    setUserEdited(true);
    setEditor({ template, recordId: record.id });
    setTitle(record.title);
    setValues(record.values ?? {});
    setBodyHtml(record.bodyHtml ?? templateToHtml(record.body));
    setStatus(record.status);
    setMarginText(record.margin ?? design.marginBox.fixedLines.join('\n'));
    setMarginHidden(Boolean(record.marginHidden));
    setShowVersions(false);
    setSaveError(null);
    setCopied(false);
  };

  const closeEditor = () => {
    setEditor(null);
    setSaveError(null);
  };

  const refreshRecords = () => setRecords(sortForLog(listRequests()));

  const handleSave = (next: RequestStatus = status) => {
    try {
      const saved = saveRequest({
        id: editor?.recordId ?? undefined,
        title: title.trim() || editor?.template?.title || 'طلب بدون عنوان',
        category: editor?.template?.category ?? currentRecord?.category ?? 'أخرى',
        body: htmlToPlain(filledHtml),
        bodyHtml: filledHtml,
        margin: marginText,
        marginHidden,
        values,
        templateId: editor?.template?.id ?? null,
        status: next,
        user: userName,
      });
      setEditor((current) => (current ? { ...current, recordId: saved.id } : current));
      setStatus(saved.status);
      refreshRecords();
      setSaveError(null);
      onNotify?.('اتحفظ في «طلباتي»');
    } catch (error) {
      setSaveError(
        error instanceof SaveFailedError
          ? 'تعذّر الحفظ على الجهاز — المساحة ممتلئة أو التخزين ممنوع.'
          : 'تعذّر الحفظ.',
      );
      onNotify?.('الحفظ ما تمّش');
    }
  };

  /** فتح معاينة الطباعة. الطباعة نفسها مش بتضرب غير من جوه المعاينة. */
  const printPaper = (
    paperBodyHtml: string,
    paperMargin: string,
    paperTitle: string,
    header?: RequestHeader,
    paged?: { templateId?: string | null; values?: Record<string, string>; fromEditor?: boolean },
  ) => {
    // قالب متعدد الصفحات (OFF-023): صفحات A4 صريحة، والطباعة تطلع 3 صفحات.
    const pagedPages = paged?.templateId ? pagesFor(paged.templateId) : null;
    if (pagedPages) {
      const html = buildPagedDocument(
        pagedPages.map((page, index) => pageInnerHtml(page, paged?.values ?? {}, { header, margin: paperMargin, first: index === 0 })),
        paperTitle,
      );
      setPreview({ printHtml: html, previewHtml: html, sliceHtml: html, title: paperTitle, height: 0, pageCount: pagedPages.length, slice: 0 });
      return;
    }
    // عدد صفحات المتن العادي: ارتفاع المحتوى ÷ ارتفاع محتوى الصفحة. الطباعة
    // نفسها بتسيبه يتدفق (المتصفح بيقسم الفقرة عند السطر)، والمعاينة بتعرض
    // نفس التقسيم شرائح بنفس المقاس — فالشاشة والمعاينة والطباعة متساويين.
    const flowSlices =
      paged?.fromEditor && richEditor
        ? Math.max(1, Math.ceil((richEditor.view.dom as HTMLElement).scrollHeight / PAGE_CONTENT_PX))
        : 0;
    const html = buildPaperDocument({
      header,
      margin: paperMargin,
      bodyHtml: paperBodyHtml,
      title: paperTitle,
    });
    // المعاينة بتحتاج هوامش الورقة (الطباعة بتاخدها من @page اللي مش بيتطبّق
    // جوه الإطار)، فالنسختين بنفس المحتوى: واحدة للطباعة وواحدة للعرض.
    const previewHtml = html.replace(
      '</head>',
      '<style>html,body{margin:0;padding:16mm 14mm;box-sizing:border-box;background:white;}</style></head>',
    );
    const sliceHtml = html
      .replace('@page { size: A4; margin: 10mm 14mm; }', '@page { size: A4; margin: 0; }')
      .replace('<body>', '<body style="margin:0;padding:0">');
    setPreview({ printHtml: html, previewHtml, sliceHtml, title: paperTitle, height: 0, pageCount: 0, slice: flowSlices });
  };

  const runPreviewPrint = async () => {
    if (!preview) return;
    await printHtmlDocument({ html: preview.printHtml, fileName: preview.title, title: preview.title, onNotify });
  };

  const handlePrint = () =>
    printPaper(filledHtml, effectiveMargin, title, officeHeader, { templateId: editor?.template?.id ?? null, values, fromEditor: true });

  const handleWord = () => {
    try {
      const header = officeHeader;
      // القوالب المتعددة (OFF-023): متن Word من نفس صفحات الشاشة، وبينها فواصل
      // صفحات — فالجداول تطلع جداول Word حقيقية مش نص. الترويسة وخانة الهامش
      // بيرسمهم ملف Word نفسه، فمش بنكررهم هنا.
      const wordBody = editorPages
        ? editorPages
            .map(
              (page, index) =>
                `${index > 0 ? '<div style="page-break-after: always"></div>' : ''}${pageInnerHtml(page, values, {
                  first: false,
                })}`,
            )
            .join('')
        : filledHtml;
      const bytes = buildPleadingDocx({
        bodyHtml: wordBody,
        letterhead: {
          officeTitle: header?.officeName ?? '',
          lawyerName: '',
          lawyerTitle: header?.capacity ?? '',
          officeSubtitleAr: header?.address ?? '',
          officePhone: header?.phones ?? '',
          lawyerAddress: header?.address ?? '',
          officeNameEn: '',
          officeSubtitleEn: '',
          showEnglishHeader: false,
          showWatermark: true,
        },
        marginTitle: title,
        marginLines: effectiveMargin ? marginText.split('\n') : [],
        hideMarginBox: !marginAllowed || marginHidden,
        // الترويسة على الصفحة الأولى بس — الباقي متن خالص.
        letterheadFirstPageOnly: true,
        design,
        logoPng: dataUriToBytes(APP_LOGO_DATA_URI),
        watermarkPng: dataUriToBytes(FORM_WATERMARK_DATA_URI),
        title,
        author: userName,
      });
      const safeName = (title || 'طلب').replace(/[\\/:*?"<>|]/g, '_');
      saveDocx(bytes, `${safeName}_${new Date().toISOString().split('T')[0]}.docx`);
      onNotify?.('اتنزّل ملف Word (.docx) بنفس التنسيق والترويسة');
    } catch {
      onNotify?.('تعذّر تنزيل ملف Word');
    }
  };

  const handleCopy = async () => {
    const ok = await copyToClipboard(htmlToPlain(filledHtml));
    setCopied(ok);
    onNotify?.(ok ? 'اتنسخ نص الطلب' : 'تعذّر النسخ');
    if (ok) window.setTimeout(() => setCopied(false), 2500);
  };

  const handleShare = async (text: string, name: string) => {
    const nav = navigator as Navigator & { share?: (data: { title?: string; text?: string }) => Promise<void> };
    if (typeof nav.share === 'function') {
      try {
        await nav.share({ title: name, text });
        return;
      } catch {
        return; // المستخدم قفل نافذة المشاركة — مفيش حاجة تتقال
      }
    }
    const ok = await copyToClipboard(text);
    onNotify?.(ok ? 'المشاركة مش متاحة على الكمبيوتر — النص اتنسخ بدلها' : 'المشاركة مش متاحة على الكمبيوتر');
  };

  const handleDelete = (id: string) => {
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      window.setTimeout(() => setConfirmDelete((current) => (current === id ? null : current)), 4000);
      return;
    }
    deleteRequest(id);
    setConfirmDelete(null);
    refreshRecords();
    if (editor?.recordId === id) setEditor((current) => (current ? { ...current, recordId: null } : current));
    onNotify?.('اتحذف من «طلباتي»');
  };

  const handlePin = (record: RequestRecord) => {
    try {
      setPinned(record.id, !record.pinned);
      refreshRecords();
      onNotify?.(record.pinned ? 'اتفك تثبيت الطلب' : 'اتثبّت ★ فوق السجل');
    } catch {
      onNotify?.('تعذّر تثبيت الطلب');
    }
  };

  const recordText = (record: RequestRecord) => record.body || htmlToPlain(record.bodyHtml ?? '');

  // ── معاينة الطباعة ──────────────────────────────────────────────────────
  const previewOverlay = preview ? (() => {
    const PAGE_PX = Math.round((PAPER_POINTS.a4.h / 72) * 96); // A4 = 842pt ≈ 1123px
    const pages = preview.pageCount > 0 ? preview.pageCount : preview.height > 0 ? Math.max(1, Math.ceil(preview.height / PAGE_PX)) : 1;
    // portal على body: صفحة الطلبات جوه حاوية فيها animation/zoom بتعمل
    // stacking context، فالشريط السفلي كان بيطلع فوق المعاينة.
    return createPortal(
      <div dir="rtl" data-rq-preview-overlay="1" className="fixed inset-0 z-[9999] bg-slate-950/85 backdrop-blur-sm flex flex-col">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-slate-900 border-b border-white/10">
          <div className="text-xs font-bold text-slate-100">معاينة قبل الطباعة — {preview.title}</div>
          <div className="text-[11px] text-slate-400" data-rq-pagecount="1">
            {(preview.slice || pages) > 1 ? `${preview.slice || pages} صفحات` : 'صفحة واحدة'}
          </div>
          <div className="ms-auto flex items-center gap-2">
            <button
              type="button"
              data-rq-preview-print="1"
              onClick={() => void runPreviewPrint()}
              className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-bold"
              style={{ background: 'var(--accent-primary)', color: 'var(--accent-contrast)' }}
            >
              <Printer className="w-3.5 h-3.5" /> طباعة
            </button>
            <button
              type="button"
              data-rq-preview-back="1"
              onClick={() => setPreview(null)}
              className="flex items-center gap-1 rounded-lg border border-white/20 px-3 py-1.5 text-[11px] font-bold text-slate-100 hover:bg-white/10"
            >
              <ArrowRight className="w-3.5 h-3.5" /> رجوع
            </button>
            <button
              type="button"
              data-rq-preview-close="1"
              onClick={() => setPreview(null)}
              className="rounded-lg border border-white/20 p-1.5 text-slate-200 hover:bg-white/10"
              aria-label="إغلاق المعاينة"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-4 flex flex-col items-center gap-3">
          {preview.slice > 0 &&
            Array.from({ length: preview.slice }, (_, index) => (
              <div
                key={index}
                data-rq-slice={index + 1}
                className="relative shrink-0 bg-white shadow-2xl"
                style={{ width: '794px', height: '1123px', padding: '37.8px 52.9px', boxSizing: 'border-box' }}
              >
                <div className="relative overflow-hidden" style={{ width: '688px', height: `${PAGE_CONTENT_PX}px` }}>
                  <iframe
                    title={`صفحة ${index + 1}`}
                    srcDoc={preview.sliceHtml}
                    onLoad={(event) => {
                      const doc = event.currentTarget.contentDocument;
                      if (!doc) return;
                      const measured = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight);
                      setPreview((current) => (current && Math.abs(current.height - measured) > 2 ? { ...current, height: measured } : current));
                    }}
                    style={{
                      position: 'absolute',
                      top: `${-index * PAGE_CONTENT_PX}px`,
                      left: 0,
                      width: '688px',
                      height: `${Math.max(preview.height || 0, PAGE_CONTENT_PX * preview.slice)}px`,
                      border: '0',
                      pointerEvents: 'none',
                    }}
                  />
                </div>
              </div>
            ))}
          <div className="flex justify-center" style={{ display: preview.slice > 0 ? 'none' : 'flex' }}>
          <div
            className="relative shadow-2xl"
            style={{
              width: '794px',
              minHeight: `${PAGE_PX}px`,
              background: preview.pageCount > 0 ? 'transparent' : '#fff', // color-gate-allow: ورقة الطلب (A4) أبيض ورق مش لون واجهة
              boxShadow: preview.pageCount > 0 ? 'none' : undefined,
            }}
          >
            <iframe
              title="معاينة الطلب"
              srcDoc={preview.previewHtml}
              onLoad={(event) => {
                const doc = event.currentTarget.contentDocument;
                if (!doc) return;
                const measured = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight);
                setPreview((current) => (current && Math.abs(current.height - measured) > 2 ? { ...current, height: measured } : current));
              }}
              style={{ display: 'block', width: '794px', height: preview.height > 0 ? `${preview.height}px` : `${PAGE_PX}px`, border: '0' }}
            />
            {/* خطوط فواصل الصفحات: الورقة اللي هتطلع من الطباعة */}
            {preview.pageCount === 0 && Array.from({ length: Math.max(0, pages - 1) }, (_, index) => (
              <div
                key={index}
                aria-hidden="true"
                style={{ position: 'absolute', right: 0, left: 0, top: `${(index + 1) * PAGE_PX}px`, borderTop: '1px dashed #94a3b8', pointerEvents: 'none' }} // color-gate-allow: خط فاصل صفحات الورقة (رمادي ورق)
              />
            ))}
          </div>
          </div>
        </div>
      </div>,
      document.body,
    );
  })() : null;

  // ── شاشة القايمة ────────────────────────────────────────────────────────
  if (!editor) {
    return (
      <div dir="rtl" className="flex flex-col gap-3 animate-fadeIn" data-requests-page="1">
        {previewOverlay}
        <div className="liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="text-sm font-bold text-slate-100">الطلبات</div>
            <div className="text-[11px] text-slate-400">اختر الجهة ثم القالب — والمحرر بيفتح في نفس الصفحة</div>
            <div className="ms-auto text-[11px] text-slate-400">
              {loading ? 'بنحمّل القوالب…' : `${templates.length} قالب`}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {AUTHORITIES.map((item) => {
              const Icon = AUTHORITY_ICONS[item.id];
              const active = !searching && authority === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-rq-authority={item.id}
                  title={item.hint}
                  onClick={() => {
                    setAuthority(item.id);
                    setQuery('');
                  }}
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'border-transparent'
                      : 'border-[color:var(--app-border)] text-slate-200 hover:bg-white/5'
                  }`}
                  style={active ? { background: 'var(--accent-primary)', color: 'var(--accent-contrast)' } : undefined}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  <span className={`text-[10px] tabular-nums ${active ? 'opacity-80' : 'text-slate-400'}`}>
                    {counts[item.id]}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              data-rq-free="1"
              onClick={openBlank}
              className="ms-auto flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition cursor-pointer"
              style={{ background: 'var(--accent-primary)', color: 'var(--accent-contrast)' }}
            >
              <PenLine className="w-3.5 h-3.5" />
              <span>كتابة طلب حر</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <div className="lg:col-span-8 flex flex-col gap-2">
            <div className="liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] px-3 py-2 flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute right-2 top-2.5 text-slate-400" />
                <input
                  data-rq-search="1"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="ابحث في كل القوالب (العنوان أو المتن)"
                  className="w-64 rounded-xl border border-[color:var(--app-border)] bg-slate-900/60 pr-7 pl-2 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div className="text-[11px] text-slate-400">
                {searching
                  ? 'بحث في كل الجهات'
                  : AUTHORITIES.find((item) => item.id === authority)?.hint ?? ''}
              </div>
              <div className="ms-auto text-[11px] font-bold text-slate-300" data-rq-count="1">
                بيبان {shownTemplates.length} من {visibleTemplates.length}
              </div>
            </div>

            {loading && (
              <div className="liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] p-8 text-center text-sm text-slate-300">
                <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" /> بنحمّل القوالب…
              </div>
            )}

            {loadError && (
              <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 text-rose-200 p-4 text-sm space-y-2">
                <div className="font-bold">تعذّر تحميل القوالب: {loadError}</div>
                <p className="text-[11px] leading-relaxed">
                  القوالب ملفات جوّه البرنامج — مش محتاجة إنترنت. جرّب «حاول تاني»، ولو الرسالة اتكررت ابعتها زي ما هي.
                </p>
                <button
                  type="button"
                  onClick={() => setReloadNonce((value) => value + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/50 bg-white/10 px-3 py-1.5 text-[11px] font-bold"
                >
                  <Loader2 className="w-3.5 h-3.5" /> حاول تاني
                </button>
              </div>
            )}

            {!loading && !loadError && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2" data-rq-list="1">
                {shownTemplates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    data-rq-template={template.id}
                    onClick={() => openTemplate(template)}
                    className="text-right liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] px-3 py-2 hover:shadow-md transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] px-2 py-0.5 rounded-full border border-[color:var(--app-border)] text-slate-300">
                        {template.category}
                      </span>
                      <FileText className="w-4 h-4 text-slate-400" />
                    </div>
                    <div className="mt-1.5 text-[13px] font-bold text-slate-100 leading-6">{template.title}</div>
                    <div className="mt-1 text-[10.5px] text-slate-400">
                      {template.fields.length} حقل · {template.origin === 'office-style' ? 'قالب المكتب' : 'من المكتبة'}
                    </div>
                  </button>
                ))}
                {shownTemplates.length === 0 && (
                  <div className="col-span-full text-center text-sm text-slate-400 py-8">مفيش قالب مطابق للبحث</div>
                )}
                {visibleTemplates.length > shownTemplates.length && (
                  <div className="col-span-full flex justify-center pt-1">
                    <button
                      type="button"
                      data-rq-more="1"
                      onClick={() => setPageSize((value) => value + PAGE_SIZE)}
                      className="px-4 py-2 rounded-xl text-xs font-bold border border-[color:var(--app-border)] text-slate-200 hover:bg-white/5"
                    >
                      المزيد — {visibleTemplates.length - shownTemplates.length} قالب كمان
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-4">
            <div className="liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] p-2.5 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Star className="w-3.5 h-3.5 text-[color:var(--accent-text)]" />
                <div className="text-xs font-bold text-slate-100">طلباتي</div>
                <div className="text-[10.5px] text-slate-400">سجل النواتج</div>
                <div className="ms-auto text-[10.5px] tabular-nums text-slate-400">{records.length}</div>
              </div>
              <div data-rq-log="1" className="flex flex-col gap-1.5 max-h-[440px] overflow-auto pe-0.5">
                {records.length === 0 && (
                  <div className="text-[11px] text-slate-400 py-6 text-center leading-6">
                    مفيش نواتج محفوظة بعد.
                    <br />
                    أي طلب تحفظه من المحرر بيظهر هنا.
                  </div>
                )}
                {records.map((record) => (
                  <div
                    key={record.id}
                    data-rq-record={record.id}
                    className="rounded-xl border border-[color:var(--app-border)] bg-slate-900/40 px-2 py-1.5"
                  >
                    <button type="button" onClick={() => openRecord(record)} className="w-full text-right cursor-pointer">
                      <div className="flex items-center gap-1 text-[12px] font-bold text-slate-100">
                        {record.pinned && <Star className="w-3 h-3 shrink-0 text-[color:var(--accent-text)]" />}
                        <span className="truncate">{record.title}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-400">
                        <span className={`px-1.5 rounded-full border ${statusChipClass(record.status)}`}>
                          {STATUS_LABELS[record.status]}
                        </span>
                        <span className="truncate">
                          {record.category} · {new Date(record.updatedAt).toLocaleString('ar-EG')}
                        </span>
                      </div>
                    </button>
                    <div className="mt-1 flex items-center gap-0.5">
                      <IconAction label="طباعة / PDF" testId="print" onClick={() => printPaper(record.bodyHtml ?? templateToHtml(record.body), record.margin ?? '', record.title, headerForRecord(record), { templateId: record.templateId, values: record.values ?? {} })}>
                        <Printer className="w-3.5 h-3.5" />
                      </IconAction>
                      <IconAction label="نسخ" testId="copy" onClick={() => copyToClipboard(recordText(record))}>
                        <Copy className="w-3.5 h-3.5" />
                      </IconAction>
                      <IconAction label="مشاركة" testId="share" onClick={() => handleShare(recordText(record), record.title)}>
                        <Share2 className="w-3.5 h-3.5" />
                      </IconAction>
                      <IconAction label={record.pinned ? 'فك التثبيت' : 'تثبيت ★'} testId="pin" active={Boolean(record.pinned)} onClick={() => handlePin(record)}>
                        <Star className="w-3.5 h-3.5" />
                      </IconAction>
                      <IconAction
                        label={confirmDelete === record.id ? 'اضغط تاني للتأكيد' : 'حذف'}
                        testId="delete"
                        danger
                        onClick={() => handleDelete(record.id)}
                      >
                        {confirmDelete === record.id ? <Check className="w-3.5 h-3.5 text-rose-400" /> : <Trash2 className="w-3.5 h-3.5" />}
                      </IconAction>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── المحرر (نفس الصفحة) ────────────────────────────────────────────────
  const recordForEditor = currentRecord;

  return (
    <div dir="rtl" className="flex flex-col gap-2 animate-fadeIn" data-requests-page="1" data-rq-editor="1">
      {previewOverlay}
      <div className="liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] px-2.5 py-1.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-rq-back="1"
          onClick={closeEditor}
          className="flex items-center gap-1 rounded-lg border border-[color:var(--app-border)] px-2 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/5"
        >
          <ArrowRight className="w-3.5 h-3.5" /> رجوع
        </button>
        <input
          data-rq-title="1"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-[color:var(--app-border)] bg-slate-900/60 px-2 py-1 text-xs font-bold text-slate-100"
        />
        {editor.template && (
          <span className="text-[10.5px] px-2 py-0.5 rounded-full border border-[color:var(--app-border)] text-slate-300">
            {editor.template.category}
          </span>
        )}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-rq-save="1"
            onClick={() => handleSave()}
            className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold"
            style={{ background: 'var(--accent-primary)', color: 'var(--accent-contrast)' }}
          >
            <Save className="w-3.5 h-3.5" /> حفظ
          </button>
          {editor.template && aiTypes.includes(editor.template.category) ? (
            <button
              type="button"
              data-rq-ai="1"
              onClick={() => void handleAiDraftRequest()}
              disabled={aiBusy}
              title="اكتب متن الطلب بالذكاء — النوع ده مفعّل من الإعدادات"
              className="flex items-center gap-1 rounded-lg border border-[color:var(--accent-border)] bg-white/5 px-2.5 py-1 text-[11px] font-bold text-[color:var(--accent-text)] disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" /> {aiBusy ? 'بيتكتب…' : 'اكتب بالذكاء'}
            </button>
          ) : null}
          <button
            type="button"
            data-rq-print="1"
            onClick={handlePrint}
            className="flex items-center gap-1 rounded-lg border border-[color:var(--app-border)] px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/5"
          >
            <Printer className="w-3.5 h-3.5" /> طباعة / PDF
          </button>
          <button
            type="button"
            data-rq-word="1"
            onClick={handleWord}
            className="flex items-center gap-1 rounded-lg border border-[color:var(--app-border)] px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/5"
          >
            <Download className="w-3.5 h-3.5" /> Word (.docx)
          </button>
          {marginAllowed && (
            <button
              type="button"
              data-rq-margin-toggle="1"
              aria-pressed={marginHidden}
              onClick={() => setMarginHidden((value) => !value)}
              title={marginHidden ? 'إظهار خانة الهامش ونصها' : 'إخفاء خانة الهامش ونصها'}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                marginHidden
                  ? 'border-[color:var(--accent-border)] text-[color:var(--accent-text)] bg-white/5'
                  : 'border-[color:var(--app-border)] text-slate-200 hover:bg-white/5'
              }`}
            >
              {marginHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              {marginHidden ? 'إظهار الهامش' : 'إخفاء الهامش'}
            </button>
          )}
          <button
            type="button"
            data-rq-copy="1"
            onClick={handleCopy}
            className="flex items-center gap-1 rounded-lg border border-[color:var(--app-border)] px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/5"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'اتنسخ' : 'نسخ'}
          </button>
          <button
            type="button"
            data-rq-toggle-fields="1"
            onClick={() => setShowFields((value) => !value)}
            className="flex items-center gap-1 rounded-lg border border-[color:var(--app-border)] px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/5"
          >
            <FileText className="w-3.5 h-3.5" /> {showFields ? 'تكبير الورقة' : 'إظهار الخانات'}
          </button>
          <button
            type="button"
            data-rq-share="1"
            onClick={() => handleShare(htmlToPlain(filledHtml), title)}
            className="flex items-center gap-1 rounded-lg border border-[color:var(--app-border)] px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/5"
          >
            <Share2 className="w-3.5 h-3.5" /> مشاركة
          </button>
        </div>
      </div>

      {/* شريط تنسيق Word بيطلع هنا فوق الورقة، مش فوق النص */}
      <div id={WORD_TOOLBAR_SLOT_ID} data-rq-toolbar-slot="1" className="shrink-0 rounded-xl border border-[color:var(--app-border)] bg-slate-900/60 px-2 py-1">
        {!editorPages && <RequestToolbar editor={richEditor} />}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
        <div
          className={`${showFields ? 'lg:col-span-4' : 'hidden'} liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] p-2.5 flex flex-col gap-2`}
          style={{ height: 'calc(100vh - 306px)', minHeight: '360px' }}
        >
          <div className="flex items-center gap-2">
            <div className="text-xs font-bold text-slate-100">خانات القالب</div>
            <div className="text-[10.5px] text-slate-400">({templateFields.length})</div>
            <div className="ms-auto text-[10.5px] font-bold text-slate-400">
              {missingFields.length > 0 ? `ناقص ${missingFields.length}` : templateFields.length > 0 ? 'مكتمل' : 'مفيش خانات'}
            </div>
          </div>
          <div data-rq-fields="1" className="flex-1 overflow-auto flex flex-col gap-1.5 pe-1">
            {templateFields.map((field) => (
              <label key={field.key} className="text-[11px] text-slate-300">
                <span className="block mb-0.5 font-semibold text-slate-200">{field.label}</span>
                <input
                  data-rq-field={field.key}
                  value={values[field.key] ?? ''}
                  onChange={(event) => setValues((previous) => ({ ...previous, [field.key]: event.target.value }))}
                  className="w-full rounded-lg border border-[color:var(--app-border)] bg-slate-900/60 px-2 py-1 text-xs text-slate-100"
                />
              </label>
            ))}
            {templateFields.length === 0 && (
              <div className="text-[11px] text-slate-400 leading-6">
                القالب ده مفيش فيه خانات — اكتب المتن على الورقة على الشمال.
              </div>
            )}
          </div>
          <label className="text-[11px] text-slate-300">
            <span className="block mb-0.5 font-semibold text-slate-200">نص الهامش (خانة الشمال)</span>
            <textarea
              data-rq-margin="1"
              value={marginText}
              onChange={(event) => setMarginText(event.target.value)}
              rows={3}
              className="w-full rounded-lg border border-[color:var(--app-border)] bg-slate-900/60 px-2 py-1 text-[11px] text-slate-100"
            />
          </label>
          <div className="flex flex-wrap items-center gap-1">
            {STATUS_ORDER.map((item) => (
              <button
                key={item}
                type="button"
                data-rq-status={item}
                onClick={() => {
                  setStatus(item);
                  handleSave(item);
                }}
                className={`px-2 py-1 rounded-lg border text-[10.5px] font-bold ${statusChipClass(item)} ${
                  status === item ? 'ring-1 ring-[color:var(--accent-border)]' : ''
                }`}
              >
                {STATUS_LABELS[item]}
              </button>
            ))}
            {recordForEditor && (
              <button
                type="button"
                data-rq-versions="1"
                onClick={() => setShowVersions((value) => !value)}
                className="ms-auto flex items-center gap-1 rounded-lg border border-[color:var(--app-border)] px-2 py-1 text-[10.5px] font-bold text-slate-200"
              >
                <History className="w-3 h-3" /> الإصدارات ({recordForEditor.versions.length})
              </button>
            )}
          </div>
          {showVersions && recordForEditor && (
            <div data-rq-versionlist="1" className="max-h-28 overflow-auto border-t border-[color:var(--app-border)] pt-1 flex flex-col gap-0.5">
              {[...recordForEditor.versions].reverse().map((version) => (
                <button
                  key={version.at}
                  type="button"
                  onClick={() => {
                    const restored = editor.recordId ? restoreVersion(editor.recordId, version.at, userName) : null;
                    if (restored) {
                      setBodyHtml(restored.bodyHtml ?? templateToHtml(restored.body));
                      setValues(restored.values ?? {});
                      setTitle(restored.title);
                      refreshRecords();
                      onNotify?.('اترجّع الإصدار كنسخة جديدة');
                    }
                  }}
                  className="text-right text-[10.5px] px-1.5 py-1 rounded-md text-slate-300 hover:bg-white/5"
                >
                  {new Date(version.at).toLocaleString('ar-EG')} — {version.by}
                </button>
              ))}
            </div>
          )}
          {aiError && (
            <div data-rq-ai-error="1" className="rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 px-2 py-1 text-[10.5px]">
              {aiError}
            </div>
          )}
          {saveError && (
            <div data-rq-saveerror="1" className="rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-200 px-2 py-1 text-[10.5px]">
              {saveError}
            </div>
          )}
        </div>

        <div className={showFields ? 'lg:col-span-8' : 'lg:col-span-12'}>
          <WordCanvas
            deskRef={deskRef}
            editor={richEditor}
            header={officeHeader}
            marginText={marginText}
            showMarginBox={Boolean(design.marginBox.show && marginAllowed && !marginHidden)}
            pages={editorPages}
            values={values}
            watermarkSrc={FORM_WATERMARK_DATA_URI}
          />
        </div>
      </div>
    </div>
  );
};

export default RequestsWorkspace;
