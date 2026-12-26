import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
/**
 * قياسات تخطيط الغلاف على أحجام شاشات التليفون: البار السفلي والشريط العلوي
 * جوه الشاشة ولا لأ، والعرض بيزيد عن الشاشة ولا لأ.
 * البوابة بتقيس المتصفح؛ القياس ده هو المرجع لما نيجي نصلّح تخطيط التليفون.
 */
import { startOffice, openApp } from './harness.mjs';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();


const PORT = 4795;
const office = await startOffice({ port: PORT });
process.env.__LEGALAI_UI_SECRET = office.officeUiSecret;
const SIZES = [[360, 800], [390, 844], [412, 915], [1440, 900]];
const out = [];
for (const [w, h] of SIZES) {
  const mobile = w < 768;
  const { browser, page } = await openApp(office.base, { viewport: { width: w, height: h }, mobile });
  for (let k = 0; k < 60; k += 1) { if (await page.evaluate(() => document.body.innerText.trim().length > 400)) break; await page.waitForTimeout(250); }
  await page.waitForTimeout(2500);
  const m = await page.evaluate(() => {
    const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), w: Math.round(r.width) }; };
    const root = document.querySelector('.app-zoom-root');
    return {
      bodyLen: document.body.innerText.trim().length,
      innerH: window.innerHeight, innerW: window.innerWidth,
      docScrollW: document.documentElement.scrollWidth,
      dvhSupported: CSS.supports('height', '100dvh'),
      rootH: root ? getComputedStyle(root).height : null,
      rootInlineH: root ? root.style.height : null,
      bottomBar: rect('.app-bottombar'),
      statusStrip: rect('.app-status-strip'),
      topbar: rect('header.app-topbar') || rect('.app-zoom-root > header'),
      labels: Array.from(document.querySelectorAll('.app-bottombar__label')).filter((n) => n.getClientRects().length).map((n) => { const r = n.getBoundingClientRect(); return { text: (n.textContent || '').trim(), top: Math.round(r.top), bottom: Math.round(r.bottom) }; }),
      robot: (() => { const b = document.querySelector('button[title="المستشار القضائي الذكي"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; })(),
      mainScrollBottom: (() => { const m = document.querySelector('#app-main'); if (!m) return null; return Math.round(m.getBoundingClientRect().bottom); })(),
    };
  });
  out.push({ size: `${w}x${h}`, ...m });
  await page.screenshot({ path: `/downloads/layout-${w}x${h}.png` });
  await browser.close();
}
office.child.kill('SIGKILL');
console.log(JSON.stringify(out, null, 1));
