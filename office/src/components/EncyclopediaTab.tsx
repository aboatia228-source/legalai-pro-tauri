import { UI } from '../lib/uiText';
import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronRight, Library, Search, Sparkles, AlertTriangle } from 'lucide-react';
import { CaseItem, ExecutionItem, LawyerProfile } from '../types';
import { JudicialCategory } from './JudicialAIStudio';
import { getDocument, listDocuments, searchInLibrary, libraryCounts } from '../lib/judicial/libraryCorpus';
import { isDemoMode } from '../demo/demoMode';
import { fetchBookPage, fetchLibraryBooks } from '../lib/judicial/booksClient';
import type { BookPage, LibraryBook } from '../lib/judicial/booksClient';
import type { LibraryDoc } from '../lib/judicial/libraryCorpus';

interface Props {
  basePath: string;
  clientsBasePath?: string;
  profile?: LawyerProfile;
  onNavigateSettings: () => void;
  onOpenFolder: (path: string, title: string) => void;
  onOpenAddNoticeModal?: () => void;
  onNavigateNotices?: () => void;
  onNavigateCases?: () => void;
  onNavigateClients?: () => void;
  onAddCase?: (newCase: Partial<CaseItem>) => void;
  onAddNotice?: (newNotice: Partial<ExecutionItem>) => void;
  onNotify?: (msg: string) => void;
  onOpenAIStudio?: (category?: JudicialCategory, draftTitle?: string) => void;
  /** مرجع جاي من رد المستشار: بنفتح الموسوعة على نتيجة البحث عنه على طول. */
  initialQuery?: string;
}

interface LibraryDef {
  id: string;
  title: string;
  desc: string;
  branches: string[];
  needsMapping?: boolean;
  note?: string;
  links?: Array<{ label: string; url: string }>;
}

const LIBRARIES: LibraryDef[] = [
  { id: 'civil', title: 'المدني', desc: 'عرائض ودفوع ومذكرات وعقود الفرع المدني.', branches: ['civil'] },
  { id: 'criminal', title: 'الجنائي', desc: 'عرائض ودفوع ومذكرات الفرع الجنائي.', branches: ['criminal'] },
  { id: 'property', title: 'العقاري', desc: 'مستندات الفرع العقاري.', branches: ['property'] },
  { id: 'personal_status', title: 'الأحوال الشخصية', desc: 'عرائض ودفوع الأحوال الشخصية.', branches: ['personal_status'] },
  { id: 'administrative', title: 'الإداري', desc: 'مستندات الفرع الإداري.', branches: ['administrative'] },
  { id: 'commercial', title: 'التجاري والشركات', desc: 'عقود وعرائض الشركات والتجارة.', branches: ['companies_commercial'] },
  { id: 'labour', title: 'العمالي', desc: 'مستندات الفرع العمالي.', branches: ['labour'] },
  { id: 'cassation', title: 'أحكام محكمة النقض', desc: 'مبادئ دوائر النقض.', branches: [], needsMapping: true, note: 'أحكام النقض مش جوه التطبيق؛ بتتفتح من مصدرها الرسمي على النت، وباقي المكتبة شغالة من غير شبكة.' },
];

const KIND_FILTERS = [
  { id: '', label: 'الكل' },
  { id: 'pleading', label: 'صيغ' },
  { id: 'defence', label: 'دفوع' },
  { id: 'memo', label: 'مذكرات' },
  { id: 'contract', label: 'عقود' },
];

const PAGE = 30;
const BRANCH_LABELS: Record<string, string> = {
  civil: 'مدني', criminal: 'جنائي', property: 'عقاري', personal_status: 'أحوال',
  administrative: 'إداري', companies_commercial: 'تجاري', labour: 'عمالي', unclassified: 'غير مصنف',
  // فروع كتب المكتبة المرجعية
  practice: 'المحاماة', international: 'دولي', contracts: 'عقود',
};

export const EncyclopediaTab: React.FC<Props> = ({ onOpenAIStudio, initialQuery,
}) => {
  const [libraryId, setLibraryId] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const [docs, setDocs] = useState<LibraryDoc[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<LibraryDoc & { score: number; snippet: string }>>([]);
  const [doc, setDoc] = useState<LibraryDoc | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  // كتب المكتبة المرجعية: الفهرس على جهاز المكتب، والقسم بيختفي لو الهب مش متاح.
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [book, setBook] = useState<LibraryBook | null>(null);
  const [bookPage, setBookPage] = useState<BookPage | null>(null);
  const [bookPageError, setBookPageError] = useState<string | null>(null);
  const [bookLoading, setBookLoading] = useState(false);
  const [pageInput, setPageInput] = useState('');

  const library = libraryId ? LIBRARIES.find((l) => l.id === libraryId) : undefined;

  useEffect(() => {
    void fetchLibraryBooks().then(setBooks);
    libraryCounts().then(setCounts).catch(() => setError('ملف المكتبة مش متاح على الجهاز.'));
    if (isDemoMode()) {
      const wanted = new URLSearchParams(window.location.search).get('library');
      const lib = wanted ? LIBRARIES.find((l) => l.id === wanted) : undefined;
      if (lib) void openLibrary(lib);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // مرجع من المستشار → بحث فوري في الموسوعة كلها، والمستخدم يشوف المادة بنفسه.
  useEffect(() => {
    const text = String(initialQuery || '').trim();
    if (text.length < 3) return;
    let cancelled = false;
    setQuery(text); setLibraryId(null); setDoc(null);
    (async () => {
      setLoading(true); setError(null);
      try {
        const hits = await searchInLibrary(text, { branches: [], kinds: [], limit: 25 });
        if (!cancelled) { setResults(hits); if (!hits.length) setError('مفيش مستند فيه الكلمة دي.'); }
      } catch {
        if (!cancelled) setError('ملف المكتبة مش متاح على الجهاز.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [initialQuery]);

  const countFor = useMemo(() => (lib: LibraryDef) => {
    if (lib.needsMapping) return null;
    return Object.entries(counts)
      .filter(([key]) => lib.branches.includes(key.split('|')[1]))
      .reduce((sum: number, [, value]) => sum + Number(value), 0);
  }, [counts]);

  const openLibrary = async (lib: LibraryDef) => {
    setLibraryId(lib.id); setDocs([]); setTotal(0); setKind(''); setQuery(''); setResults([]); setDoc(null); setError(null);
    if (lib.needsMapping) return;
    setLoading(true);
    try {
      const page = await listDocuments({ branches: lib.branches, offset: 0, limit: PAGE });
      setDocs(page.documents); setTotal(page.total);
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const applyKind = async (lib: LibraryDef, nextKind: string) => {
    setKind(nextKind); setResults([]); setLoading(true); setError(null);
    try {
      const page = await listDocuments({ branches: lib.branches, kinds: nextKind ? [nextKind] : [], offset: 0, limit: PAGE });
      setDocs(page.documents); setTotal(page.total);
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const loadMore = async (lib: LibraryDef) => {
    setLoading(true);
    try {
      const page = await listDocuments({ branches: lib.branches, kinds: kind ? [kind] : [], offset: docs.length, limit: PAGE });
      setDocs((prev) => [...prev, ...page.documents]); setTotal(page.total);
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const runSearch = async (scope: LibraryDef | undefined) => {
    const text = query.trim();
    if (text.length < 3) return;
    setLoading(true); setError(null);
    try {
      const hits = await searchInLibrary(text, {
        branches: scope ? scope.branches : [],
        kinds: scope && kind ? [kind] : [],
        limit: 25,
      });
      setResults(hits);
      if (!hits.length) setError('مفيش مستند فيه الكلمة دي.');
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const openDoc = async (id: string) => {
    setLoading(true);
    try {
      const found = await getDocument(id);
      if (found) setDoc(found);
    } finally { setLoading(false); }
  };

  const openBookPage = async (target: LibraryBook, page: number) => {
    setBookLoading(true); setBookPageError(null);
    try {
      const found = await fetchBookPage(target.key, page);
      if (found) {
        setBookPage(found);
        setPageInput(String(found.page));
      } else {
        setBookPage(null);
        setBookPageError(`الصفحة ${page} مش في نسخة الكتاب دي (مقدمة أو صفحة أقصر من نص). جرّب رقم قريب.`);
      }
    } finally {
      setBookLoading(false);
    }
  };

  const openBook = (target: LibraryBook) => {
    setBook(target); setBookPage(null); setBookPageError(null); setPageInput('');
    void openBookPage(target, target.firstPage || 1);
  };

  const resultRow = (row: LibraryDoc & { snippet?: string }) => (
    <button key={row.id} onClick={() => void openDoc(row.id)}
            className="w-full text-right rounded-xl border border-slate-200 dark:border-white/10 p-3 cursor-pointer hover:border-[color:var(--accent-border)]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 line-clamp-1">{row.citation || row.lawTitle}</span>
        <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">{BRANCH_LABELS[row.branch] || row.branch}</span>
      </div>
      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-6 line-clamp-3">{row.snippet || row.text.slice(0, 160)}</div>
    </button>
  );

  // ---------- book reader (كتب المكتبة) ----------
  if (book) {
    const currentPage = bookPage?.page || book.firstPage || 1;
    return (
      <div className="min-h-full flex flex-col p-4 sm:p-5 liquid-glass liquid-glass-card app-card rounded-2xl gap-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => { setBook(null); setBookPage(null); setBookPageError(null); }}
                  className="flex items-center gap-1 text-xs font-bold text-[var(--accent-text)] cursor-pointer">
            <ChevronRight className="w-4 h-4" /> الكتب
          </button>
          <h3 className="text-sm font-black text-slate-800 dark:text-slate-100 text-left">{book.title}</h3>
        </div>

        {book.weakOcr && (
          <div className="flex items-start gap-2 rounded-xl border border-[color:var(--accent-border)] bg-[var(--accent-bg-subtle)] p-3 text-[11px] leading-6 text-slate-700 dark:text-slate-200">
            <AlertTriangle className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <span>
              نسخة OCR ضعيفة: {book.weakPages} صفحة من {book.indexedPages} اتقرت بثقة أقل من 60، وممكن يكون النص مشوّه.
              راجع أصل الكتاب قبل الاعتماد على أي صفحة منها.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => void openBookPage(book, currentPage - 1)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">السابق</button>
          <input value={pageInput} onChange={(e) => setPageInput(e.target.value)}
                 onKeyDown={(e) => { if (e.key === 'Enter') void openBookPage(book, Number(pageInput) || currentPage); }}
                 placeholder={String(currentPage)} inputMode="numeric"
                 className="w-20 rounded-lg border border-slate-200 dark:border-white/10 bg-white/70 dark:bg-white/5 px-2 py-1.5 text-[11px] text-slate-800 dark:text-slate-100 text-center" />
          <button onClick={() => void openBookPage(book, Number(pageInput) || currentPage)}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--app-on-primary,#ffffff)] text-[11px] font-black cursor-pointer">اذهب</button>
          <button onClick={() => void openBookPage(book, currentPage + 1)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">التالي</button>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 mr-auto">
            صفحة {currentPage} من {book.pages} · {book.indexedPages} صفحة مفهرسة
          </span>
        </div>

        {bookPageError && (
          <div className="flex items-start gap-2 rounded-xl border border-[color:var(--accent-border)] bg-[var(--accent-bg-subtle)] p-3 text-[11px] text-slate-700 dark:text-slate-200">
            <AlertTriangle className="w-4 h-4 text-[var(--accent-text)] shrink-0" /><span>{bookPageError}</span>
          </div>
        )}

        {bookLoading && <p className="text-[11px] text-slate-500 dark:text-slate-400">جاري التحميل…</p>}

        {bookPage && (
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
                «{book.title}» — ص {bookPage.page}
              </span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-md border shrink-0 ${
                bookPage.confidence < 60
                  ? 'border-[color:var(--chip-wait-ink)] text-[var(--chip-wait-ink)]'
                  : 'border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400'
              }`}>
                ثقة OCR {bookPage.confidence}%{bookPage.confidence < 60 ? ' — صفحة ضعيفة' : ''}
              </span>
            </div>
            {bookPage.part && <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{bookPage.part}</p>}
            <p className="text-[13px] leading-7 whitespace-pre-wrap mt-2 text-slate-800 dark:text-slate-200">{bookPage.text}</p>
          </div>
        )}
      </div>
    );
  }

  // ---------- reader ----------
  if (doc) {
    return (
      <div className="min-h-full flex flex-col p-4 sm:p-5 liquid-glass liquid-glass-card app-card rounded-2xl gap-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <button onClick={() => setDoc(null)} className="self-start flex items-center gap-1 text-xs font-bold text-[var(--accent-text)] cursor-pointer">
          <ChevronRight className="w-4 h-4" /> رجوع
        </button>
        <h3 className="text-sm font-black text-slate-800 dark:text-slate-100">{doc.citation || doc.lawTitle}</h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{BRANCH_LABELS[doc.branch] || doc.branch} · {doc.kind}</p>
        <p className="text-[13px] leading-7 whitespace-pre-wrap text-slate-800 dark:text-slate-200">{doc.text}</p>
        {doc.source && (
          <span className="text-[10px] text-slate-400 dark:text-slate-500 break-all">{doc.source}</span>
        )}
      </div>
    );
  }

  // ---------- branch view ----------
  if (library) {
    return (
      <div className="min-h-full flex flex-col p-4 sm:p-5 liquid-glass liquid-glass-card app-card rounded-2xl gap-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => { setLibraryId(null); setResults([]); setQuery(''); setError(null); }}
                  className="flex items-center gap-1 text-xs font-bold text-[var(--accent-text)] cursor-pointer">
            <ChevronRight className="w-4 h-4" /> المكتبات
          </button>
          <h3 className="text-sm font-black text-slate-800 dark:text-slate-100">{library.title}</h3>
        </div>

        {library.needsMapping ? (
          <div className="rounded-xl border border-[color:var(--accent-border)] bg-[var(--accent-bg-subtle)] p-4 text-xs leading-7 text-slate-700 dark:text-slate-200">{library.note}</div>
        ) : (
          <>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)}
                       onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(library); }}
                       placeholder={`ابحث داخل ${library.title}…`}
                       className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white/70 dark:bg-white/5 pr-9 pl-3 py-2 text-xs text-slate-800 dark:text-slate-100" />
              </div>
              <button onClick={() => void runSearch(library)} className="px-3 rounded-xl bg-[var(--accent-primary)] text-[var(--app-on-primary,#ffffff)] text-xs font-black cursor-pointer">بحث</button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {KIND_FILTERS.map((filter) => (
                <button key={filter.id || 'all'} onClick={() => void applyKind(library, filter.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          kind === filter.id ? 'bg-[var(--accent-primary)] text-[var(--app-on-primary,#ffffff)] border-[color:var(--accent-border)]' : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                        }`}>{filter.label}</button>
              ))}
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-[color:var(--accent-border)] bg-[var(--accent-bg-subtle)] p-3 text-[11px] text-slate-700 dark:text-slate-200">
                <AlertTriangle className="w-4 h-4 text-[var(--accent-text)] shrink-0" /><span>{error}</span>
              </div>
            )}

            <div className="space-y-2">
              {(results.length ? results : docs).map(resultRow)}
            </div>

            {loading && <p className="text-[11px] text-slate-500 dark:text-slate-400">جاري التحميل…</p>}
            {!loading && !results.length && docs.length < total && (
              <button onClick={() => void loadMore(library)}
                      className="w-full rounded-xl border border-[color:var(--accent-border)] text-[var(--accent-text)] text-[11px] font-bold py-2 cursor-pointer">
                المزيد ({docs.length} من {total})
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  // ---------- libraries + global search ----------
  return (
    <div className="min-h-full flex flex-col">
      <div className="p-4 sm:p-5 liquid-glass liquid-glass-card app-card rounded-2xl gap-4 border border-slate-200/70 dark:border-white/10 shadow-xl min-h-full flex flex-col">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-[var(--accent-text)]" />
              <span>المكتبة القانونية</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              المستندات جوه التطبيق. افتح، اقرأ، وابحث من غير شبكة.
            </p>
          </div>
          <button onClick={() => onOpenAIStudio?.('civil', UI.t17)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--accent-primary)] text-[var(--app-on-primary,#ffffff)] text-xs font-black shadow-md cursor-pointer active:scale-95 self-start">
            <Sparkles className="w-4 h-4" /><span>صياغة عريضة (AI)</span>
          </button>
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(undefined); }}
                   placeholder="ابحث في كل المكتبة…"
                   className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white/70 dark:bg-white/5 pr-9 pl-3 py-2 text-xs text-slate-800 dark:text-slate-100" />
          </div>
          <button onClick={() => void runSearch(undefined)} className="px-3 rounded-xl bg-[var(--accent-primary)] text-[var(--app-on-primary,#ffffff)] text-xs font-black cursor-pointer">بحث</button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-[color:var(--accent-border)] bg-[var(--accent-bg-subtle)] p-3 text-[11px] text-slate-700 dark:text-slate-200">
            <AlertTriangle className="w-4 h-4 text-[var(--accent-text)] shrink-0" /><span>{error}</span>
          </div>
        )}

        {results.length > 0 ? (
          <div className="space-y-2">{results.map(resultRow)}</div>
        ) : (
          <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 content-start">
            {LIBRARIES.map((lib) => {
              const count = countFor(lib);
              return (
                <button key={lib.id} onClick={() => void openLibrary(lib)}
                        className="text-right p-3.5 rounded-xl border border-slate-200/70 dark:border-white/10 liquid-glass hover:border-[color:var(--accent-border)] transition-all cursor-pointer flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                      <Library className="w-4 h-4 text-[var(--accent-text)] shrink-0" />{lib.title}
                    </h4>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                      {lib.needsMapping ? 'روابط' : count === null ? '' : `${count} مستند`}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">{lib.desc}</p>
                </button>
              );
            })}
          </div>

          {books.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4 text-[var(--accent-text)]" /> كتب المكتبة
                </h4>
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  {books.length} كتب · {books.reduce((sum, item) => sum + item.indexedPages, 0)} صفحة مقروءة
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 content-start">
                {books.map((item) => (
                  <button key={item.key} onClick={() => openBook(item)}
                          className="text-right p-3.5 rounded-xl border border-slate-200/70 dark:border-white/10 liquid-glass hover:border-[color:var(--accent-border)] transition-all cursor-pointer flex flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h5 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-100 line-clamp-2">{item.title}</h5>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">{item.indexedPages} صفحة</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        {BRANCH_LABELS[item.branch] || item.branch} · {item.parts} باب
                      </span>
                      {item.weakOcr && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md border border-[color:var(--chip-wait-ink)] text-[var(--chip-wait-ink)]">
                          نسخة OCR ضعيفة
                        </span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
          </div>
        )}
      </div>
    </div>
  );
};

export default EncyclopediaTab;
