import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, openApp, sleep, startSeededOffice } from './harness.mjs';
import os from 'node:os';
// مجلد الصور: على جهاز الشغل '/downloads'، وعلى أي runner مفيش '/downloads'
// ولا صلاحية إنشائه (EACCES). بنختار مجلد موجود أو مجلد مؤقت وننشئه.
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch {
    const fallback = path.join(os.tmpdir(), 'legalai-shots');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
})();
const iso = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const clients = [{ id: 'c_p', name: 'موكل الطباعة', phone: '01000009555', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_p', no: 'قضية طباعة 95002', client: 'موكل الطباعة', court: 'محكمة أسيوط', sub: 'تعويض', status: 'متداولة', branchId: 'main' }];
const sessions = [{ id: 's_p', caseId: 'k_p', no: 'قضية طباعة 95002', client: 'موكل الطباعة', court: 'محكمة أسيوط', date: iso(1), action: 'مرافعة', branchId: 'main' }];
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/printMenu-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4509;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;
if (secret) process.env.__LEGALAI_UI_SECRET = secret;
const { browser, page } = await openApp(base, { viewport: { width: 1440, height: 950 } });
await page.waitForTimeout(4000);
// التوب بار بقى شريط سفلي + «المزيد»: القسم ممكن يبقى جوه القائمة مش ظاهر
// في الشريط، فبنفتح «المزيد» الأول لو العنصر مش ظاهر.
// الشريط السفلي بيعرض الاسم القصير + شارة عدد («1الرول»)، وممكن القسم
// يبقى جوه «المزيد» — فبنضغط بالكلام اللي على الشاشة فعلًا.
const clickNav = async (word) => page.evaluate((w) => {
  const visible = Array.from(document.querySelectorAll('button, [role="button"]'))
    .filter((b) => b.offsetParent !== null);
  const bar = visible.filter((b) => b.classList.contains('app-bottombar__item'));
  const hit = bar.find((b) => (b.textContent || '').replace(/\s+/g, '').includes(w))
    || visible.find((b) => (b.textContent || '').replace(/\s+/g, '').includes(w));
  if (!hit) return null;
  hit.click();
  return (hit.textContent || '').trim();
}, word);
let navClicked = await clickNav('الرول');
if (!navClicked) {
  const more = await clickNav('المزيد');
  await page.waitForTimeout(900);
  if (more) navClicked = await clickNav('الرول');
}
console.log('NAV_CLICK=' + JSON.stringify(navClicked));
await page.waitForTimeout(2500);
const printButtons = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent !== null && (b.textContent || '').trim() === 'طباعة').length);
await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => b.offsetParent !== null && (b.textContent || '').trim() === 'طباعة');
  if (btn) btn.click();
});
await page.waitForTimeout(600);
const menu = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent !== null).map((b) => (b.textContent || '').trim()).filter((t) => /رول الأسبوع|رول الشهر|رول اليوم/.test(t)));
console.log('PRINT_BUTTONS=' + printButtons + ' MENU_ITEMS=' + JSON.stringify(menu));
await page.screenshot({ path: `${SHOTS}/print-menu.png` });
await browser.close(); office.stop();
console.log('PRINT_MENU_OK');
