/**
 * مسح كل شاشة: بيفتح كل قسم من الشريط السفلي وكل تاب فرعي، وبيسجّل لكل شاشة
 * عدد النص الظاهر، وعدد العناصر المرئية، وهل فيه حالة فارغة معروضة.
 * شاشة نصها أقل من 200 حرف = «فاضية» ولازم تتصلح (حالة فارغة عربية أو بيانات).
 */
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';

const clients = Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: ['متداولة', 'مؤجلة', 'محجوزة للحكم', 'منتهية'][i % 4], branchId: 'main' }));
const sessions = Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `قضية ${i + 1}`, court: 'محكمة أسيوط', date: new Date(Date.now() + 86400000 * (i + 1)).toISOString().slice(0, 10), status: i === 1 ? 'تأجيل' : 'مؤكدة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/screens-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4400 + Math.floor(Math.random() * 90), dataDir: dir });
if (office.officeUiSecret) process.env.__LEGALAI_UI_SECRET = office.officeUiSecret;
const { browser, page } = await openApp(office.base, { viewport: { width: 1366, height: 768 } });
await page.waitForTimeout(4500);
if (!(await page.locator('nav.app-bottombar').count())) { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(4000); }

const TABS = ['الرئيسية', 'الموكلون', 'القضايا', 'الرول', 'المالية', 'قيد الاطلاع', 'المتصفح', 'الذكاء القضائي'];
const MORE = ['المستخدمون والمزامنة', 'الصلاحيات', 'إعدادات المستخدم', 'النسخ الاحتياطي', 'المفكرة'];

const clickText = (t) => page.evaluate((label) => {
  const hit = Array.from(document.querySelectorAll('button, a, div, span'))
    .find((n) => (n.textContent || '').trim() === label && n.getBoundingClientRect().width > 0);
  if (!hit) return false;
  hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return true;
}, t);

const probe = () => page.evaluate(() => {
  const main = document.getElementById('app-main');
  const text = (main?.innerText || '').replace(/\s+/g, ' ').trim();
  const visible = Array.from(main?.querySelectorAll('*') || []).filter((n) => n.getClientRects().length > 0).length;
  const emptyState = Boolean(main?.querySelector('[data-empty-state], .empty-state')) || /مفيش|لا يوجد|لسه مفيش|فاضية/.test(text);
  return { len: text.length, visible, emptyState, sample: text.slice(0, 90) };
});

const rows = [];
async function visit(name) {
  await page.waitForTimeout(1400);
  const p = await probe();
  rows.push({ screen: name, ...p, verdict: p.len < 200 ? 'فاضية' : p.emptyState ? 'حالة فارغة' : 'فيها بيانات' });
}

for (const t of TABS) { await clickText(t); await visit(t); }
await clickText('المزيد');
await page.waitForTimeout(900);
for (const t of MORE) {
  await clickText(t);
  await visit(t);
  await clickText('المزيد');
  await page.waitForTimeout(700);
}
console.log(JSON.stringify(rows, null, 1));
const empty = rows.filter((r) => r.verdict === 'فاضية');
console.log(empty.length === 0 ? 'SCREENS_AUDIT_OK' : `SCREENS_AUDIT_EMPTY ${empty.map((e) => e.screen).join(' | ')}`);
await browser.close(); office.stop?.(); process.exit(0);
