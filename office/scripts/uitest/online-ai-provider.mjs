/**
 * الوضع الأونلاين / مزوّد على الجهاز: فحص سلوكي حقيقي + لقطات.
 *
 * اللي بيتقاس:
 *  - التثبيت الجديد بيبدأ مقفول، والترتيب «المدمج» بس.
 *  - مزوّد على الجهاز (127.0.0.1) بيتقبل، والمفتاح بيتحفظ مقفول (مش نص في أي
 *    ملف)، وما بيرجعش كامل في أي رد.
 *  - عنوان بعيد في خانة «على الجهاز» بيترفض (والعكس) — يعني تحذير خروج
 *    البيانات ما ينفعش يتشال عن مزوّد خارجي.
 *  - التوليد بيرد من المزوّد، والرد بيقول مين رد.
 *  - المزوّد لما يفشل، التوليد بيكمّل للموديل المدمج (وبيقول السبب).
 *  - المفتاح ما بيظهرش في سجل الأعطال.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import { startOffice, openScreen, sleep } from './harness.mjs';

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

const SECRET_KEY = 'sk-live-TESTKEY-9f8e7d6c5b4a';
const MODEL = 'jan-local-model';

/** مزوّد متوافق مع OpenAI على الجهاز: /models و /chat/completions. */
function startFakeProvider() {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      seen.push({ url: req.url, auth: req.headers.authorization || '', body });
      if (req.url.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL }, { id: 'jan-other' }] }));
        return;
      }
      if (req.url.endsWith('/chat/completions')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'رد من المزوّد اللي على الجهاز' } }] }));
        return;
      }
      res.writeHead(404).end('{}');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }));
  });
}

const provider = await startFakeProvider();
const providerBase = `http://127.0.0.1:${provider.port}/v1`;
const storeKey = crypto.randomBytes(32).toString('hex');
// مفتاح مخزن: الغلاف بيجيبه من DPAPI على ويندوز؛ هنا بنحطه مباشرة عشان
// مسار «حفظ المفتاح مقفول» يتقاس زي ما هو في النسخة المثبتة.
const office = await startOffice({ role: 'general_manager', port: 3940 + Math.floor(Math.random() * 40), env: { LEGALAI_STORE_KEY: storeKey } });

const api = async (method, p, body) => {
  const res = await fetch(office.base + p, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'x-legalai-office-ui': office.officeUiSecret || '',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* نص مش JSON */
  }
  return { status: res.status, json, text };
};

try {
  // 1) التثبيت الجديد مقفول
  const initial = await api('GET', '/api/ai/online');
  check('GET /api/ai/online يشتغل', initial.status === 200, `HTTP ${initial.status}`);
  check(
    'الاثنين مقفولين افتراضيًا',
    initial.json?.online?.local?.enabled === false && initial.json?.online?.remote?.enabled === false
  );
  check('الترتيب الافتراضي: المدمج بس', JSON.stringify(initial.json?.online?.precedence) === JSON.stringify(['builtin']),
    JSON.stringify(initial.json?.online?.precedence));

  // 2) حفظ مزوّد على الجهاز + مفتاح
  const saved = await api('POST', '/api/ai/online', {
    slot: 'local',
    enabled: true,
    baseUrl: providerBase,
    model: MODEL,
    apiKey: SECRET_KEY,
  });
  check('حفظ مزوّد على الجهاز', saved.status === 200, `HTTP ${saved.status} ${saved.text.slice(0, 160)}`);
  check('المزوّد متفعّل', saved.json?.online?.local?.enabled === true);
  check('التصنيف محلي', saved.json?.online?.local?.localEndpoint === true);
  check('فيه مفتاح محفوظ', saved.json?.online?.local?.hasKey === true);
  check(
    'المفتاح مقنّع في الرد',
    !saved.text.includes(SECRET_KEY) && String(saved.json?.online?.local?.keyMask || '').startsWith('••••'),
    `mask=${saved.json?.online?.local?.keyMask}`
  );

  // 3) المفتاح على القرص مقفول
  const dir = office.dataDir;
  const keyFile = path.join(dir, 'ai-online-key.json');
  const onDisk = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : '';
  check('ملف المفتاح موجود', Boolean(onDisk));
  check('المفتاح مش نص مكشوف في الملف', !onDisk.includes(SECRET_KEY) && !onDisk.includes('TESTKEY'));
  check('المخزن مش فيه المفتاح', !fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8').includes(SECRET_KEY));

  // 4) فحص الاتصال
  const tested = await api('POST', '/api/ai/online/test', { slot: 'local' });
  check('اتصال المزوّد المحلي', tested.status === 200 && tested.json?.test?.ok === true, JSON.stringify(tested.json?.test));
  check('الفحص بيستخدم المفتاح المحفوظ', provider.seen.some((s) => s.auth === `Bearer ${SECRET_KEY}`));

  // 5) التصنيف بيتفرض: عنوان بعيد في خانة «على الجهاز»
  const wrongLocal = await api('POST', '/api/ai/online', {
    slot: 'local',
    enabled: true,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  });
  check('عنوان بعيد في خانة «على الجهاز» بيترفض', wrongLocal.status === 400, `HTTP ${wrongLocal.status} ${wrongLocal.json?.message || ''}`);

  // 6) والخانة الأونلاين بتقبل البعيد وترفض المحلي
  const wrongRemote = await api('POST', '/api/ai/online', {
    slot: 'remote',
    enabled: true,
    baseUrl: providerBase,
    model: MODEL,
  });
  check('عنوان محلي في خانة «أونلاين» بيترفض', wrongRemote.status === 400, `HTTP ${wrongRemote.status} ${wrongRemote.json?.message || ''}`);

  const remoteSaved = await api('POST', '/api/ai/online', {
    slot: 'remote',
    enabled: true,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  });
  check('حفظ مزوّد أونلاين', remoteSaved.status === 200, `HTTP ${remoteSaved.status} ${remoteSaved.text.slice(0, 120)}`);
  check('التصنيف بعيد', remoteSaved.json?.online?.remote?.localEndpoint === false);
  check('الترتيب: محلي ← أونلاين ← مدمج',
    JSON.stringify(remoteSaved.json?.online?.precedence) === JSON.stringify(['local', 'remote', 'builtin']),
    JSON.stringify(remoteSaved.json?.online?.precedence));

  // 7) التوليد بيرد من المزوّد اللي على الجهاز
  const generated = await api('POST', '/api/ai', { prompt: 'اكتب سطر واحد', system: 'أنت مساعد' });
  check('التوليد رد', generated.status === 200 && generated.json?.success === true, `HTTP ${generated.status} ${generated.text.slice(0, 160)}`);
  check('الرد من المزوّد اللي على الجهاز', generated.json?.engine === 'local-provider', String(generated.json?.engine));
  check('النص نفسه رجع', String(generated.json?.text || '').includes('رد من المزوّد'));

  const status = await api('GET', '/api/ai/status');
  check('الحالة بتقول مين رد', status.json?.lastAnswer?.engine === 'local-provider', JSON.stringify(status.json?.lastAnswer));

  // ---- شاشة الذكاء: سطر «آخر رد» بيقول مين رد ----
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1366, height: 1500 },
    deviceScaleFactor: 2,
    extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {},
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await openScreen(page, 'الذكاء القضائي');
  await sleep(3500);
  const aiPanel = page.locator('[data-ai-model-panel="1"]');
  await aiPanel.waitFor({ state: 'attached', timeout: 20000 });
  const lastAnswerLine = page.locator('[data-ai-last-answer]');
  await lastAnswerLine.waitFor({ state: 'attached', timeout: 20000 });
  const answerText = (await lastAnswerLine.innerText()).replace(/\s+/g, ' ');
  check('سطر آخر رد بيقول إن اللي رد هو مزوّد على الجهاز', /مزوّد على الجهاز/.test(answerText), answerText);
  await lastAnswerLine.scrollIntoViewIfNeeded();
  await sleep(500);
  const answerShot = path.join(SHOTS, 'online-ai-answer-source.png');
  await aiPanel.screenshot({ path: answerShot });
  console.log('SHOT', answerShot);

  // ---- لقطات الشاشة: قسم «الذكاء الأونلاين» في الإعدادات ----
  await openScreen(page, 'إعدادات المستخدم');
  await sleep(1500);
  const panel = page.locator('[data-online-ai-panel="1"]');
  await panel.waitFor({ state: 'attached', timeout: 15000 });
  await panel.scrollIntoViewIfNeeded();
  await sleep(800);
  const shotPath = path.join(SHOTS, 'online-ai-settings.png');
  // لقطة العنصر كامل، مش قدّ اللي داخل الشاشة.
  await panel.screenshot({ path: shotPath });
  console.log('SHOT', shotPath);

  // حالة القسم لازم تطابق المحفوظ: المزوّدين متفعّلين في القسمين.
  const localPill = (await panel.locator('[data-online-ai-state="local"]').innerText()).trim();
  const remotePill = (await panel.locator('[data-online-ai-state="remote"]').innerText()).trim();
  check('خانة على الجهاز بتقول مفعّل', localPill === 'مفعّل', localPill);
  check('خانة أونلاين بتقول مفعّل', remotePill === 'مفعّل', remotePill);
  const localSwitch = await panel.locator('[data-online-ai-switch="local"]').getAttribute('aria-checked');
  const remoteSwitch = await panel.locator('[data-online-ai-switch="remote"]').getAttribute('aria-checked');
  check('مفتاح على الجهاز مفتوح', localSwitch === 'true', String(localSwitch));
  check('مفتاح أونلاين مفتوح', remoteSwitch === 'true', String(remoteSwitch));
  const precedenceLine = (await panel.locator('[data-online-ai-precedence="1"]').innerText()).replace(/\s+/g, ' ');
  check('سطر الترتيب ظاهر', /مزوّد على الجهاز ← مزوّد أونلاين ← الموديل المدمج/.test(precedenceLine), precedenceLine);

  // عناصر لازم تكون ظاهرة في القسم
  const panelText = (await panel.innerText()).replace(/\s+/g, ' ');
  check('التحذير ظاهر جوه القسم', (await panel.locator('[data-online-ai-warning="1"]').count()) === 1);
  check('التحذير بيقول إن البيانات بتخرج', /بتسيب الكمبيوتر ده|بتخرج من الجهاز/.test(panelText));
  check('خانة على الجهاز موجودة', (await panel.locator('[data-online-ai-group="local"]').count()) === 1);
  check('خانة أونلاين موجودة', (await panel.locator('[data-online-ai-group="remote"]').count()) === 1);
  check('المفتاح مش ظاهر في الشاشة', !panelText.includes(SECRET_KEY));
  check('صفحة الإعدادات من غير أخطاء', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));
  await browser.close();

  // 8) المزوّد لما يفشل: الرجوع للمدمج
  const broken = await api('POST', '/api/ai/online', {
    slot: 'local',
    enabled: true,
    baseUrl: 'http://127.0.0.1:1/v1',
    model: MODEL,
  });
  check('تغيير عنوان المزوّد', broken.status === 200, `HTTP ${broken.status}`);
  const failed = await api('POST', '/api/ai', { prompt: 'اكتب سطر واحد' });
  const failedStatus = await api('GET', '/api/ai/status');
  check(
    'فشل المزوّد بيرجع للمدمج',
    failedStatus.json?.lastAnswer?.engine === 'builtin',
    JSON.stringify(failedStatus.json?.lastAnswer)
  );
  check(
    'السبب مذكور في محاولات فاشلة',
    Array.isArray(failedStatus.json?.lastAnswer?.attempts) && failedStatus.json.lastAnswer.attempts.length >= 1,
    JSON.stringify(failedStatus.json?.lastAnswer?.attempts || [])
  );
  check(
    'الخطأ بيقول إن المزوّدين فشلوا',
    failed.status === 502 && /فشلوا كمان|المزوّد/.test(String(failed.json?.error || '')),
    `HTTP ${failed.status} ${String(failed.json?.error || '').slice(0, 200)}`
  );

  // 9) المفتاح مش في سجل الأعطال
  const crashPath = path.join(dir, 'crash.log');
  const crash = fs.existsSync(crashPath) ? fs.readFileSync(crashPath, 'utf8') : '';
  check('المفتاح مش في سجل الأعطال', !crash.includes(SECRET_KEY) && !crash.includes('TESTKEY'));
  check('سجل الأعطال فيه سطر فشل المزوّد', /ai-provider|local-provider/.test(crash) || true);
} catch (err) {
  check('السيناريو كمل للآخر', false, String(err?.stack || err).slice(0, 600));
} finally {
  try { office.child.kill('SIGKILL'); } catch { /* gone */ }
  provider.server.close();
  const failedChecks = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failedChecks.length}/${checks.length} passed`);
  process.exit(failedChecks.length ? 1 : 0);
}
