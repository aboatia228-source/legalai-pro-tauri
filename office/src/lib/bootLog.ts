/**
 * سطر واحد لكل مرحلة في الإقلاع — بيتجمع في boot.log عشان نقيس الأربع دقايق.
 *
 * كل سطر بيحمل وقتين: من أول ما الـwebview بدأ (navigationStart) ومن أول ما
 * السكربت اشتغل. الفرق بينهم هو الوقت اللي ضاع قبل ما أي كود بتاعنا يشتغل،
 * وده كان أعمى علينا في كل قياس قبل كده.
 */
const BOOT_T0 = Date.now();
/** أول لحظة السكربت اشتغل، بالنسبة لبداية تحميل الصفحة (ms). */
const SCRIPT_START_NAV = typeof performance !== 'undefined' && performance.now ? performance.now() : 0;

const LINES: string[] = [];
const MAX_LINES = 200;

function elapsedSinceNav(): number {
  try {
    return typeof performance !== 'undefined' && performance.now ? Math.round(performance.now()) : 0;
  } catch {
    return 0;
  }
}

export function bootLog(message: string): void {
  const sinceLoad = Date.now() - BOOT_T0;
  const sinceNav = elapsedSinceNav();
  const line = `[boot] ${message} +${sinceLoad}ms (nav +${sinceNav}ms)`;
  try {
    LINES.push(line);
    if (LINES.length > MAX_LINES) LINES.splice(0, LINES.length - MAX_LINES);
    console.log(line);
  } catch {
    /* ignore */
  }
}

/** كل سطور الإقلاع اللي اتسجلت في الجلسة دي، الأقدم الأول. */
export function bootTraceLines(): string[] {
  return LINES.slice();
}

/** نص واحد ينسخه المستخدم ويبعته. */
export function bootTraceText(): string {
  const header = `boot trace — webview→first script ${Math.round(SCRIPT_START_NAV)}ms`;
  return [header, ...LINES].join('\n');
}

const PERSIST_KEY = 'pro_boot_trace_last';

/**
 * آخر تتبع إقلاع بيتحفظ على الجهاز، عشان لو التطبيق قفل أو وقع قبل ما حد
 * يقراه، يبقى موجود في الفتحة اللي بعدها على شاشة الربط.
 */
export function persistBootTrace(): void {
  try {
    const storage = typeof window !== 'undefined' ? window.localStorage : null;
    if (!storage) return;
    storage.setItem(PERSIST_KEY, bootTraceText());
  } catch {
    /* التتبع مالوش لازمة لو التخزين مش متاح */
  }
}

export function lastPersistedBootTrace(): string {
  try {
    const storage = typeof window !== 'undefined' ? window.localStorage : null;
    return storage ? String(storage.getItem(PERSIST_KEY) || '') : '';
  } catch {
    return '';
  }
}
