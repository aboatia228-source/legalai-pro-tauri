/**
 * كتب المكتبة المرجعية من الواجهة.
 *
 * الكتب مش مدمجة في الجهاز زي مكتبة الدفوع: فهرسها (15 ميجا) قاعد على جهاز المكتب،
 * والبحث فيه بيتم هناك. الشاشة هنا بتسأل الهب عن فهرس الكتب وعن الصفحة اللي تتفتح،
 * ولو الهب مش متاح (جهاز مش مربوط، أو نسخة تجريبية) القسم بيختفي وما بيكسرش الشاشة.
 */

export interface LibraryBook {
  key: string;
  title: string;
  branch: string;
  /** آخر رقم صفحة في ملف الكتاب. */
  pages: number;
  /** صفحات النص المفهرسة. */
  indexedPages: number;
  /** أول صفحة مفهرسة — بنفتح الكتاب عليها. */
  firstPage: number;
  articles: number;
  parts: number;
  weakPages: number;
  weakPercent: number;
  /** أغلب صفحات الكتاب ضعيفة OCR (الكتاب الذهبي). */
  weakOcr: boolean;
}

export interface BookPage {
  id: string;
  title: string;
  citation: string;
  page: number;
  part: string;
  text: string;
  confidence: number;
  ocrWeak: boolean;
}

async function postJson<T>(path: string, payload: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const raw = await response.text().catch(() => '');
  let data: any = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new Error(String(data?.message || data?.error || `HTTP ${response.status}`));
  }
  return data as T;
}

/** فهرس الكتب اللي دخلت الموسوعة. بيرجع [] لو الهب مش متاح — مش استثناء. */
export async function fetchLibraryBooks(): Promise<LibraryBook[]> {
  try {
    const data = await postJson<{ books?: LibraryBook[] }>('/api/assistant/books', {});
    return Array.isArray(data?.books) ? data.books : [];
  } catch {
    return [];
  }
}

/** صفحة كتاب بمعرّفها: bk:<مفتاح الكتاب>:<رقم الصفحة>. */
export async function fetchBookPage(bookKey: string, page: number): Promise<BookPage | null> {
  const id = `bk:${bookKey}:${Math.max(1, Math.round(Number(page) || 1))}`;
  try {
    const data = await postJson<{ document?: any }>('/api/assistant/document', { id });
    const doc = data?.document;
    if (!doc || typeof doc.text !== 'string') return null;
    return {
      id,
      title: String(doc.lawTitle || doc.title || ''),
      citation: String(doc.citation || ''),
      page: Number(doc.page || 0),
      part: String(doc.part || ''),
      text: doc.text,
      confidence: Number(doc.confidence ?? 0),
      ocrWeak: Boolean(doc.ocrWeak),
    };
  } catch {
    return null;
  }
}
