/**
 * جرد الألوان: لكل شاشة، الألوان المحسوبة الفعلية للعناصر (خلفية ونص) وعدد
 * العناصر لكل لون، والألوان اللي مش من لوحة الثيم (يعني مكتوبة بإيد).
 * الهدف: نعرف بالقياس أي شاشة فيها لونين مختلفين لنفس الثيم.
 */
import { startOffice, openApp } from './harness.mjs';

const PORT = 4797;
const office = await startOffice({ port: PORT });
process.env.__LEGALAI_UI_SECRET = office.officeUiSecret;
const SCREENS = ['الرئيسية', 'الموكلون', 'القضايا', 'الجلسات', 'المالية', 'المستندات', 'التقارير'];
const palette = process.env.PALETTE || 'rgold';
const mode = process.env.MODE || 'dark';
const out = [];
const { browser, page } = await openApp(office.base, { viewport: { width: 1440, height: 900 } });
await page.evaluate(({ palette, mode }) => {
  localStorage.setItem('app_active_theme', palette);
  localStorage.setItem('app_system_palette', palette);
  localStorage.setItem('app_theme_mode', mode);
}, { palette, mode });
await page.reload({ waitUntil: 'domcontentloaded' });
for (let k = 0; k < 60; k += 1) { if (await page.evaluate(() => document.body.innerText.trim().length > 400)) break; await page.waitForTimeout(250); }
await page.waitForTimeout(2000);

const census = async () => page.evaluate(() => {
  const rows = [];
  for (const el of Array.from(document.querySelectorAll('*'))) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    rows.push({
      tag: el.tagName.toLowerCase(),
      cls: String(el.className || '').slice(0, 60),
      bg: cs.backgroundColor,
      color: cs.color,
      border: cs.borderTopColor,
    });
  }
  return rows;
});

const clickNav = async (label) => page.evaluate((t) => {
  const nodes = Array.from(document.querySelectorAll('.app-bottombar button, button, a'));
  const hit = nodes.find((n) => (n.textContent || '').trim() === t && n.getBoundingClientRect().width > 0);
  if (!hit) return false;
  hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return true;
}, label);

for (const screen of SCREENS) {
  const opened = await clickNav(screen);
  await page.waitForTimeout(1200);
  const rows = await census();
  const bgs = {}; const fgs = {};
  for (const r of rows) {
    bgs[r.bg] = (bgs[r.bg] || 0) + 1;
    fgs[r.color] = (fgs[r.color] || 0) + 1;
  }
  // تصنيف عائلة اللون: دهبي (٣٠-٦٠°)، أزرق (١٩٠-٢٤٠°)، محايد (تشبّع < ١٠٪)
  const family = (rgb) => {
    const m = String(rgb).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return 'other';
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    if (max - min < 26) return 'neutral';
    let h = 0;
    if (max === r) h = 60 * (((g - b) / (max - min)) % 6);
    else if (max === g) h = 60 * ((b - r) / (max - min) + 2);
    else h = 60 * ((r - g) / (max - min) + 4);
    if (h < 0) h += 360;
    if (h >= 20 && h < 70) return 'gold';
    if (h >= 185 && h < 250) return 'blue';
    if (h >= 130 && h < 185) return 'green';
    if (h >= 330 || h < 20) return 'red';
    return 'other';
  };
  const families = {};
  for (const r of rows) {
    const f = family(r.bg);
    if (f !== 'neutral' && f !== 'other') families[f] = (families[f] || 0) + 1;
  }
  const top = Object.entries(bgs).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([c, n]) => `${c} ×${n}`);
  out.push({ screen, opened, elements: rows.length, distinctBg: Object.keys(bgs).length, families, top });
}
await browser.close();
office.child.kill('SIGKILL');
console.log(JSON.stringify({ palette, mode, screens: out }, null, 1));
