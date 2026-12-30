import { chromium } from 'playwright';
import { makeSeed, startSeededOffice } from './harness.mjs';
const office = await startSeededOffice({ seed: makeSeed({}), port: 4932 });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {} });
const p = await ctx.newPage();
await p.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(2500);
const more = p.locator('.app-bottombar__item').filter({ hasText: /^المزيد$/ }).first();
console.log('more count', await more.count());
await more.click({ timeout: 5000 }).catch((e) => console.log('click err', String(e.message).split('\n')[0]));
await p.waitForTimeout(800);
const dump = await p.evaluate(() => ({
  dialogs: document.querySelectorAll('[role="dialog"]').length,
  items: Array.from(document.querySelectorAll('.more-groups__item')).map((e) => e.innerText.trim()),
  anyBtn: Array.from(document.querySelectorAll('[role="dialog"] button')).map((e) => e.innerText.trim()).slice(0, 20),
}));
console.log(JSON.stringify(dump));
await browser.close().catch(()=>{});
process.exit(0);
