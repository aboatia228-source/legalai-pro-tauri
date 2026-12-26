/**
 * هارنس واجهة: بيفتح البرنامج المبني في متصفح حقيقي وبيتعامل معاه زي المستخدم.
 * كل تأكيد على اللي الشاشة بتقوله، مش على رد الـAPI.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const officeRoot = path.resolve(here, '../..');
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';


/** أول عنوان IPv4 حقيقي على الجهاز (زي ما صاحب المكتب بيختاره في شاشة الربط). */
function lanIpv4() {
  try {
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a && a.family === 'IPv4' && !a.internal) return String(a.address);
      }
    }
  } catch { /* ignore */ }
  return '';
}

export function makeSeed({ role = 'general_manager', branchId = 'main', extraUsers = [], devices = [], clients = [], cases = [], sessions = [], branches = null } = {}) {
  const now = Date.now();
  return {
    users: [{ uid: 'u_ui', email: 'ui@office.example', displayName: 'مستخدم الاختبار', role, branchId, disabled: false, deviceIds: ['pc_local'] }, ...extraUsers],
    lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_ui', role, branchId, lawyerId: 'u_ui', lawyerName: 'مستخدم الاختبار', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: new Date(now - 86400000).toISOString() },
      // أجهزة التليفون: بلا حساب مرتبط، الدور نفسه هو اللي بيحدد الهوية (زي جهاز مربوط بدوره).
      ...devices.map((d) => ({ branchId, lawyerName: 'مستخدم الاختبار', isActive: true, status: 'active', pairedAt: new Date(now - 3600000).toISOString(), ...d }))],
    clients: clients, cases: cases, sessions: sessions, documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
    ...(branches ? { branches } : {}),
    pendingApprovals: [], pendingConflicts: [], auditLog: [],
    // المكتب في الاختبار «مضبوط»: صاحب المكتب اختار عنوان الاستماع (عنوان
    // الشبكة المحلية) زي ما بيعمل من شاشة الربط. السيرفر مبقاش يسمع على
    // 0.0.0.0 افتراضيًا (مفيش تعريض عام)، فمن غير العنوان ده الأجهزة على
    // الشبكة ما توصلش — وده سلوك المنتج الصح، مش عيب في الاختبار.
    meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب القانوني الرئيسي', listenAddress: lanIpv4() },
    officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: new Date(now).toISOString(),
  };
}


/**
 * قتل أي سيرفر قديم سامع على نفس المنفذ قبل ما الاختبار يبدأ.
 * من غير الخطوة دي الاختبار بيكلّم سيرفر من جلسة قديمة بمجلد بيانات وسر
 * تانيين، والرقم اللي بيطلع مش رقم الكود اللي اتغيّر (حصل فعلًا: 31/39
 * مكان 38/39 على نفس الشجرة).
 */
function killStaleServersOnPort(port) {
  if (!port) return;
  try {
    for (const pid of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      let cmd = '';
      try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch { continue; }
      if (!cmd.includes('dist/server.cjs')) continue;
      let env = '';
      try { env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8'); } catch { env = ''; }
      const m = /(?:^|\0)PORT=(\d+)/.exec(env);
      if (!m || Number(m[1]) !== Number(port)) continue;
      try { process.kill(Number(pid), 'SIGKILL'); } catch { /* راح خلاص */ }
    }
  } catch { /* مش لينكس */ }
}

export async function startOffice({ role = 'general_manager', branchId = 'main', port, extraUsers = [], devices = [], clients = [], cases = [], sessions = [], branches = null, env = {} }) {
  killStaleServersOnPort(port);
  const dataDir = `/tmp/uiOffice-${role}-${Date.now()}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(makeSeed({ role, branchId, extraUsers, devices, clients, cases, sessions, branches }), null, 2));
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  // سر واجهة المكتب المحلي: الواجهة اللي بتتفتح في متصفح على جهاز المكتب بتحتاجه
  // (تطبيق المكتب بيحقنه لوحده). السكربتات بتقراه من مجلد البيانات زي ما التطبيق بيعمل.
  let officeUiSecret = '';
  try {
    const secretFile = path.join(dataDir, '.office_ui_secret');
    for (let i = 0; i < 40; i++) {
      if (fs.existsSync(secretFile)) { officeUiSecret = fs.readFileSync(secretFile, 'utf8').trim(); break; }
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch { /* مفيش سر */ }
  if (officeUiSecret) process.env.__LEGALAI_UI_SECRET = officeUiSecret;
  return { child, dataDir, log: () => log, base: `http://127.0.0.1:${port}`, lanBase: `http://${lanIp}:${port}`, officeUiSecret };
}

export async function openApp(base, { viewport = { width: 1440, height: 900 }, identity = null, officeHeader = true, mobile = false } = {}) {
  const browser = await chromium.launch();
  // متصفح على جهاز المكتب: بياخد هوية المكتب بالسر المحلي (زي تطبيق المكتب).
  // officeHeader=false معناه جهاز تاني (تليفون مربوط): هويته من التوكن بس،
  // وإلا السر المحلي بيخلي الهب يعامله كجهاز المكتب مهما كان التوكن.
  const extraHTTPHeaders = officeHeader && process.env.__LEGALAI_UI_SECRET
    ? { 'x-legalai-office-ui': process.env.__LEGALAI_UI_SECRET }
    : {};
  // mobile=true بيشغّل محاكاة جهاز حقيقي (isMobile + touch + DPR). من غيرها
  // المتصفح المكتبي بيرسم بـvisualViewport مختلف، فقياس «الشريط جوه الشاشة»
  // بيطلع غلط على تليفون سليم — حصل فعلًا مع الشريط السفلي، والمستخدم أكد
  // إنه ثابت عنده على جهازه (٢٤ ديسمبر).
  const page = await browser.newPage({ viewport, extraHTTPHeaders, ...(mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  if (identity) {
    // جهاز حقيقي: بنكتب هوية الجهاز بعد ما الصفحة تفتح (الأصل موجود)، وبعدين نعيد التحميل.
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.evaluate((id) => {
      window.localStorage.setItem('legalai_device_id', id.deviceId);
      window.localStorage.setItem('legalai_device_token', id.token);
      window.localStorage.setItem('legalai_auth_token', id.token);
    }, identity);
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('requestfailed', (req) => errors.push(`REQFAIL ${req.url().slice(0, 120)} — ${req.failure()?.errorText || ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('response', (r) => {
    if (r.status() < 400) return;
    // طلب قبل ما الجهاز ياخد توكنه بيرجّع 401/403 — ده سباق تحميل، مش خطأ
    // برنامج: الصفحة بتطلب قبل ما التوكن يتقرا من التخزين وبتعيد بعدها.
    // بنعدّ الرفض بس لو الطلب كان معاه توكن أصلًا.
    const sentAuth = Boolean((r.request().headers() || {}).authorization);
    const path = r.url().replace(/^https?:\/\/[^/]+/, '');
    if ((r.status() === 401 || r.status() === 403) && !sentAuth) {
      errors.push(`HTTP ${r.status()} (بلا توكن، سباق تحميل) ${path}`);
      return;
    }
    errors.push(`HTTP ${r.status()} ${path}`);
  });
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  return { browser, page, errors };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** فتح شاشة من القائمة الجانبية بالنص. */
/**
 * فتح شاشة من القائمة.
 *
 * السبب المقاس للفشل القديم: `getByText(label).first()` كان بيلقط أول عنصر
 * فيه النص — وغالبًا عنوان أو ليبل على الشاشة الحالية، مش زر القائمة. النقرة
 * على عنصر مش قابل للنقر بتعمل timeout، والفحص كان بيقول «الشاشة مش في
 * القائمة» وهي موجودة. دلوقتي بندوّر على عناصر التنقل نفسها الأول (البار
 * السفلي، الشريط الجانبي، الدرج)، وبعدها أي زر نصه مطابق بالظبط، وبعدها
 * أي عنصر ظاهر نصه مطابق. لو ملقاش حاجة بيرمي رسالة فيها اللي لقاه.
 */
export async function openScreen(page, label) {
  const exact = new RegExp('^' + String(label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  const zones = [
    '.app-bottombar button, .app-bottombar a',
    'aside button, aside a, nav button, nav a, [role="navigation"] button, [role="navigation"] a',
    '[role="tab"]',
    'button, a',
  ];
  for (const zone of zones) {
    const loc = page.locator(zone).filter({ hasText: exact, exact: true });
    const count = await loc.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const item = loc.nth(i);
      if (!(await item.isVisible().catch(() => false))) continue;
      try {
        await item.click({ timeout: 8000 });
        await page.waitForTimeout(1200);
        return;
      } catch { /* جرّب اللي بعده */ }
    }
  }
  // الدرج: شاشات كتير جوه «المزيد» — بنفتحه ونحاول تاني قبل ما نحكم.
  const more = page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: /^المزيد$/, exact: true });
  if (await more.count().catch(() => 0)) {
    await more.first().click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1000);
    for (const zone of zones) {
      const loc = page.locator(zone).filter({ hasText: exact, exact: true });
      const count = await loc.count().catch(() => 0);
      for (let i = 0; i < count; i += 1) {
        const item = loc.nth(i);
        if (!(await item.isVisible().catch(() => false))) continue;
        try {
          await item.click({ timeout: 8000 });
          await page.waitForTimeout(1200);
          return;
        } catch { /* كمل */ }
      }
    }
  }
  // آخر محاولة: أي عنصر نصه مطابق بالظبط وبيبان.
  const fallback = page.getByText(label, { exact: true });
  const n = await fallback.count().catch(() => 0);
  for (let i = 0; i < n; i += 1) {
    const item = fallback.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    try {
      await item.click({ timeout: 8000 });
      await page.waitForTimeout(1200);
      return;
    } catch { /* كمل */ }
  }
  throw new Error(`مفيش عنصر تنقل ظاهر اسمه «${label}» (لقيت ${n} عنصر بنفس النص، مفيش واحد قابل للنقر)`);
}

export async function screenText(page) {
  return (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
}

/** هيدر السر المحلي: أي برنامج على جهاز المكتب لازم يقدمه عشان ياخد هوية المكتب. */
export const officeSecretHeader = (office) => ({ 'x-legalai-office-ui': (office && office.officeUiSecret) || '' });

/**
 * مسار الربط اللي التليفون بيمشيه: رمز ربط من المكتب، وبعده pair-device.
 * بيرجع التوكن ومعاه هيدرز الجهاز جاهزة، عشان السكربتات ما تكررش نفس العشر
 * سطور في كل ملف.
 */
export async function pairDevice(office, { uid, role, branchId = 'main', deviceId } = {}) {
  const id = deviceId || `dev_${uid}`;
  const t = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) },
    body: JSON.stringify({ uid, role, branchId, displayName: uid }),
  });
  const tb = await t.json().catch(() => ({}));
  const p = await fetch(`${office.base}/api/access/pair-device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: id, code: tb.pairing?.code || tb.code, token: tb.payload?.token, deviceName: uid }),
  });
  const pb = await p.json().catch(() => ({}));
  const token = String(pb.deviceToken || '');
  return {
    uid,
    deviceId: id,
    token,
    pairStatus: p.status,
    pairError: pb.error || '',
    headers: {
      'Content-Type': 'application/json',
      'x-legalai-device-id': id,
      'x-device-id': id,
      Authorization: `Bearer ${token}`,
    },
  };
}

/** قراءة اللقطة من /api/sync بهوية جهاز، مع قوائم المعرّفات مرتبة. */
export async function readSnapshot(office, headers) {
  const r = await fetch(`${office.base}/api/sync`, { headers });
  const b = await r.json().catch(() => ({}));
  const ids = (list) => (list || []).map((x) => x.id || x.clientId || x.caseId).sort();
  return { status: r.status, body: b, clients: ids(b.clients), cases: ids(b.cases) };
}

/** دفع دفعة مزامنة من جهاز، مع الرفض بالاسم زي ما المكتب بيرجّعه. */


/** اللقطة الكاملة زي ما المكتب نفسه بيشوفها. */
export async function readOfficeSnapshot(office) {
  const r = await fetch(`${office.base}/api/sync`, { headers: officeSecretHeader(office) });
  return r.json().catch(() => ({}));
}

/**
 * تشغيل هب من بذرة على البورت: بيكتب `.office_sync_db.json` في مجلد مؤقت،
 * بيشغّل dist/server.cjs، بيستنى /api/health، وبيقرا سر واجهة المكتب.
 * نفس الخمسة والعشرين سطر اللي كانت مكتوبة في كل سكربت إثبات على حدة.
 */
export async function startSeededOffice({ seed, port, dataDir, captureLog = false } = {}) {
  killStaleServersOnPort(port);
  const dir = dataDir || `/tmp/office-seed-${port}-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  // نفس قاعدة makeSeed: العنوان اللي صاحب المكتب اختاره لازم يكون في المخزن،
  // وإلا السيرفر مش بيسمع على الشبكة (مفيش 0.0.0.0 افتراضي) والأجهزة ما توصلش.
  // لو الاختبار حدّد listenAddress بنفسه (حتى '') بنسيبه زي ما هو.
  const seedBase = seed || makeSeed();
  const seeded = { ...seedBase, meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب القانوني الرئيسي', listenAddress: lanIpv4(), ...(seedBase.meshConfig || {}) } };
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seeded, null, 2));
  // البورت لازم يكون فاضي الأول. سيرفر قديم من رَن اتقطع بيفضل سامع على البورت،
  // والاختبار بيقعد على بياناته هو — فالنتيجة بتبقى «أخضر» على صفر نداءات أو
  // «أحمر» على شاشة مش شاشتنا. حصل فعلًا (pid قديم على 4807).
  try {
    const probe = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (probe.ok) throw new Error(`PORT_BUSY: في سيرفر شغّال على ${port} قبل ما الاختبار يبدأ — اقفل العملية القديمة الأول (ss -ltnp | grep :${port})`);
  } catch (e) {
    if (String(e?.message || '').startsWith('PORT_BUSY')) throw e;
  }
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: captureLog ? ['ignore', 'pipe', 'pipe'] : 'ignore',
  });
  let childExited = '';
  child.on('exit', (code) => { childExited = `child exited code=${code}`; });
  let serverLog = '';
  if (captureLog) {
    child.stdout.on('data', (d) => { serverLog += d; });
    child.stderr.on('data', (d) => { serverLog += d; });
  }
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    if (childExited) throw new Error(`SERVER_START_FAILED على ${port}: ${childExited}`);
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
    await sleep(250);
  }
  let secret = '';
  for (let i = 0; i < 40; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
    await sleep(250);
  }
  return {
    base,
    port,
    dataDir: dir,
    child,
    // السيرفر ده اللي إحنا ولّدناه (startSeededOffice بيرفض البورت المشغول بـPORT_BUSY)،
    // فالنداءات اللي بتعدّ عليه نداءات حقيقية. الفلاج موجود عشان الرسائل تفرّق.
    reused: false,
    officeUiSecret: secret,
    lanBase: `http://127.0.0.1:${port}`,
    log: () => serverLog,
    stop: () => { try { child.kill('SIGKILL'); } catch { /* gone */ } },
  };
}

/**
 * عدّاد الفحوص الموحّد: نفس شكل سطر PASS/FAIL في كل سكربت،
 * والعدّاد في `state.failures` عشان السكربت يقرر بنفسه رقم الخروج.
 */
/**
 * البند السابع: صفر نداءات = فشل صريح، مش نجاح على الفاضي.
 *
 * الحالتان مختلفتان ولازم يتفرّقوا في الرسالة:
 *  - السيرفر كان شغّال واتعاد استخدامه (reused=true): النداءات اللي عدّت نداءات
 *    حقيقية على سيرفر موجود، فلو فيه نداءات ده مش فشل.
 *  - مفيش أي نداء خالص: الاختبار ما وصلش للسيرفر أصلًا (نقرة ضاعت، شاشة ما
 *    فتحتش، سيرفر قديم على البورت) — ودي الحالة اللي كانت بتطلع «أخضر» على لا شيء.
 */
export function requireCalls(check, calls, label, { reused = false, port = '' } = {}) {
  if (Array.isArray(calls) && calls.length > 0) return true;
  const why = reused
    ? `صفر نداءات مع سيرفر معاد استخدامه${port ? ' على ' + port : ''} — النداءات ما وصلتش للسيرفر`
    : `صفر نداءات${port ? ' على ' + port : ''} — الاختبار ما وصلش للسيرفر أصلًا`;
  check(`${label}: فيه نداءات حقيقية (مش صفر)`, false, why);
  return false;
}

export function makeChecker() {
  const state = { failures: 0 };
  const check = (name, ok, detail = '') => {
    if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
    else { state.failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
  };
  return { check, state };
}
