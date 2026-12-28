/** إعدادات مستند الاستوديو: بتتحفظ مع المستند نفسه في مخزن محلي واحد.
 *
 * المفتاح هو نسخة المستند (عنوانه + رقم القضية + سنتها + المدعي)، فكل مستند
 * بيرجع بنفس شكله لما يتفتح تاني: الهامش مخفي ولا ظاهر، ونص الهامش اللي
 * عدّله المستخدم، وتنسيق المتن اللي كتبه في محرر الورد.
 */

export interface StudioDocSettings {
  /** المستخدم خبّى خانة الهامش (الصندوق ونصه). */
  marginHidden?: boolean;
  /** نص الهامش بعد تعديل المستخدم — سطر لكل سطر. */
  marginOverride?: string;
  /** متن المستند المنسّق (HTML من محرر الورد). */
  richBodyHtml?: string;
  updatedAt?: string;
}

const KEY = 'pro_studio_doc_settings_v1';
const LIMIT = 200;

type Store = Record<string, StudioDocSettings>;

function read(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

export function loadDocSettings(signature: string): StudioDocSettings | null {
  if (!signature) return null;
  return read()[signature] ?? null;
}

/** بيرجّع false لو الكتابة فشلت (مساحة ممتلئة) — الشاشة تقول الحقيقة. */
export function saveDocSettings(signature: string, settings: StudioDocSettings): boolean {
  if (!signature) return false;
  const store = read();
  store[signature] = { ...settings, updatedAt: new Date().toISOString() };
  // نحتفظ بأحدث LIMIT مستند — التخزين المحلي محدود.
  const entries = Object.entries(store).sort(
    (a, b) => (b[1].updatedAt ?? '').localeCompare(a[1].updatedAt ?? ''),
  );
  const trimmed: Store = {};
  for (const [key, value] of entries.slice(0, LIMIT)) trimmed[key] = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}
