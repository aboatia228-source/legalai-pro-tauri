import { chromium } from 'playwright';
import { makeSeed, startSeededOffice } from './harness.mjs';
const office = await startSeededOffice({ seed: makeSeed({}), port: 4895, captureLog: true });
const browser = await chromium.launch();
const OUT = '/tmp/ui-fix';

async function shoot({ width, height, tag, mobile }) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: Boolean(mobile), hasTouch: Boolean(mobile), deviceScaleFactor: mobile ? 2 : 1, extraHTTPHeaders: { 'x-legalai-office-ui': office.officeUiSecret } });
  const p = await ctx.newPage();
  await p.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(5000);
  // تبويب الذكاء القضائي
  const tab = p.locator('aside button, nav button, .app-bottombar button').filter({ hasText: /الذكاء القضائي/ , exact: false }).first();
  if (await tab.count()) await tab.click({ timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(2500);
  // تبويب «المواعيد والسوابق والإجراءات» جوه تبويب الذكاء القضائي
  const mode = p.locator('button').filter({ hasText: /المواعيد والسوابق/ , exact: false }).first();
  if (await mode.count()) await mode.click({ timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(2000);

  const panel = p.locator('text=حاسبة المواعيد الإجرائية').first();
  const visible = await panel.count();
  console.log(tag, 'panelFound', visible);
  if (!visible) { await p.screenshot({ path: `${OUT}/h-${tag}-missing.png` }); await ctx.close(); return; }

  // مثال حقيقي: حكم حضوري صادر 2026-11-10، إعلان 2026-11-20
  const card = p.locator('div.app-card').filter({ hasText: 'حاسبة المواعيد الإجرائية' , exact: false }).first();
  await card.locator('select').first().selectOption({ index: 0 }).catch(() => {});
  const kindSelect = card.locator('select').nth(await card.locator('select').count() > 1 ? 1 : 0);
  await kindSelect.selectOption('in_present').catch(async () => { await card.locator('select').last().selectOption('in_present').catch(() => {}); });
  const dates = card.locator('input[type="date"]');
  await dates.nth(0).fill('2026-11-10').catch(() => {});
  await dates.nth(1).fill('2026-11-20').catch(() => {});
  await p.waitForTimeout(900);
  await card.scrollIntoViewIfNeeded().catch(() => {});
  await p.waitForTimeout(400);
  if (mobile) {
    await p.getByText('محسوب', { exact: true }).first().scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/h-${tag}-computed.png` });
  } else {
    await card.screenshot({ path: `${OUT}/h-${tag}-computed.png` }).catch(async () => { await p.screenshot({ path: `${OUT}/h-${tag}-computed.png` }); });
  }
  const body = await card.innerText().catch(() => '');
  const computedLine = (body.match(/[^\n]*محسوب[^\n]*/g) || []).slice(0, 3);
  const dateLine = (body.match(/\d{4}-\d{2}-\d{2}|\d{1,2}\s*[^\n]{0,20}2026/g) || []).slice(0, 4);
  console.log(tag, 'computed:', JSON.stringify(computedLine), 'dates:', JSON.stringify(dateLine));

  // الرفض: مسح تاريخ البداية
  await dates.nth(0).fill('').catch(() => {});
  await p.waitForTimeout(900);
  if (mobile) {
    await p.getByText('موقوف لنقص بيانات', { exact: true }).first().scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/h-${tag}-refused.png` });
  } else {
    await card.screenshot({ path: `${OUT}/h-${tag}-refused.png` }).catch(() => {});
  }
  // شاشة البحث بعد شيل كارت الميعاد المولّد
  const researcher = p.getByText('المواعيد والمدد بتتحسب في', { exact: false }).first();
  if (await researcher.count()) {
    await researcher.scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${OUT}/h-${tag}-researcher.png` });
  }
  const body2 = await card.innerText().catch(() => '');
  const refusal = (body2.match(/[^\n]*(نقص بيانات|موقوف)[^\n]*/g) || []).slice(0, 3);
  console.log(tag, 'refusal:', JSON.stringify(refusal));
  await ctx.close();
}

await shoot({ width: 1440, height: 900, tag: 'desktop' });
await shoot({ width: 412, height: 915, tag: 'phone', mobile: true });
await browser.close();
office.stop();
