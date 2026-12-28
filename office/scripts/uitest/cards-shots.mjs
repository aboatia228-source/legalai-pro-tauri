/**
 * لقطات بطاقات: القضايا والرئيسية على مقاس الكمبيوتر (1440×900) ومقاس
 * التليفون (430×932)، مع قراءة ألوان البطاقة الفعلية من المتصفح.
 * الاستخدام: node scripts/uitest/cards-shots.mjs --label old|new
 */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const label = arg('label', 'shot');
const wantAlpha = arg('alpha', '');
const wantBlur = arg('blur', '');
const suffix = wantAlpha || wantBlur ? `-a${wantAlpha || 'x'}-b${wantBlur || 'x'}` : '';
const OUT = '/downloads';
fs.mkdirSync(OUT, { recursive: true });

const clients = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 8 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: ['متداولة', 'مؤجلة', 'محجوزة للحكم'][i % 3], branchId: 'main' }));
const sessions = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, caseId: `k${i}`, caseNo: `قضية ${i + 1}`, court: 'محكمة أسيوط', date: new Date(Date.now() + 86400000 * (i + 1)).toISOString().slice(0, 10), status: 'مؤكدة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/cards-${label}-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4600 + Math.floor(Math.random() * 60);
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const browser = await chromium.launch();

const SIZES = [
  { w: 1440, h: 900, tag: 'desktop' },
  { w: 430, h: 932, tag: 'phone' },
];
const SCREENS = ['الرئيسية', 'القضايا'];

const probe = (page) => page.evaluate(() => {
  const main = document.getElementById('app-main');
  const cards = Array.from(document.querySelectorAll('#app-main .app-card, #app-main .liquid-glass-card, #app-main .dash-kpi, #app-main .dash-card, #app-main .dash-panel'))
    .filter((n) => n.getClientRects().length > 0);
  const first = cards[0];
  const cs = first ? getComputedStyle(first) : null;
  const bodyCs = getComputedStyle(document.body);
  return {
    cards: cards.length,
    cardBg: cs ? cs.backgroundColor : null,
    cardImage: cs ? cs.backgroundImage : null,
    cardBlur: cs ? (cs.backdropFilter || '') : null,
    cardWblur: cs ? (cs.webkitBackdropFilter || '') : null,
    cardShadow: cs ? cs.boxShadow : null,
    bodyImage: bodyCs.backgroundImage,
    bodyColor: bodyCs.backgroundColor,
    textLen: (main?.innerText || '').replace(/\s+/g, ' ').trim().length,
  };
});

const results = [];
for (const size of SIZES) {
  const ctx = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: 1,
    extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {},
  });
  const page = await ctx.newPage();
  await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(7000);
  if (wantAlpha || wantBlur) {
    const clickLabel = async (name) => {
      await page.evaluate((label) => {
        const norm = (s) => String(s || '').replace(/\s+/g, '');
        const nodes = Array.from(document.querySelectorAll('button, a, .app-bottombar__item, .mobile-bottomnav .nav-item, [role="button"]'));
        const hit = nodes.find((n) => norm(n.textContent) === norm(label) && n.getBoundingClientRect().width > 0);
        if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }, name);
      await page.waitForTimeout(1400);
    };
    const setRange = async (aria, value) => {
      const loc = page.locator(`input[type="range"][aria-label="${aria}"]`);
      await loc.evaluate((el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(val));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      await page.waitForTimeout(700);
    };
    await clickLabel('المزيد');
    await clickLabel('إعدادات المستخدم');
    await page.waitForTimeout(1200);
    if (wantAlpha) await setRange('شفافية البطاقات', Number(wantAlpha));
    if (wantBlur) await setRange('بلور البطاقات والقوايم', Number(wantBlur));
    await clickLabel('الرئيسية');
    await page.waitForTimeout(1500);
  }
  for (const screen of SCREENS) {
    const clicked = await page.evaluate((name) => {
      const norm = (s) => String(s || '').replace(/\s+/g, '');
      const candidates = Array.from(document.querySelectorAll('.app-bottombar__item, .mobile-bottomnav .nav-item, .mobile-bottomnav button, .app-bottombar button'));
      const hit = candidates.find((n) => norm(n.textContent).startsWith(norm(name)) && n.getBoundingClientRect().width > 0);
      if (!hit) return false;
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return true;
    }, screen);
    await page.waitForTimeout(2200);
    const p = await probe(page);
    const file = `${OUT}/cards-${label}${suffix}-${size.tag}-${screen === 'الرئيسية' ? 'home' : 'cases'}-${size.w}x${size.h}.png`;
    await page.screenshot({ path: file });
    results.push({ size: `${size.w}x${size.h}`, screen, clicked, file, ...p });
  }
  await ctx.close();
}
await browser.close();
try { office.stop?.(); } catch { /* ignore */ }
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
console.log(JSON.stringify(results, null, 2));
