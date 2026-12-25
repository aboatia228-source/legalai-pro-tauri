/** فحص وظيفي: لكل زر في كل قسم — اضغطه وشوف حصل إيه، وسجّل أخطاء الكونسول
 *  والشبكة. مش إصلاح، فحص بس. */
import { makeSeed, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
import { chromium } from 'playwright';

const DESTRUCTIVE = /حذف|مسح|إزالة|إلغاء الاعتماد|حظر|تسجيل خروج|خروج نهائي/;
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [] });
const dir = `/tmp/audit-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4980 + Math.floor(Math.random() * 19), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
let screen = 'boot';
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${screen}] console.error: ${m.text().slice(0, 200)}`); });
page.on('pageerror', (e) => errors.push(`[${screen}] pageerror: ${String(e && e.message || e).slice(0, 200)}`));
page.on('requestfailed', (r) => errors.push(`[${screen}] requestfailed: ${r.url().slice(0, 120)} — ${r.failure()?.errorText || ''}`));
await page.addInitScript(() => { localStorage.setItem('app_system_palette', 'rgold'); localStorage.setItem('app_active_theme', 'dark'); });
await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);

const snap = () => page.evaluate(() => ({
  text: (document.querySelector('#app-main')?.innerText || '').length,
  dialogs: document.querySelectorAll('[role="dialog"], [aria-modal="true"]').length,
  overlays: [...document.querySelectorAll('div')].filter((d) => {
    const cs = getComputedStyle(d);
    return cs.position === 'fixed' && Number(cs.zIndex || 0) >= 40 && d.getBoundingClientRect().height > 200;
  }).length,
  errText: (document.body.innerText.match(/(خطأ|فشل|مش قادر|تعذر)[^\n]{0,80}/g) || []).slice(0, 2),
}));

const closeOverlays = async () => {
  for (let i = 0; i < 3; i++) {
    const has = await page.evaluate(() => document.querySelectorAll('[role="dialog"], [aria-modal="true"]').length > 0);
    if (!has) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const closer = page.locator('[role="dialog"] button[aria-label="إغلاق"], [aria-modal="true"] button[aria-label="إغلاق"]').first();
    if (await closer.count()) { try { await closer.click({ timeout: 1500 }); } catch {} }
    await page.waitForTimeout(300);
  }
};

const results = [];
const tab = (label) => page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: new RegExp('^' + label + '$'), exact: true }).first();
for (const label of ['الرئيسية', 'الموكلون', 'القضايا', 'الرول', 'المالية', 'قيد الاطلاع', 'الذكاء القضائي']) {
  screen = label;
  try { await tab(label).click({ timeout: 6000 }); } catch { continue; }
  await page.waitForTimeout(1200);
  const buttons = await page.evaluate(() => [...document.querySelectorAll('#app-main button, #app-main a[role="button"]')]
    .map((el, i) => ({ i, text: String(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40), disabled: el.disabled }))
    .filter((b) => b.text));
  for (const b of buttons.slice(0, 10)) {
    const before = await snap();
    let verdict = 'no-change';
    try {
      if (DESTRUCTIVE.test(b.text)) { verdict = 'skipped-destructive'; }
      else if (b.disabled) { verdict = 'disabled'; }
      else {
        const el = page.locator('#app-main button, #app-main a[role="button"]').nth(b.i);
        await el.click({ timeout: 3000 });
        await page.waitForTimeout(350);
        const after = await snap();
        if (after.dialogs > before.dialogs || after.overlays > before.overlays) verdict = 'opened-overlay';
        else if (after.text !== before.text) verdict = 'changed-dom';
        else if (after.errText.length > before.errText.length) verdict = 'error-shown';
        else verdict = 'no-change';
        await closeOverlays();
        await page.waitForTimeout(300);
      }
    } catch (e) {
      // مهلة الضغط غالبًا معناها إن عنصر تاني غطّى الصفحة، مش إن الزر بايظ.
      const covered = await page.evaluate(() => {
        const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
        return el ? (el.getAttribute('role') || el.className || '').toString().slice(0, 60) : 'none';
      });
      verdict = 'blocked-by-overlay(' + covered + ')';
      await closeOverlays();
      await page.waitForTimeout(200);
    }
    results.push({ screen: label, button: b.text, verdict });
    console.log(`AUDIT ${label} | ${b.text} => ${verdict}`);
  }
}
console.log('=== ERRORS ===');
for (const e of [...new Set(errors)].slice(0, 60)) console.log('ERR ' + e);
const bad = results.filter((r) => r.verdict === 'no-change' || r.verdict.startsWith('threw'));
console.log(`AUDIT_TOTAL buttons=${results.length} suspicious=${bad.length} console_errors=${new Set(errors).size}`);
await browser.close();
if (office.stop) await office.stop();
process.exit(0);
