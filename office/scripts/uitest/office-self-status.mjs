import os from 'node:os';
/**
 * ضوء حالة المكتب: «متصل» لما الإنترنت وTailscale شغالين، و«غير متصل» لحظة ما أي
 * واحد فيهم يقف — بلا فحص خارجي وبلا انتظار، والبرنامج بيفضل شغال.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();


const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/officestatus-${Date.now()}`;
const PORT = 4717;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
await ctx.addInitScript(() => {
  // القشرة الحقيقية: window.appRuntime + window.hostApi (main.rs:1430-1435).
  // من غيرهم isOfficeHostEdition() بترجع false، وضوء المكتب ما بيشتغلش أصلًا.
  const bridge = { isElectron: true, platform: 'win32', edition: 'main', openPdf: async () => ({ success: true }) };
  window.appRuntime = { kind: 'office', platform: 'win32', edition: 'main' };
  window.hostApi = bridge;
  window.electronAPI = bridge;
  window.__fetchLog = [];
  const t0 = Date.now();
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    try {
      const url = String(typeof input === 'string' ? input : input && input.url);
      const abs = /^https?:/i.test(url) ? url : location.origin + (url.startsWith('/') ? url : '/' + url);
      window.__fetchLog.push({ url, at: Date.now() - t0, outbound: new URL(abs).origin !== location.origin });
    } catch {}
    return orig(input, init);
  };
});
// الحالة الافتراضية للاختبار: الإنترنت وTailscale شغالين.
let tailscaleUp = true;
await ctx.route('**/api/office/self-status', async (route) => {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, tailscale: tailscaleUp, interfacesUp: 2, at: new Date().toISOString() }) });
});
const page = await ctx.newPage();
const bootStart = Date.now();
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 40; i += 1) {
  if (await page.evaluate(() => document.body.innerText.trim().length > 200)) break;
  await page.waitForTimeout(200);
}
const usableMs = Date.now() - bootStart;
await page.waitForTimeout(2500);
// اللمبة جوّه زرار المزامنة نفسها: الحالة تتقري من الزرار، مش من شريحة
// لوحدها في البار. النص واحد من تلات حالات بالظبط.
const LAMP_STATES = ['متصل', 'المكتب شغال', 'فيه مشكلة'];
const chip = async () => page.evaluate(() => {
  const el = document.querySelector('[data-office-store-state]');
  if (!el) return { text: '', insideSyncButton: false, buttonText: '' };
  const btn = el.closest('button');
  return {
    text: (el.textContent || '').trim(),
    insideSyncButton: Boolean(btn),
    buttonText: btn ? (btn.textContent || '').replace(/\s+/g, ' ').trim() : '',
  };
});
const active = await chip();
const activeText = active.text;
const lampInSyncButton = active.insideSyncButton && active.buttonText.includes('مزامنة المكتب');
const exactChip = LAMP_STATES.includes(activeText.trim());

// ١) Tailscale وقف: الحالة تتحول «المكتب شغال» في أقل من ثانيتين ونص — المكتب
//    نفسه لسه بيكتب ويقرا من مخزنه، اللي واقف وصول الأجهزة التانية.
tailscaleUp = false;
const tDown = Date.now();
let offlineAfterMs = -1;
for (let i = 0; i < 30; i += 1) {
  if ((await chip()).text === 'المكتب شغال') { offlineAfterMs = Date.now() - tDown; break; }
  await page.waitForTimeout(100);
}
const offlineText = (await chip()).text;

// ٢) البرنامج لسه شغال: نفتح شاشة تانية والبيانات بتظهر.
const usableWhileOffline = await page.evaluate(async () => {
  const before = document.body.innerText.length;
  const hit = Array.from(document.querySelectorAll('button, a')).find((n) => (n.textContent || '').trim() === 'القضايا');
  if (!hit) return { ok: false, why: 'مفيش تبويب القضايا' };
  hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 1500));
  return { ok: document.body.innerText.length > 0 && document.body.innerText.length !== before, len: document.body.innerText.length };
});

// ٣) الإنترنت وقف كمان: المكتب يفضل «المكتب شغال» — مش «غير متصل» ومش عطل.
await ctx.setOffline(true);
await page.waitForTimeout(600);
const offlineAfterNetwork = (await chip()).text === 'المكتب شغال';
await ctx.setOffline(false);
tailscaleUp = true;
let backMs = -1;
const tUp = Date.now();
for (let i = 0; i < 40; i += 1) {
  if ((await chip()).text === 'متصل') { backMs = Date.now() - tUp; break; }
  await page.waitForTimeout(100);
}

// ٤) الحالة التالتة «فيه مشكلة»: نكسر مسار المزامنة نفسه (رد 500) ونضغط زرار
//    المزامنة. لازم اللمبة تقول «فيه مشكلة» — مش تسكت ولا تفضل «متصل».
await ctx.route('**/api/sync**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"success":false,"error":"TEST_FORCED"}' }));
let problemAfterMs = -1;
const tProblem = Date.now();
await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('مزامنة المكتب'));
  btn?.click();
});
for (let i = 0; i < 120; i += 1) {
  if ((await chip()).text === 'فيه مشكلة') { problemAfterMs = Date.now() - tProblem; break; }
  await page.waitForTimeout(100);
}
const problemText = (await chip()).text;
await ctx.unroute('**/api/sync**');
const fetchLog = await page.evaluate(() => window.__fetchLog || []);
const outbound = fetchLog.filter((f) => f.outbound).length;
await page.screenshot({ path: `${SHOTS}/office-self-status.png` });
console.log(JSON.stringify({ exactChip, lampInSyncButton, usableMs, activeText, offlineAfterMs, offlineText, usableWhileOffline, offlineAfterNetwork, backMs, problemAfterMs, problemText, outbound }, null, 2));
await ctx.close(); await browser.close(); office.stop();
const ok = exactChip && lampInSyncButton && activeText === 'متصل'
  && offlineAfterMs >= 0 && offlineAfterMs <= 2500 && offlineText === 'المكتب شغال'
  && usableWhileOffline.ok && offlineAfterNetwork
  && problemAfterMs >= 0 && problemText === 'فيه مشكلة'
  && backMs >= 0 && outbound === 0;
console.log(ok ? 'OFFICE_SELF_STATUS_OK' : 'OFFICE_SELF_STATUS_FAILED');
process.exit(ok ? 0 : 1);
