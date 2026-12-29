/**
 * الذكاء الأونلاين (OpenAI) بعد شيل الموديل المحلي:
 *  - مفيش مفتاح = 409 AI_NO_KEY ورسالة عربية، وكارت في شاشة الذكاء.
 *  - المفتاح بيتقفل على القرص، وما بيرجعش كامل، وما بيتكتبش في أي سجل.
 *  - «اتصال وفحص» شغال، والتوليد بيرد من المزوّد (سيرفر https محلي بيحاكي
 *    OpenAI في الاختبار ده).
 *  - مفتاح غلط على OpenAI الحقيقي = 401 AI_KEY_REJECTED برسالة مفهومة.
 *  - /api/ai/config و /api/ai/retry و /api/ai/verify اتشالوا خلاص.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { startOffice, openScreen, pairDevice, sleep } from './harness.mjs';

const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try {
    fs.mkdirSync(wanted, { recursive: true });
    return wanted;
  } catch {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-'));
  }
})();

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

const SECRET_KEY = 'sk-test-TESTKEY-9f8e7d6c5b4a';
const MODEL = 'gpt-4o-mini';

// شهادة مؤقتة للسيرفر المحلي (بيحاكي OpenAI على https).
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-provider-'));
const keyPath = path.join(work, 'key.pem');
const certPath = path.join(work, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });

const seen = [];
const stub = https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, (req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    seen.push({ url: req.url, auth: req.headers.authorization || '', body });
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: MODEL }] }));
      return;
    }
    if (req.url.endsWith('/chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'رد من مزوّد الاختبار' } }] }));
      return;
    }
    res.writeHead(404).end('{}');
  });
});
const stubPort = await new Promise((resolve) => stub.listen(0, '127.0.0.1', () => resolve(stub.address().port)));
const stubBase = `https://127.0.0.1:${stubPort}/v1`;

const office = await startOffice({
  role: 'general_manager',
  port: 4060 + Math.floor(Math.random() * 30),
  env: { LEGALAI_STORE_KEY: crypto.randomBytes(32).toString('hex'), NODE_TLS_REJECT_UNAUTHORIZED: '0' },
});

const api = async (method, p, body) => {
  const res = await fetch(office.base + p, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-legalai-office-ui': office.officeUiSecret || '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* مش JSON */ }
  return { status: res.status, json, text };
};

let browser = null;
try {
  // 1) من غير مفتاح
  const status = await api('GET', '/api/ai/status');
  check('الحالة: مفيش مفتاح', status.json?.provider?.configured === false, JSON.stringify(status.json?.provider));
  const noKey = await api('POST', '/api/ai', { prompt: 'اكتب سطر' });
  check('التوليد من غير مفتاح 409 AI_NO_KEY', noKey.status === 409 && noKey.json?.error === 'AI_NO_KEY', `HTTP ${noKey.status} ${noKey.json?.error || ''}`);
  check('رسالة عربية واضحة', /مفتاح OpenAI/.test(String(noKey.json?.message || '')), String(noKey.json?.message || '').slice(0, 90));

  // 2) شاشة الذكاء: كارت «محتاج مفتاح» + لقطة الإعدادات (من غير مفتاح)
  browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1366, height: 1400 },
    deviceScaleFactor: 2,
    extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {},
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await openScreen(page, 'الذكاء القضائي');
  await sleep(2500);
  const noKeyCard = page.locator('[data-ai-no-key-card="1"]');
  await noKeyCard.waitFor({ state: 'attached', timeout: 20000 });
  check('كارت «الذكاء محتاج مفتاح» ظاهر في شاشة الذكاء', (await noKeyCard.count()) === 1);
  const cardText = (await noKeyCard.innerText()).replace(/\s+/g, ' ');
  check('الكارت بيقول السبب', /مفتاح OpenAI/.test(cardText), cardText.slice(0, 90));
  await noKeyCard.scrollIntoViewIfNeeded();
  await sleep(400);
  const cardShot = path.join(SHOTS, 'ai-no-key-card.png');
  await noKeyCard.screenshot({ path: cardShot });
  console.log('SHOT', cardShot);

  await openScreen(page, 'إعدادات المستخدم');
  await sleep(1500);
  const panel = page.locator('[data-ai-provider-panel="1"]');
  await panel.waitFor({ state: 'attached', timeout: 20000 });
  await panel.scrollIntoViewIfNeeded();
  await sleep(600);
  const settingsNoKey = path.join(SHOTS, 'ai-provider-settings-no-key.png');
  await panel.screenshot({ path: settingsNoKey });
  console.log('SHOT', settingsNoKey);
  check('القسم فيه تحذير خروج البيانات', (await panel.locator('[data-ai-provider-warning="1"]').count()) === 1);

  // 3) حفظ المفتاح بس: العنوان يفضل الافتراضي (OpenAI) والموديل الافتراضي،
  // فاللقطة بتطلع من حالة نظيفة مش من سيرفر اختبار.
  const savedProvider = await api('POST', '/api/ai/provider', { apiKey: SECRET_KEY });
  check('حفظ المزوّد والمفتاح', savedProvider.status === 200 && savedProvider.json?.provider?.configured === true, `HTTP ${savedProvider.status}`);
  check('المفتاح مقنّع في الرد', !savedProvider.text.includes(SECRET_KEY) && String(savedProvider.json?.provider?.keyMask || '').startsWith('••••'), String(savedProvider.json?.provider?.keyMask || ''));

  const keyFile = path.join(office.dataDir, 'ai-provider-keys.json');
  const onDisk = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : '';
  check('ملف المفاتيح موجود ومقفول', Boolean(onDisk) && !onDisk.includes(SECRET_KEY) && !onDisk.includes('TESTKEY'));
  check('المفتاح مش في المخزن', !fs.readFileSync(path.join(office.dataDir, '.office_sync_db.json'), 'utf8').includes(SECRET_KEY));

  // 3ب) لقطة الإعدادات بعد ربط المفتاح، بالعنوان الافتراضي
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await openScreen(page, 'إعدادات المستخدم');
  await sleep(1500);
  const panelReady = page.locator('[data-ai-provider-panel="1"]');
  await panelReady.waitFor({ state: 'attached', timeout: 20000 });
  await panelReady.scrollIntoViewIfNeeded();
  await sleep(600);
  const settingsReady = path.join(SHOTS, 'ai-provider-settings.png');
  await panelReady.screenshot({ path: settingsReady });
  console.log('SHOT', settingsReady);
  const panelText = (await panelReady.innerText()).replace(/\s+/g, ' ');
  check('الشاشة بتقول مربوط', /مربوط بمفتاحك/.test(panelText), panelText.slice(0, 80));
  check('العنوان الافتراضي OpenAI', (await panelReady.locator('[data-ai-provider-base-url="1"]').inputValue()) === 'https://api.openai.com/v1');
  check('المفتاح مش ظاهر في الشاشة', !panelText.includes(SECRET_KEY));

  // 4) اتصال وفحص + توليد على سيرفر الاختبار
  await api('POST', '/api/ai/provider', { baseUrl: stubBase, model: MODEL });
  const tested = await api('POST', '/api/ai/provider/test', {});
  check('اتصال وفحص شغال', tested.status === 200 && tested.json?.test?.ok === true, JSON.stringify(tested.json?.test));
  const generated = await api('POST', '/api/ai', { prompt: 'اكتب سطر' });
  check('التوليد بيرد من المزوّد', generated.status === 200 && String(generated.json?.text || '').includes('رد من مزوّد الاختبار'), `HTTP ${generated.status} ${String(generated.json?.text || '').slice(0, 60)}`);
  check('الطلب بيروح بمفتاح المستخدم', seen.some((s) => s.auth === `Bearer ${SECRET_KEY}`));

  check('صفحة الإعدادات من غير أخطاء', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));

  // 6) مفتاح غلط على OpenAI الحقيقي
  await api('POST', '/api/ai/provider', { baseUrl: 'https://api.openai.com/v1', model: MODEL, apiKey: 'sk-wrong-key-for-the-test-000000' });
  const rejected = await api('POST', '/api/ai', { prompt: 'اكتب سطر' });
  check('مفتاح غلط = 401 AI_KEY_REJECTED', rejected.status === 401 && rejected.json?.error === 'AI_KEY_REJECTED', `HTTP ${rejected.status} ${rejected.json?.error || ''}`);
  check('رسالة المفتاح المرفوض بالعربي', /رفض المفتاح/.test(String(rejected.json?.message || '')), String(rejected.json?.message || '').slice(0, 80));

  // 7) المسارات القديمة اتشالت
  for (const [p, body] of [['/api/ai/config', { model: 'x' }], ['/api/ai/retry', {}], ['/api/ai/verify', {}]]) {
    const r = await api('POST', p, body);
    check(`${p} اتشال (404)`, r.status === 404, `HTTP ${r.status}`);
  }

  // 7أ) أنواع الطلبات: مقفولة افتراضيًا، والتفعيل بيفتح الصياغة للنوع ده بس
  // بنرجّع مزوّد الاختبار الأول: خطوة المفتاح الغلط غيّرته.
  await api('POST', '/api/ai/provider', { baseUrl: stubBase, model: MODEL, apiKey: SECRET_KEY });
  const typesInitial = await api('GET', '/api/ai/requests');
  check('أنواع الطلبات مقفولة افتراضيًا', Array.isArray(typesInitial.json?.enabled) && typesInitial.json.enabled.length === 0, JSON.stringify(typesInitial.json?.enabled));

  const switches = await page.locator('[data-ai-request-type]').count();
  check('مفاتيح أنواع الطلبات ظاهرة في الإعدادات', switches > 0, `${switches} نوع`);
  const firstType = switches > 0 ? await page.locator('[data-ai-request-type]').first().getAttribute('data-ai-request-type') : '';
  const disabledDraft = await api('POST', '/api/ai/requests/draft', { category: firstType || 'توكيلات', title: 'طلب' });
  check('صياغة نوع مقفول مرفوضة', disabledDraft.status === 403 && disabledDraft.json?.error === 'AI_REQUEST_TYPE_DISABLED', `HTTP ${disabledDraft.status} ${disabledDraft.json?.error || ''}`);

  const enabledTypes = await api('POST', '/api/ai/requests', { enabled: [firstType] });
  check('تفعيل نوع طلب', enabledTypes.status === 200 && enabledTypes.json?.enabled?.includes(firstType), `HTTP ${enabledTypes.status}`);
  const enabledDraft = await api('POST', '/api/ai/requests/draft', { category: firstType, title: 'طلب إداري', templateBody: 'قالب' });
  check('صياغة النوع المفعّل شغالة', enabledDraft.status === 200 && String(enabledDraft.json?.text || '').includes('رد من مزوّد الاختبار'), `HTTP ${enabledDraft.status}`);
  await api('POST', '/api/ai/requests', { enabled: [] });

  // 7ب) جهاز مربوط: حالة الذكاء لازم تتقرا بتوكنه (كانت 401 على التليفون)
  const paired = await pairDevice(office, { uid: 'u_ui', role: 'general_manager' });
  const devStatus = await fetch(`${office.base}/api/ai/status`, { headers: paired.headers });
  const devBody = await devStatus.json().catch(() => ({}));
  check('جهاز مربوط يقرا حالة الذكاء', devStatus.status === 200 && Boolean(devBody?.provider), `HTTP ${devStatus.status} pair=${paired.pairStatus} ${paired.pairError}`);
  const devProvider = await fetch(`${office.base}/api/ai/provider`, { headers: paired.headers });
  check('جهاز مربوط يقرا إعداد المزوّد', devProvider.status === 200, `HTTP ${devProvider.status}`);
  // لوب-باك من غير سر المكتب = جهاز المكتب نفسه (نفس قاعدة /api/sync)،
  // فالرفض الحقيقي بيبان لجهاز على الشبكة من غير توكن — مش متقاس هنا.
  const devAnon = await fetch(`${office.base}/api/ai/status`, { headers: { 'x-legalai-device-id': 'ghost-device' } });
  check('لوب-باك بلا سر = سلطة جهاز المكتب (زي /api/sync)', devAnon.status === 200, `HTTP ${devAnon.status}`);

  // 8) المفتاح مش في سجل الأعطال
  const crashPath = path.join(office.dataDir, 'crash.log');
  const crash = fs.existsSync(crashPath) ? fs.readFileSync(crashPath, 'utf8') : '';
  check('المفتاح مش في سجل الأعطال', !crash.includes(SECRET_KEY) && !crash.includes('TESTKEY'));
} catch (err) {
  check('السيناريو كمل للآخر', false, String(err?.stack || err).slice(0, 600));
} finally {
  try { await browser?.close(); } catch { /* اتقفل */ }
  try { office.child.kill('SIGKILL'); } catch { /* gone */ }
  stub.close();
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} passed`);
  process.exit(failed ? 1 : 0);
}
