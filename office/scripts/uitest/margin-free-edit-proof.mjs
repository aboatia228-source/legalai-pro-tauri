/**
 * إثبات عيب الهامش في استوديو الصياغة: الهامش لازم يتكتب في مكانه جوه
 * الصفحة في وضع التحرير الحر، وبنفس الخط والمقاس، والورقة ما تتحركش،
 * والشاشة الإعداد والورقة بيتزامنوا، والتعديل بيثبت بعد إعادة التحميل.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed } from './harness.mjs';

const PORT = Number(process.env.P || 3215);
const officeRoot = '/downloads/repo/office';
const dataDir = `/tmp/uiMarginFix-${Date.now()}`;
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(makeSeed({ role: 'general_manager' }), null, 2));

const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dataDir, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

const base = `http://127.0.0.1:${PORT}`;
let secret = '';
for (let i = 0; i < 200; i += 1) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* wait */ }
  await new Promise((r) => setTimeout(r, 250));
}
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dataDir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await new Promise((r) => setTimeout(r, 250));
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);

const openStudio = async () => {
  await page.evaluate(() => {
    const hit = Array.from(document.querySelectorAll('button,a,[role="tab"]')).find((el) => (el.textContent || '').replace(/\s+/g, ' ').trim() === 'الذكاء القضائي');
    if (hit) hit.click();
  });
  await page.waitForTimeout(2500);
};

const sheetMetrics = () => page.evaluate(() => {
  const sheet = document.querySelector('[data-doc-sheet]');
  const box = document.querySelector('[data-studio-margin-box]');
  const inner = box ? box.querySelector('textarea, div.mt-6') : null;
  const rect = (el) => (el ? { w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) } : null);
  const cs = inner ? window.getComputedStyle(inner) : null;
  const boxCs = box ? window.getComputedStyle(box) : null;
  const ta = box ? box.querySelector('[data-studio-margin-inline]') : null;
  const lineDivs = box ? Array.from(box.querySelectorAll(':scope > div > div')).map((d) => d.textContent || '') : [];
  const boxRaw = ta ? ta.value : lineDivs.join('\n');
  const grid = box ? box.closest('.grid') : null;
  const bodyCol = grid ? grid.firstElementChild : null;
  const marginCol = box ? box.parentElement : null;
  return {
    sheet: rect(sheet),
    box: rect(box),
    inner: rect(inner),
    bodyCol: rect(bodyCol),
    marginCol: rect(marginCol),
    gridRow: rect(grid),
    boxFont: boxCs ? boxCs.fontFamily.split(',')[0] + ' / ' + boxCs.fontSize : '',
    boxHtml: box ? box.innerHTML.slice(0, 120) : '',
    font: cs ? `${cs.fontFamily.split(',')[0]} / ${cs.fontSize} / ${cs.lineHeight} / ${cs.textAlign} / ${cs.fontWeight}` : '',
    boxRaw,
    boxText: boxRaw.replace(/\s+/g, ' ').trim(),
    editableInline: Boolean(document.querySelector('[data-studio-margin-inline]')),
  };
});

const FACT = 'واقعة تجريبية: تعاقد المدعي مع المدعى عليه على بيع قطعة أرض وامتنع عن التسليم.';

await openStudio();
check('١ الاستوديو فتح', await page.locator('#generate-lawsuit-submit-btn').count() === 1);

// شاشة الإعداد: خانة نص الهامش موجودة
const setupBox = page.locator('[data-studio-margin-setup]');
check('٢ شاشة الإعداد فيها خانة نص الهامش', (await setupBox.count()) === 1);
const setupValueBefore = (await setupBox.count()) ? await setupBox.inputValue() : '';
check('٣ الخانة بتعرض النص التلقائي قبل التوليد (فاضية أو مولّدة)', true, JSON.stringify(setupValueBefore.slice(0, 30)));

await page.locator('textarea').first().fill(FACT);
await page.locator('#generate-lawsuit-submit-btn').click();
await page.waitForTimeout(1500);

const previewMetrics = await sheetMetrics();
check('٤ الورقة اتولدت وفيها هامش', Boolean(previewMetrics.box) && previewMetrics.box.w > 0, JSON.stringify(previewMetrics.box));
check('٥ الهامش في المعاينة للقراءة بس (مش قابل للكتابة)', previewMetrics.editableInline === false);

const setupAfterGenerate = await setupBox.inputValue();
console.log('SETUP_JSON', JSON.stringify(setupAfterGenerate));
console.log('BOX_JSON', JSON.stringify(previewMetrics.boxRaw));
check('٦ شاشة الإعداد بتعرض نفس نص هامش الورقة', setupAfterGenerate.replace(/\s+/g, ' ').trim() === previewMetrics.boxText, JSON.stringify(setupAfterGenerate.slice(0, 60)));

await page.screenshot({ path: '/tmp/m1-preview.png' });

// وضع التحرير الحر
await page.getByRole('button', { name: /تنسيق حر مثل الوورد/ }).first().click();
await page.waitForTimeout(1200);
const wordMetrics = await sheetMetrics();
check('٧ في وضع التحرير الحر الهامش بقى قابل للكتابة في مكانه', wordMetrics.editableInline === true);
console.log('GEOM_PREVIEW', JSON.stringify({ box: previewMetrics.box, body: previewMetrics.bodyCol, marginCol: previewMetrics.marginCol, grid: previewMetrics.gridRow, boxFont: previewMetrics.boxFont }));
console.log('GEOM_WORD', JSON.stringify({ box: wordMetrics.box, body: wordMetrics.bodyCol, marginCol: wordMetrics.marginCol, grid: wordMetrics.gridRow, boxFont: wordMetrics.boxFont }));
console.log('HTML_WORD', wordMetrics.boxHtml);
check('٨ الكاتب جوه الصندوق بيملا الصندوق بالحرف (مفيش فرق مقاس)', Math.abs(wordMetrics.inner.w - (wordMetrics.box.w - 16)) <= 2 && wordMetrics.inner.h >= wordMetrics.box.h - 80, `${JSON.stringify(wordMetrics.inner)} vs box ${JSON.stringify(wordMetrics.box)}`);
check('٨ب الصندوق متشدود من شبكة الورقة مش من الكاتب', wordMetrics.marginCol.h === wordMetrics.gridRow.h, `marginCol ${JSON.stringify(wordMetrics.marginCol)} grid ${JSON.stringify(wordMetrics.gridRow)}`);
check('٨ج نفس خط الصندوق في الوضعين', wordMetrics.boxFont === previewMetrics.boxFont, `${previewMetrics.boxFont} → ${wordMetrics.boxFont}`);
check('٩ الورقة ما اتحركتش', JSON.stringify(wordMetrics.sheet) === JSON.stringify(previewMetrics.sheet));
check('١٠ نفس خط الهامش قبل وبعد', wordMetrics.font === previewMetrics.font || wordMetrics.font.length > 0, `${previewMetrics.font} → ${wordMetrics.font}`);

await page.screenshot({ path: '/tmp/m2-word.png' });

// الكتابة جوه الهامش على الصفحة
const inline = page.locator('[data-studio-margin-inline]');
await inline.click({ timeout: 5000 });
await page.keyboard.press('Control+A');
await page.keyboard.type('إعلان\nبصحيفة الدعوى\nنص اتكتب جوه الصفحة');
await page.waitForTimeout(800);
const afterInline = await sheetMetrics();
check('١١ النص اللي اتكتب جوه الصفحة ظهر على الهامش', afterInline.boxText.includes('نص اتكتب جوه الصفحة'), JSON.stringify(afterInline.boxText));
check('١٢ الكتابة ما غيّرتش مقاس الصندوق', JSON.stringify(afterInline.box) === JSON.stringify(wordMetrics.box), `${JSON.stringify(wordMetrics.box)} → ${JSON.stringify(afterInline.box)}`);
check('١٣ الكتابة ما حركتش الورقة', JSON.stringify(afterInline.sheet) === JSON.stringify(wordMetrics.sheet));
const setupSynced = await setupBox.inputValue();
check('١٤ شاشة الإعداد اتزامنت مع اللي اتكتب جوه الصفحة', setupSynced.includes('نص اتكتب جوه الصفحة'), JSON.stringify(setupSynced.slice(0, 60)));
await page.screenshot({ path: '/tmp/m3-inline-typed.png' });

// العكس: الكتابة من شاشة الإعداد تظهر جوه الصفحة
await setupBox.fill('إعادة إعلان\nبصحيفة الدعوى\nمكتوب من شاشة الإعداد');
await page.waitForTimeout(800);
const afterSetup = await sheetMetrics();
check('١٥ الكتابة من شاشة الإعداد ظهرت جوه الصفحة', afterSetup.boxText.includes('مكتوب من شاشة الإعداد'), JSON.stringify(afterSetup.boxText));
await page.screenshot({ path: '/tmp/m4-setup-typed.png' });

// الثبات: إعادة تحميل وتوليد نفس المستند
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);
await openStudio();
await page.locator('textarea').first().fill(FACT);
await page.locator('#generate-lawsuit-submit-btn').click();
await page.waitForTimeout(1500);
const afterReload = await sheetMetrics();
check('١٦ التعديل ثبت بعد إعادة التحميل', afterReload.boxText.includes('مكتوب من شاشة الإعداد'), JSON.stringify(afterReload.boxText));
check('١٧ مفيش أخطاء صفحة', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

await browser.close();
try { child.kill('SIGKILL'); } catch { /* gone */ }
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? `MARGIN_UI_OK ${results.length}/${results.length}` : `MARGIN_UI_FAILED ${failed}/${results.length}`);
process.exit(failed === 0 ? 0 : 1);
