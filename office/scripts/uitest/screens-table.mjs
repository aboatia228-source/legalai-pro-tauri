/** جدول الشاشات: كل شاشة وحالتها — فيها بيانات؟ حالة فارغة؟ خطأ ظاهر؟ */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';

const clients = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 8 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: ['متداولة','مؤجلة','محجوزة للحكم'][i % 3], branchId: 'main' }));
const sessions = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `قضية ${i + 1}`, court: 'محكمة أسيوط', date: new Date(Date.now() + 86400000 * (i + 1)).toISOString().slice(0, 10), status: 'مؤكدة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/st-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 3950 + Math.floor(Math.random() * 40), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);

const probe = () => page.evaluate(() => {
  const main = document.getElementById('app-main');
  const text = (main?.innerText || '').replace(/\s+/g, ' ').trim();
  const visible = Array.from(main?.querySelectorAll('*') || []).filter((n) => n.getClientRects().length > 0).length;
  const rows = main ? main.querySelectorAll('tbody tr').length : 0;
  const cards = main ? main.querySelectorAll('.dash-card, .dash-panel, [class*="liquid-glass-card"]').length : 0;
  const emptyState = /مفيش|لا يوجد|لسه مفيش|لا توجد/.test(text);
  const errorBanner = Array.from(document.querySelectorAll('[class*="rose-"], [class*="red-"]')).some((n) => n.getClientRects().length > 0 && /فشل|خطأ|تعذر|مش متاح/.test(n.textContent || ''));
  return { len: text.length, visible, rows, cards, emptyState, errorBanner, head: text.slice(0, 50) };
});

const clickText = (t) => page.evaluate((label) => {
  const hit = Array.from(document.querySelectorAll('button, a')).find((n) => (n.textContent || '').replace(/\s+/g, '').startsWith(label.replace(/\s+/g, '')) && n.getBoundingClientRect().width > 0);
  if (!hit) return false;
  hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  return true;
}, t);

const rows = [];
const NAV = ['الرئيسية', 'الموكلون', 'القضايا', 'الرول', 'المالية', 'قيد الاطلاع', 'المتصفح', 'الذكاء القضائي'];
let last = '';
let idx = 0;
for (const nav of NAV) {
  // الشريط السفلي بالترتيب — أضمن من مطابقة النص لما يكون فيه شارة عدد
  const ok = await page.evaluate((i) => {
    const items = Array.from(document.querySelectorAll('.app-bottombar__item'));
    if (!items[i]) return false;
    items[i].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return true;
  }, idx++);
  await page.waitForTimeout(1400);
  const p = await probe();
  rows.push({ screen: nav, opened: ok && p.head !== last, ...p });
  last = p.head;
}
// أقسام «المزيد»
await clickText('المزيد');
await page.waitForTimeout(900);
const MORE = ['المستخدمون والمزامنة', 'إعدادات المستخدم', 'النسخ الاحتياطي', 'المفكرة'];
for (const nav of MORE) {
  await clickText('المزيد');
  await page.waitForTimeout(500);
  const ok = await clickText(nav);
  await page.waitForTimeout(1600);
  const p = await probe();
  rows.push({ screen: nav, opened: ok, ...p });
  last = p.head;
}
for (const r of rows) {
  console.log(`${r.opened ? 'OK ' : 'MISS'} | ${r.screen} | len=${r.len} visible=${r.visible} rows=${r.rows} cards=${r.cards} empty=${r.emptyState} error=${r.errorBanner}`);
}
await browser.close(); office.stop?.(); process.exit(0);
