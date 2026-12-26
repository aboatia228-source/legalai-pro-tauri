import path from 'node:path';
import os from 'node:os';
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();

const clients = [{ id: 'c1', name: 'موكل 1', phone: '01000000001', status: 'active', branchId: 'main' }];
const seed = makeSeed({ role: 'general_manager', clients, cases: [] });
const dir = `/tmp/syncprobe-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4600 + Math.floor(Math.random() * 90), dataDir: dir });
if (office.officeUiSecret) process.env.__LEGALAI_UI_SECRET = office.officeUiSecret;
const { browser, page } = await openApp(office.base, { viewport: { width: 1366, height: 768 } });
await page.waitForTimeout(4500);
const click = (t) => page.evaluate((label) => {
  const hit = Array.from(document.querySelectorAll('button, a, div, span')).find((n) => (n.textContent || '').trim() === label && n.getBoundingClientRect().width > 0);
  if (!hit) return false; hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true;
}, t);
console.log('more', await click('المزيد'));
await page.waitForTimeout(800);
console.log('users', await click('المستخدمون والمزامنة'));
await page.waitForTimeout(3000);
console.log('syncTab', await click('الربط والمزامنة'));
await page.waitForTimeout(3500);
const probe = await page.evaluate(() => {
  const main = document.getElementById('app-main');
  const text = (main?.innerText || '');
  return {
    len: text.replace(/\s+/g, ' ').trim().length,
    tailscale: /Tailscale|تايلسكيل/i.test(text),
    ipLike: (text.match(/100\.\d+\.\d+\.\d+/g) || []).slice(0, 3),
    devicesWord: /الأجهزة المربوطة/.test(text),
    emptyDevices: /لا توجد أجهزة مربوطة/.test(text),
    addDeviceBtn: /أضف جهاز/.test(text),
    syncLogWord: /سجل المزامنة/.test(text), addDevice: /أضف جهاز/.test(text), tailscaleBlock: /حالة Tailscale/.test(text),
    noSyncOps: /مفيش عمليات مزامنة/.test(text),
    qrCount: main ? main.querySelectorAll('img[alt="QR"]').length : 0,
    headings: (text.match(/^[0-9]\.\s.+$/gm) || []).slice(0, 12),
  };
});
console.log(JSON.stringify(probe, null, 1));
await page.screenshot({ path: `${SHOTS}/sync-after.png`, fullPage: false });
await browser.close(); office.stop?.(); process.exit(0);
