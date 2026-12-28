/**
 * قاعدة: حفظ القضية ما بيستناش تنظيم المجلدات.
 *
 * اللي حصل فعلًا (٢٨ ديسمبر): على الأندرويد الصفحة متخدمة من التطبيق نفسه
 * على http (androidScheme=http)، فشرط `protocol.startsWith('http')` كان
 * بيتحقق، والـfetch على /api/ensure-client-case-folder بيروح لسيرفر مش
 * موجود — والنداء ما بيرجعش أبدًا. CaseModal كان بيعمل await للخطوة دي قبل
 * onSave، فالزرار كان بيفضل «جارٍ تنظيم المجلدات...» والقضية ما بتتحفظش.
 *
 * الاختبار بيمشي على الكود الحقيقي: نداء /api معلّق للأبد، ولازم الخطوة
 * ترجع بمهلة محدودة (أو ما تكلّمش الشبكة أصلًا على غلاف التطبيق).
 */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const officeRoot = path.resolve(here, '../..');

const store = new Map<string, string>();
let fetchCalls = 0;
const never = () => {
  fetchCalls += 1;
  return new Promise(() => {});
};

function setWindow(protocol: string, native: boolean, hub: string) {
  store.clear();
  if (hub) store.set('legalai_hub_url', hub);
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  };
  (globalThis as any).localStorage = ls;
  (globalThis as any).window = {
    location: { protocol, hostname: 'localhost', origin: 'http://localhost' },
    Capacitor: { isNativePlatform: () => native },
    localStorage: ls,
    addEventListener: () => {},
    dispatchEvent: () => true,
  };
}
(globalThis as any).fetch = never;

const { ensureClientCaseFolderOnDisk } = await import('../../src/lib/folderUtils.ts');

const opts = {
  clientsBasePath: 'C:\\Clients',
  clientName: 'موكل اختبار',
  clients: [{ name: 'موكل اختبار', role: 'مدعي' }],
  opponentName: 'خصم اختبار',
  opponents: [{ name: 'خصم اختبار', role: 'مدعى عليه' }],
  caseNo: '1234 لسنة 2026',
  allCases: [],
};

async function settleWithin(label: string, limitMs: number, protocol: string, native: boolean, hub: string) {
  setWindow(protocol, native, hub);
  const before = fetchCalls;
  const t0 = Date.now();
  const out = await Promise.race([
    ensureClientCaseFolderOnDisk(opts as any).then((r) => ({ settled: true, r })),
    new Promise((res) => setTimeout(() => res({ settled: false }), limitMs + 5000)),
  ]);
  const elapsed = Date.now() - t0;
  assert.ok((out as any).settled, `${label}: الخطوة لسه معلّقة بعد ${elapsed}ms — الحفظ هيتعلّق معاها`);
  assert.ok(elapsed <= limitMs, `${label}: الخطوة رجعت بعد ${elapsed}ms (المسموح ${limitMs}ms)`);
  return { elapsed, networkCalls: fetchCalls - before };
}

// ١) غلاف التطبيق من غير عنوان مكتب: مفيش نداء شبكة أصلًا.
const phoneNoHub = await settleWithin('أندرويد من غير مكتب', 1000, 'http:', true, '');
assert.strictEqual(phoneNoHub.networkCalls, 0, 'أندرويد من غير عنوان مكتب ما بيكلّمش /api');

// ٢) غلاف التطبيق ومكتب مضبوط بس مش بيرد: مهلة محدودة، مش تعليق.
await settleWithin('أندرويد ومكتب ساكت', 6500, 'http:', true, 'http://100.64.0.9:3000');

// ٣) نسخة المكتب (/api بيرد عادةً) والنداء معلّق: مهلة محدودة برضه.
await settleWithin('نسخة المكتب والـapi معلّق', 6500, 'http:', false, '');

// ٤) الترتيب في المودال: الحفظ الأول، وتنظيم المجلدات بعده في الخلفية.
const modal = fs.readFileSync(path.join(officeRoot, 'src/components/Modals/CaseModal.tsx'), 'utf8');
const submit = modal.slice(modal.indexOf('const handleSubmit'));
const saveAt = submit.indexOf('onSave(');
const folderAt = submit.indexOf('ensureClientCaseFolderOnDisk(');
assert.ok(saveAt >= 0 && folderAt >= 0, 'المودال لازم ينادي onSave وينظّم المجلدات');
assert.ok(saveAt < folderAt, 'onSave لازم يجي قبل تنظيم المجلدات');
assert.ok(!/await\s+ensureClientCaseFolderOnDisk/.test(submit), 'ممنوع await لتنظيم المجلدات داخل الحفظ');

console.log(`CASE_SAVE_FOLDER_OK phone=${phoneNoHub.elapsed}ms`);
