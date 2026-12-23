/**
 * بوابة تباين الطباعة: بتحوّل الصفحة لوضع الطباعة (media=print) وتقيس لون
 * كل نص ظاهر على الورق الأبيض. الحد 4.5:1 للنص العادي و3:1 للنص الكبير.
 * الاستخدام: node scripts/uitest/print-contrast-audit.mjs [--palette all] [--mode all]
 */
import { makeSeed, openApp, startSeededOffice } from './harness.mjs';
import fs from 'node:fs';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const PALETTES = arg('palette', 'all') === 'all' ? ['rgold', 'lgreen', 'cblue', 'rburgundy'] : [arg('palette')];
const MODES = arg('mode', 'all') === 'all' ? ['light', 'dark'] : [arg('mode')];

const clients = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i + 1}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const cases = Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, no: `قضية ${i + 1}`, client: `موكل ${i + 1}`, court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases });
const dir = `/tmp/printgate-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4800 + Math.floor(Math.random() * 90), dataDir: dir });

const lum = (rgb) => {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratioVsWhite = (rgb) => (1.05) / (lum(rgb) + 0.05);

const MEASURE_PRINT = () => {
      const parse = (c) => {
        const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
        return m ? { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], a: m[4] === undefined ? 1 : Number(m[4]) } : null;
      };
      const out = [];
      document.querySelectorAll('body *').forEach((n) => {
        const rect = n.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const own = Array.from(n.childNodes).filter((c) => c.nodeType === 3).map((c) => c.textContent.trim()).join(' ').trim();
        if (!own) return;
        const cs = getComputedStyle(n);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return;
        // المتصفح بيرسم النص بـ-webkit-text-fill-color لو محدد؛ لو ده transparent
        // والنص متلوّن بتدرّج (background-clip:text) فالمطبوع بيطلع لون الورق —
        // الحالة دي فشل مقروء مش نص سليم.
        const fillRaw = cs.webkitTextFillColor || cs.color;
        const col = parse(fillRaw);
        if (!col) return;
        if (col.a === 0) {
          out.push({ text: own.slice(0, 40), color: [255, 255, 255], size: parseFloat(cs.fontSize) || 14, weight: cs.fontWeight, cls: (n.className || '').toString().slice(0, 60), why: 'fill=transparent' });
          return;
        }
        out.push({ text: own.slice(0, 40), color: col.rgb, size: parseFloat(cs.fontSize) || 14, weight: cs.fontWeight, cls: (n.className || '').toString().slice(0, 60) });
      });
      return out;

};

let totalChecked = 0, totalFailing = 0;
for (const palette of PALETTES) {
  for (const mode of MODES) {
    const browser = await (await import('playwright')).chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
    const page = await ctx.newPage();
    await page.addInitScript(({ p, m }) => { localStorage.setItem('app_system_palette', p); localStorage.setItem('app_active_theme', m); }, { p: palette, m: mode });
    await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4200);
    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(600);
    // كل شاشة على حدة في وضع الطباعة — مش الرئيسية بس.
    const SCREEN_NAV = ['الرئيسية', 'الموكلون', 'القضايا', 'الرول', 'المالية', 'قيد الاطلاع', 'المتصفح', 'الذكاء القضائي'];
    await page.emulateMedia({ media: 'screen' });
    for (const nav of SCREEN_NAV) {
      const btn = page.getByRole('button', { name: nav, exact: true }).first();
      const clicked = (await btn.count().catch(() => 0)) ? await btn.click({ timeout: 3000 }).then(() => true).catch(() => false) : false;
      if (!clicked) continue;
      await page.waitForTimeout(900);
      await page.emulateMedia({ media: 'print' });
      await page.waitForTimeout(350);
      const rows2 = await page.evaluate(MEASURE_PRINT);
      const bad2 = [];
      for (const r of rows2) {
        const need = r.size >= 24 || (r.size >= 18.66 && Number(r.weight) >= 700) ? 3 : 4.5;
        const ratio = ratioVsWhite(r.color);
        if (ratio < need) bad2.push({ ...r, ratio: Number(ratio.toFixed(2)), need });
      }
      totalChecked += rows2.length; totalFailing += bad2.length;
      console.log(`PRINT ${palette}/${mode} | ${nav} | checked=${rows2.length} failing=${bad2.length}` + (bad2.length ? ' | ' + bad2.slice(0, 2).map((w) => `${w.ratio}:1 "${w.text}"`).join(' || ') : ''));
      await page.emulateMedia({ media: 'screen' });
      await page.waitForTimeout(200);
    }
    await browser.close();
  }
}
console.log(`PRINT_CONTRAST_TOTAL checked=${totalChecked} failing=${totalFailing}`);
office.stop?.();
process.exit(totalFailing === 0 ? 0 : 1);
