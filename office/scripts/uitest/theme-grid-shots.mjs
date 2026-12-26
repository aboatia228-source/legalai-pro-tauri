import path from 'node:path';
import os from 'node:os';
/** لقطة الرئيسية لكل بالِتة × وضع (٤×٢) + «الذكاء القضائي» متحركة لآخر عنصر فعلي. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/grid-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 5240 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } }; });
const setTheme = async (palette, theme) => {
  await page.evaluate(([p, t]) => { localStorage.setItem('app_active_theme', t); localStorage.setItem('app_system_palette', p); }, [palette, theme]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
};
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
const out = [];
for (const palette of ['rgold', 'lgreen', 'cblue', 'rburgundy']) {
  for (const theme of ['dark', 'light']) {
    await setTheme(palette, theme);
    const cls = await page.evaluate(() => document.documentElement.className);
    const file = `/downloads/theme-${palette}-${theme}.png`;
    await page.screenshot({ path: file });
    out.push({ palette, theme, htmlCls: cls, file });
    console.log(JSON.stringify({ palette, theme, htmlCls: cls, file }));
  }
}
// الذكاء القضائي: تمرير فعلي لآخر عنصر
await setTheme('rgold', 'light');
const nav = page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: /^الذكاء القضائي$/, exact: true }).first();
const navCount = await nav.count().catch(() => 0);
if (navCount) await nav.click({ timeout: 5000 }).catch(() => {});
await page.waitForTimeout(4000);
const scroll = await page.evaluate(() => {
  const scroller = document.querySelector('#app-main') || document.scrollingElement;
  const items = Array.from(scroller.querySelectorAll('*')).filter((el) => el.getBoundingClientRect().height > 0);
  const last = items[items.length - 1];
  if (last) last.scrollIntoView({ block: 'end' });
  scroller.scrollTop = scroller.scrollHeight;
  return { scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight,
    atBottom: Math.abs(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) < 2 };
});
await page.waitForTimeout(1500);
await page.screenshot({ path: `${SHOTS}/ai-screen-bottom-rgold-light.png` });
console.log(JSON.stringify({ ai: true, navCount, scroll }));
await browser.close(); await office.stop?.(); process.exit(0);
