/**
 * لقطات من البرنامج المثبّت: بيتصل بالـWebView2 عبر CDP (منفذ 9222) ويصوّر
 * الشاشات الأربعة المطلوبة. بيتشغّل على رانر ويندوز جوّا tauri-windows.yml.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const OUT = process.env.SHOTS_DIR || 'shots';
fs.mkdirSync(OUT, { recursive: true });

const connect = async () => {
  for (let i = 0; i < 40; i += 1) {
    try {
      return await chromium.connectOverCDP('http://127.0.0.1:9222');
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  throw new Error('CDP مش متاح على 9222 — البرنامج ما فتحش أو المنفذ مقفول');
};

const browser = await connect();
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] || (await ctx.waitForEvent('page'));
await page.waitForTimeout(6000);
await page.screenshot({ path: `${OUT}/01-home.png` });

const click = async (label) => {
  const hit = page.getByRole('button', { name: label, exact: true }).first();
  if (await hit.count().catch(() => 0)) {
    await hit.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1800);
    return true;
  }
  return false;
};

const targets = [
  ['القضايا', '02-cases.png'],
  ['الذكاء القضائي', '03-judicial-ai.png'],
  ['الموكلون', '04-clients-long.png'],
];
for (const [label, file] of targets) {
  const ok = await click(label);
  console.log(`SHOT_NAV ${label} -> ${ok}`);
  await page.screenshot({ path: `${OUT}/${file}` });
}
// سطر hub.log لأول gov_embed_open — من ملف السجل نفسه على الجهاز.
const appData = process.env.APPDATA || '';
const found = [];
const walk = (dir, depth = 0) => {
  if (depth > 4 || !dir || !fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(full, depth + 1);
    else if (entry.name === 'hub.log') {
      const lines = fs.readFileSync(full, 'utf8').split('\n').filter((l) => l.includes('gov_embed_open'));
      found.push(...lines.map((l) => `${full}: ${l}`));
    }
  }
};
walk(appData);
console.log('HUB_LOG_GOV_EMBED_OPEN', found.length ? found.slice(0, 3).join(' || ') : 'NONE');
console.log('SHOTS_DONE', fs.readdirSync(OUT).join(','));
await browser.close();
