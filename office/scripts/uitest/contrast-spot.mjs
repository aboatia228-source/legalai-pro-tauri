/** فحص تباين موضعي للشريط السفلي: «متصل» وأزراره على خلفية الشريط. */
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'موكل', phone: '0100', branchId: 'main' }], cases: [], sessions: [] });
const dir = `/tmp/ctr-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4990 + Math.floor(Math.random() * 9), dataDir: dir });
const browser = await chromium.launch();
const out = [];
for (const palette of ['rgold', 'rburgundy']) {
  for (const theme of ['dark', 'light']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
    const page = await ctx.newPage();
    await page.addInitScript(([p, t]) => {
      localStorage.setItem('app_system_palette', p);
      localStorage.setItem('app_active_theme', t);
      window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
    }, [palette, theme]);
    await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(8000);
    const r = await page.evaluate(() => {
      const lum = (c) => {
        // color(srgb 0..1 / a) بييجي بمقياس 0..1 — لازم يتوحّد لـ0..255 وإلا
        // الحساب بيطلع غلط (أبيض على أبيض بيطلع 1.42).
        const raw = c.match(/[\d.]+/g).map(Number);
        const p = raw.length >= 3 && raw.slice(0, 3).every((v) => v <= 1.0001) && c.includes('color(') ? raw.map((v) => v * 255) : raw; const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]); };
      const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100; };
      const strip = document.querySelector('.app-status-strip');
      const bar = document.querySelector('.app-bottombar');
      if (!strip || !bar) return { missing: true };
      const barBg = getComputedStyle(bar).backgroundColor;
      const barColor = getComputedStyle(bar).color;
      const items = Array.from(strip.querySelectorAll('span, button')).map((el) => ({
        t: (el.textContent || '').trim().slice(0, 12),
        fg: getComputedStyle(el).color,
        r: ratio(getComputedStyle(el).color, barBg),
      })).filter((x) => x.t);
      const bad = items.filter((i) => i.r < 4.5).sort((a, b) => a.r - b.r).slice(0, 4);
      return { htmlCls: document.documentElement.className, barBg, barColor, worst: Math.min(...items.map((i) => i.r)), bad };
    });
    out.push({ palette, theme, ...r });
    await ctx.close();
  }
}
console.log(JSON.stringify(out, null, 1));
await browser.close(); office.stop(); process.exit(0);
