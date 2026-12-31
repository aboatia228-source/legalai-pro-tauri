// قياس تشغيل حقيقي: يفتح البرنامج المثبّت على مخزن فيه سجلات، ويقيس من لحظة
// بدء العملية لحد ما أسماء الموكلين تبان على الشاشة، ومعاه الذاكرة واللقطة.
// نفس السكربت بيتشغل على Tauri وعلى Electron بنفس الطريقة عشان المقارنة تبقى عادلة.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = {};
for (const a of argv) {
  const m = a.match(/^--([^=]+)=(.*)$/);
  if (m) opt[m[1]] = m[2];
}
const exe = opt.exe;
const label = String(opt.label || 'APP').toLowerCase();
const LABEL = label.toUpperCase();
const shotBase = opt.shot || path.join(process.env.RUNNER_TEMP || '/tmp', `${label}-screen`);
const cdpPort = Number(opt.port || 9222);
const verifiedRestore = opt['verified-restore'] === '1';
if (verifiedRestore) assert.equal(process.env.GITHUB_ACTIONS, 'true', 'restore drill is CI-only');
const restoreSandbox = verifiedRestore ? fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'tauri-restore-')) : null;
const fixtureAppData = restoreSandbox ? path.join(restoreSandbox, 'target') : process.env.APPDATA;
// مجلد بيانات المكتب لنسخة Tauri: البرنامج بيحتفظ بمكاتبه تحت LegalAIPro-Offices،
// كل مكتب في مجلد باسم مفتاحه. القياس لازم يحط المخزن حيث البرنامج بيقرا،
// مش في مجلد إلكترون القديم — وإلا البرنامج بيفتح فاضي والقياس بيقيس لا شيء.
const officesRoot = path.join(process.env.APPDATA || '', 'LegalAIPro-Offices');
function tauriOfficeDir() {
  try {
    const dirs = fs.readdirSync(officesRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(officesRoot, d.name));
    const withSetup = dirs.filter((d) => fs.existsSync(path.join(d, '.office_setup.json')));
    if (withSetup.length === 1) return withSetup[0];
    if (dirs.length === 1) return dirs[0];
  } catch { /* لسه مفيش مكاتب */ }
  return '';
}
// في تدريب الاستعادة المجلد لازم يبقى مكتب حقيقي بالشكل اللي البرنامج بيفتحه:
// LegalAIPro-Offices/office-* مع سجل إعداد ومؤشر المكتب النشط. غير كده البرنامج
// بيفتح شاشة الإعداد ومش بيعرض السجلات المسترجعة أصلًا.
const fixtureOfficeDir = path.join(fixtureAppData || '', 'LegalAIPro-Offices', 'office-fixture');
const dataDir = verifiedRestore
  ? fixtureOfficeDir
  : (opt['data-dir'] || tauriOfficeDir() || path.join(process.env.APPDATA || '', 'LegalAIPro-Main'));

const CLIENTS = Number(opt.clients || 400);
const CASES = Number(opt.cases || 200);
const CLIENT_MARK = 'موكل قياس';

const log = (k, v) => console.log(`${LABEL}_${k}=${v}`);

function seedStore(dir = dataDir) {
  const now = new Date().toISOString();
  const clients = [];
  for (let i = 0; i < CLIENTS; i += 1) {
    clients.push({
      id: `c${i}`, clientId: `c${i}`, fullName: `${CLIENT_MARK} ${i}`, name: `${CLIENT_MARK} ${i}`,
      phone: `0100000${i}`, address: 'أسيوط — شارع الجمهورية — عمارة 12 — الدور الثالث',
      notes: 'ملاحظات '.repeat(20), branchId: 'main', status: 'active', createdAt: now, updatedAt: now,
    });
  }
  const cases = [];
  for (let i = 0; i < CASES; i += 1) {
    cases.push({
      id: `k${i}`, caseId: `k${i}`, caseNumber: `2024/${i}`, title: `قضية قياس ${i}`,
      clientId: `c${i}`, clientName: `${CLIENT_MARK} ${i}`, court: 'محكمة أسيوط الابتدائية',
      branchId: 'main', status: 'active', description: 'وصف '.repeat(30), createdAt: now, updatedAt: now,
    });
  }
  const store = {
    users: [{ uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] }],
    lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: now }],
    clients, cases,
    sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [],
    audio_notes: [], reviewCases: [], financeTransactions: [], pendingApprovals: [], pendingConflicts: [], auditLog: [],
    meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب القانوني الرئيسي' },
    officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: now,
  };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '.office_sync_db.json');
  fs.writeFileSync(file, JSON.stringify(store), 'utf8');
  return file;
}

function cleanRunState() {
  for (const name of ['.office_ui_secret', 'boot.log', 'hub.log', 'ports.json']) {
    try { fs.rmSync(path.join(dataDir, name), { force: true }); } catch {}
  }
}

function killTree(pid) {
  try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}

function processTable() {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize | ConvertTo-Json -Compress',
    ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function treeMemoryMb(rootPid) {
  const all = processTable();
  const byParent = new Map();
  for (const p of all) {
    const parent = Number(p.ParentProcessId);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(p);
  }
  const seen = new Set();
  const queue = [Number(rootPid)];
  let bytes = 0;
  const names = [];
  while (queue.length) {
    const pid = queue.shift();
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    const row = all.find((p) => Number(p.ProcessId) === pid);
    if (row) {
      bytes += Number(row.WorkingSetSize || 0);
      names.push(`${row.Name}:${Math.round(Number(row.WorkingSetSize || 0) / 1048576)}`);
    }
    for (const child of byParent.get(pid) || []) queue.push(Number(child.ProcessId));
  }
  return { mb: Math.round((bytes / 1048576) * 10) / 10, count: seen.size, names };
}

function screenShot(file) {
  const ps = `
$ErrorActionPreference='SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$root = ${Number(opt.rootpid || 0)}
$p = Get-Process -Id ${Number(opt.rootpid || 0)} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) { try { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null } catch {} }
Start-Sleep -Milliseconds 700
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)
$g.Dispose()
$bmp.Save('${file.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output ("SHOT {0}x{1}" -f $b.Width, $b.Height)
`;
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
    return out.trim();
  } catch (e) {
    return `SHOT_FAILED ${e && e.message}`;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// تدريب الاستعادة: بنمشي على مسار النسخة اللي صاحب المكتب بيضغط عليه فعلًا
// (tauriBackup: ضغط + قفل بعبارة مرور + فحص + استعادة بتحفظ المخزن القديم جانبًا).
// الأداة القديمة (backupSnapshot) كانت بتقرا legal_office_database.json — اسم
// مخزن إلكترون — فما كانتش بتشوف مخزن Tauri خالص وتقول «مفيش قاعدة بيانات».
async function runRestoreDrill() {
  const tauriBackup = (await import('../../node-services/tauriBackup.cjs')).default;
  const source = path.join(restoreSandbox, 'source');
  const sourceFile = seedStore(source);
  const contents = fs.readFileSync(sourceFile);
  const outgoing = path.join(restoreSandbox, 'outgoing');
  const password = 'عبارة-قياس-الاستعادة-1';

  const made = await tauriBackup.backup({ dataDir: source, folder: outgoing, password });
  assert.equal(made.ok, true, 'النسخة ما اتعملتش');
  assert.ok(fs.existsSync(made.file), 'ملف النسخة مش موجود');

  // مشفّرة فعلًا: أسماء الموكلين مش مقروءة جوه الملف.
  const raw = fs.readFileSync(made.file);
  assert.ok(!raw.includes(Buffer.from(CLIENT_MARK, 'utf8')), 'النسخة فيها أسماء مقروءة');

  // عبارة غلط بترفض برسالة، وما بتلمسش حاجة.
  await assert.rejects(() => tauriBackup.inspect({ archivePath: made.file, password: 'غلط-خالص-9' }), /عبارة المرور/);

  // الاستعادة: المخزن الحالي بيتحفظ جانبًا، والمسترجَع هو نسخة الأصل بالحرف.
  fs.mkdirSync(dataDir, { recursive: true });
  const dest = path.join(dataDir, '.office_sync_db.json');
  fs.writeFileSync(dest, '{"rollback":"keep original destination untouched in a separate folder"}');
  const restored = await tauriBackup.restore({ archivePath: made.file, password, dataDir });
  assert.equal(restored.ok, true, 'الاستعادة ما كملتش');
  assert.deepEqual(fs.readFileSync(dest), contents, 'المسترجَع مش نسخة الأصل');
  // المخزن اللي كان موجود قبل الاستعادة بيتحفظ جانبًا **مقفول** في ملف .laip،
  // مش مجلد مكشوف فيه .office_sync_db.json. الفحص القديم كان بيقرا
  // <aside>/.office_sync_db.json فما كانش بيلاقي حاجة أبدًا. الصح: الملف
  // المقفول موجود، ومش مقروء من غير عبارة المرور، وبيتفتح بيها وبيرجّع
  // المخزن القديم بالحرف.
  const rollback = restored.previousStoreKeptAt;
  assert.ok(rollback && fs.existsSync(rollback), 'المخزن القديم مااتحفظش جانبًا');
  assert.ok(rollback.endsWith('.laip'), `المخزن القديم لازم يتقفل في .laip مش يتساب مكشوف (${rollback})`);
  const sealedRaw = fs.readFileSync(rollback);
  assert.ok(!sealedRaw.includes(Buffer.from('keep original destination untouched', 'utf8')), 'المخزن القديم اتساب مقروء على القرص');
  const aside = await tauriBackup.inspect({ archivePath: rollback, password, keep: true });
  const keptStore = path.join(aside.stage, '.office_sync_db.json');
  assert.equal(JSON.parse(fs.readFileSync(keptStore, 'utf8')).rollback, 'keep original destination untouched in a separate folder', 'المخزن القديم مااترجّعش بعبارة المرور');
  fs.rmSync(aside.workDir, { recursive: true, force: true });
  log('PREVIOUS_STORE_SEALED', `aside=${path.basename(rollback)} files=${aside.files}`);
  log('VERIFIED_RESTORE_OK', 'password backup encrypted, wrong password refused, restored, previous store sealed aside and reopened with the passphrase');
  return dest;
}

const storeFile = verifiedRestore ? await runRestoreDrill() : seedStore();
if (verifiedRestore) {
  const officesRoot = path.join(fixtureAppData, 'LegalAIPro-Offices');
  fs.mkdirSync(officesRoot, { recursive: true });
  fs.writeFileSync(path.join(dataDir, '.office_setup.json'), JSON.stringify({
    officeKey: 'office-fixture',
    officeName: 'مكتب الاستعادة',
    branch: '',
    phone: '',
    address: '',
    hubPort: Number(process.env.PORT || 3000),
    createdAt: new Date().toISOString(),
    formatVersion: 1,
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(officesRoot, 'active-office'), 'office-fixture', 'utf8');
}
cleanRunState();
log('STORE_BYTES', fs.statSync(storeFile).size);
log('SEEDED', `${CLIENTS} clients / ${CASES} cases`);

const env = {
  ...process.env,
  ...(verifiedRestore ? { APPDATA: fixtureAppData } : {}),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
  // الغلاف بيقرا الرقم ده ويفتح منفذ التصحيح بنفسه (Tauri).
  LEGALAI_TAURI_DEBUG_PORT: String(cdpPort),
};
// ٠) فحص السكريبت نفسه قبل ما نشغّل أي حاجة: كل نص أو محدد بيعتمد عليه لازم
// يكون موجود في الشجرة. فحص مستحيل النجاح أسوأ من مفيش فحص: بيقعد عشر دقايق
// ويطلع «مش متحقق» بدل ما يقول من الأول إن النص اتغيّر أو الشاشة اتشالت.
const REQUIRED_UI = [
  ['app-bottombar', 'الشريط السفلي'],
  ['المزيد', 'زر المزيد'],
  ['الموكلون', 'اسم الموكلين في الشريط'],
  ['إعدادات المستخدم', 'الاسم المختصر لشاشة الإعدادات'],
  ['تقرير المزامنة', 'تفاصيل تقرير المزامنة'],
  ['تنزيل تشخيص المزامنة', 'زر تنزيل التشخيص'],
  ['مزامنة المكتب', 'زرار المزامنة في البار العلوي'],
  ['تعذر إكمال المزامنة', 'عنوان فشل المزامنة'],
  ['legalai-office-diagnostics-v1', 'schema ملف التشخيص'],
];
const srcRoot = [path.resolve(process.cwd(), 'src'), path.resolve(process.cwd(), 'office/src')].find((p) => fs.existsSync(p)) || '';
if (!srcRoot) {
  console.error('PREFLIGHT_FAILED: مفيش مجلد src — السكريبت لازم يتشغّل من جوه office/');
  process.exit(2);
}
const sourceText = (() => {
  const parts = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) parts.push(fs.readFileSync(full, 'utf8'));
    }
  };
  walk(srcRoot);
  return parts.join('\n');
})();
const missingUi = REQUIRED_UI.filter(([needle]) => !sourceText.includes(needle)).map(([needle, what]) => `${what} (${needle})`);
if (missingUi.length) {
  console.error(`PREFLIGHT_FAILED: ${missingUi.join(' | ')}`);
  process.exit(2);
}
log('PREFLIGHT', `ok — ${REQUIRED_UI.length} نصوص`);

const child = spawn(exe, [`--remote-debugging-port=${cdpPort}`], { env, stdio: 'ignore', windowsHide: false });
const rootPid = child.pid;
opt.rootpid = rootPid;
const t0 = Date.now();
log('PID', rootPid);
log('EXE', exe);

let browser = null;
let page = null;
let shellPaintMs = -1;
let recordsMs = -1;
let identityGate = false;
let prepSeen = false;
let seenText = '';
let method = 'none';
// الهيكل مش نص: الشريط السفلي بعدد أزراره هو اللي بيقول إن الواجهة رسمت.
// النص القديم كان «الموكلون والملفات الشاملة» — اسم شاشة الموكلين — والشاشة
// اللي بتفتح بعد الإقلاع هي «الرئيسية»، فما كانش بيتلاقى أبدًا: القياس بيطلع
// NOT_SEEN و0 صفوف والبرنامج شغال وسجلاته ظاهرة على الشاشة.
const SHELL_BAR = 'nav.app-bottombar';
const SHELL_MIN_ITEMS = 5;
const GATE_MARK = 'دخول الأجهزة';

// ١) نستنى هدف CDP يظهر (الواجهة اتعملت)
for (let i = 0; i < 300 && !browser; i += 1) {
  try {
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
    const list = await res.json();
    const pages = (list || []).filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (pages.length) {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    }
  } catch {}
  if (!browser) await sleep(120);
}
// الغلاف بيفتح نافذة «جاري تشغيل سيرفر المكتب» الأول، ونافذة المكتب بتيجي بعدها.
// نافذة المكتب بتفتح على app.localhost مش على localhost:PORT — الانتظار القديم
// كان بيدوّر على localhost:PORT، فما كانش بيلاقيها أبدًا وبيضيّع ١٢٠ ثانية،
// وأول رسم كان بيتقاس بعد الانتظار ده (131844 مللي) مش عند الرسم الحقيقي.
// فبنمسك أول صفحة تطبيق تظهر، وبنبدّل لو ظهرت نافذة تانية قبل ما الواجهة ترسم.
const appPages = () => {
  try {
    return browser
      ? browser.contexts()[0].pages().filter((p) => !p.url().startsWith('devtools://') && /^https?:\/\/(localhost|app\.localhost)(:\d+)?\//.test(p.url()))
      : [];
  } catch { return []; }
};
for (let i = 0; i < 480 && browser && !page; i += 1) {
  const pages = appPages();
  if (pages.length) page = pages[pages.length - 1];
  if (!page) await sleep(250);
}
log('CDP_PAGE', page ? page.url() : 'none');
log('CDP_CONNECTED', browser ? 'yes' : 'no');

// صور متتابعة في أول لحظات الإقلاع: شاشة التحضير بتعيش نص ثانية،
// فأول ما نتصل بالصفحة بنصوّر كام لقطة ورا بعض بدل ما نصوّر لحظة واحدة.
if (page) {
  for (let i = 1; i <= 6; i += 1) {
    try { await page.screenshot({ path: `${shotBase}-boot-${i}.png` }); } catch {}
    await sleep(150);
  }
  log('BOOT_CAPTURES', '6');
}

const readText = async () => {
  try { return await page.evaluate(() => document.body?.innerText || ''); } catch { return ''; }
};
// نفس القراءة، ومعاها حالة الهيكل: الشريط السفلي موجود وكام زرار فيه.
const readShell = async () => {
  try {
    return await page.evaluate((sel) => {
      const bar = document.querySelector(sel);
      const items = bar ? bar.querySelectorAll('button').length : 0;
      return { bar: Boolean(bar), items, text: document.body ? (document.body.innerText || '') : '' };
    }, SHELL_BAR);
  } catch { return { bar: false, items: 0, text: '' }; }
};

// ٢) أول رسم: الهيكل نفسه ظهر على الشاشة
let lastShell = { bar: false, items: 0, text: '' };
if (page) {
  for (let i = 0; i < 500; i += 1) {
    if (shellPaintMs < 0) {
      // نافذة تانية ظهرت (المكتب بعد شاشة التحضير): نكمّل عليها.
      const newer = appPages().pop();
      if (newer && newer !== page) { page = newer; log('PAGE_SWITCHED', String(page.url())); await sleep(100); continue; }
    }
    const shell = await readShell();
    const text = shell.text;
    if ((text.includes('بنقرا سجلات المكتب') || text.includes('بيجهّز قاعدة البيانات')) && !prepSeen) {
      prepSeen = true;
      try { await page.screenshot({ path: `${shotBase}-prep.png` }); log('PREP_SCREENSHOT', `${shotBase}-prep.png`); } catch {}
    }
    if (shell.bar && shell.items >= SHELL_MIN_ITEMS) {
      shellPaintMs = Date.now() - t0;
      seenText = text;
      method = 'bottombar-dom';
      log('SHELL_BAR_ITEMS', shell.items);
      break;
    }
    lastShell = shell;
    await sleep(100);
  }
  log('PREP_SEEN', prepSeen ? 'yes' : 'no');
  if (shellPaintMs < 0) {
    // الفشل يقول اللي حصل فعلًا: مفيش شريط، ولا شريط بأقل من العدد، ولا شاشة تحضير.
    log('SHELL_PAINT_MISSED', `bar=${lastShell.bar ? 'yes' : 'no'} items=${lastShell.items} text=${JSON.stringify(String(lastShell.text).replace(/\s+/g, ' ').slice(0, 200))}`);
  }
}

// ٣) السجلات: نفتح قسم الموكلين ونستنى أسماء الموكلين تبان
if (page && shellPaintMs >= 0) {
  let before = await readText();
  if (before.includes(GATE_MARK)) {
    identityGate = true;
    // فرصة تانية: لو الهوية وصلت بعد أول قراءة، زرار «إعادة المحاولة» بياخدها.
    try {
      const retry = page.getByText('إعادة المحاولة', { exact: false }).first();
      if (await retry.count()) { await retry.click({ timeout: 5000 }).catch(() => {}); await sleep(1500); }
    } catch {}
    before = await readText();
    if (!before.includes(GATE_MARK)) identityGate = false;
  }
  if (!before.includes(CLIENT_MARK)) {
    // الضغط على زر الشريط السفلي نفسه، مش على أي نص فيه كلمة «الموكلون».
    // النص ده موجود في أكتر من مكان في الصفحة، وgetByText كان بيختار أول
    // واحد — وساعات واحد مخفي، فالضغطة ما بتنقلش الشاشة وبنطلع أحمر كاذب.
    let pressed = 'none';
    try {
      const barItem = page.locator('nav.app-bottombar button', { hasText: 'الموكلون' }).first();
      if (await barItem.count()) {
        await barItem.click({ timeout: 8000 });
        pressed = 'bar-item';
      } else {
        pressed = 'bar-item-missing';
      }
    } catch (e) {
      pressed = 'bar-item-click-failed: ' + (e && e.message ? e.message.slice(0, 120) : 'unknown');
    }
    log('CLIENTS_NAV', pressed);
  }
  for (let i = 0; i < 200; i += 1) {
    const text = await readText();
    if (text.includes(GATE_MARK)) identityGate = true;
    if (text.includes(CLIENT_MARK)) {
      recordsMs = Date.now() - t0;
      seenText = text;
      break;
    }
    await sleep(150);
  }
  if (!seenText) {
    seenText = await readText();
    // الفشل يقول اللي حصل فعلًا: الشاشة ما فتحتش، ولا فتحت والمخزن فاضي،
    // ولا فتحت ولسه بتحمّل. من غير السطر ده الأحمر بيبقى «ما ظهرش» وبس.
    const head = String(seenText || '').replace(/\s+/g, ' ').slice(0, 200);
    log('CLIENTS_SCREEN_TEXT', head || '(فاضي)');
    log('CLIENTS_SCREEN_OPEN', String(seenText || '').includes('موكل') ? 'yes' : 'no');
  }
  try {
    const diag = await page.evaluate(() => {
      const footer = document.querySelector('footer');
      return {
        apiType: typeof window.electronAPI,
        isElectron: Boolean(window.electronAPI && window.electronAPI.isElectron),
        platform: (window.electronAPI && window.electronAPI.platform) || '',
        hasSecretFn: typeof (window.electronAPI && window.electronAPI.getOfficeUiSecret),
        cookieHas: document.cookie.includes('legalai_office_ui'),
        footerClass: footer ? footer.className.slice(0, 120) : 'NO_FOOTER',
        footerText: footer ? String(footer.innerText || '').replace(/\n/g, ' | ').slice(0, 200) : '',
      };
    });
    log('DIAG', JSON.stringify(diag));
  } catch (e) { log('DIAG_FAILED', e && e.message); }
  log('IDENTITY_GATE', identityGate ? 'yes' : 'no');
  try { log('PAGE_URL', new URL(page.url()).origin); } catch {}
  log('BODY_TEXT_HEAD', JSON.stringify(String(seenText).slice(0, 300)));
}

// ٤) سجل من الـhub نفسه: العدد اللي في المخزن (مرجع للأرقام)
let hubClients = -1;
let secret = '';
try { secret = fs.readFileSync(path.join(dataDir, '.office_ui_secret'), 'utf8').trim(); } catch {}
for (let i = 0; i < 40 && !secret; i += 1) {
  await sleep(250);
  try { secret = fs.readFileSync(path.join(dataDir, '.office_ui_secret'), 'utf8').trim(); } catch {}
}
if (secret) {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch('http://127.0.0.1:3000/api/sync', { headers: { 'x-legalai-office-ui': secret } });
      const body = await res.json();
      const data = body?.data || body;
      if (Array.isArray(data?.clients)) { hubClients = data.clients.length; break; }
    } catch {}
    await sleep(300);
  }
}
log('HUB_CLIENTS', hubClients);
log('SECRET_READ', secret ? 'yes' : 'no');

// ٥) لقطة النافذة (شاشة الويندوز) ولقطة محتوى الويب
const osShot = `${shotBase}-window.png`;
log('OS_SCREENSHOT', `${osShot} ${screenShot(osShot)}`);
if (page) {
  try {
    await page.screenshot({ path: `${shotBase}-webview.png` });
    log('WEBVIEW_SCREENSHOT', `${shotBase}-webview.png`);
  } catch (e) {
    log('WEBVIEW_SCREENSHOT_FAILED', e && e.message);
  }
}

// ٦) الذاكرة بعد ما الشاشة استقرت
await sleep(4000);
const mem = treeMemoryMb(rootPid);
log('MEMORY_MB', mem.mb);
log('PROCESS_TREE', `${mem.count} processes (${mem.names.join(', ')})`);

// اختبر رد الرفض في نافذة Tauri المثبتة، على بيانات القياس فقط.
let proofFailed = false;
if (opt['fail-after']) {
  let refused = 0;
  try {
    if (!page || recordsMs < 0) throw new Error('office records did not render');
    // ── اللي بيشوفه المستخدم لما خطوة مزامنة تفشل ─────────────────────────
    // السكريبت القديم كان بيدوّر على شريط كهرماني جوه <footer> فيه «خطوة فشلت»،
    // وعلى getByTitle('مزامنة الآن') ونص «الحفظ على القرص: تم». التلاتة دول من
    // تصميم برنامج Electron القديم (legalai-pro) ومش موجودين في الشجرة دي:
    // مفيش عنصر <footer> أصلًا، ولا نص «خطوة فشلت»، ولا اللون rgb(255,244,213).
    // اللي موجود هنا: زرار المزامنة في البار العلوي بيحمل حالة الفشل (كلاس
    // problem + عنوان «تعذر إكمال المزامنة»)، وتقرير المزامنة في الإعدادات
    // بيسجّل HTTP لكل خطوة. فالفحص بقى على الاتنين دول — إثبات إن الفشل بيبان
    // للمستخدم، مش إن لونه كهرماني.
    let settingsPath = 'direct';
    const directSettings = page.getByText('إعدادات المستخدم والواجهة', { exact: true }).filter({ visible: true }).first();
    if (await directSettings.count()) {
      await directSettings.click({ timeout: 10000 });
    } else {
      // على عرض ١٠٢٤ مفيش قائمة جانبية: الشاشات اللي مش في الشريط جوه «المزيد»،
      // وقايمة «المزيد» بتعرض الاسم المختصر «إعدادات المستخدم» مش الاسم الكامل.
      const moreBtn = page.locator('nav.app-bottombar button', { hasText: 'المزيد' }).first();
      if (!(await moreBtn.count())) throw new Error('زر «المزيد» مش موجود في الشريط السفلي');
      await moreBtn.click({ timeout: 8000 });
      settingsPath = 'via-more';
      await page.locator('.more-groups__item', { hasText: 'إعدادات المستخدم' }).first().click({ timeout: 10000 });
    }
    log('SETTINGS_OPEN', settingsPath);

    await page.getByText('تقرير المزامنة', { exact: true }).click({ timeout: 10000 });
    const report = page.locator('details').filter({ hasText: 'تقرير المزامنة' }).first();
    const readReport = async () => String(await report.evaluate((el) => el.innerText || ''));
    const firstReport = await readReport();
    const firstHttp = firstReport.match(/HTTP \d{3}/g) || [];
    const stepLines = firstReport.split('\n').map((x) => x.trim()).filter(Boolean);
    log('SYNC_REPORT_STEPS', JSON.stringify(stepLines.slice(0, 8)));
    // الخطوة اللي لسه مااتعملتش بتقول «لسه مفيش محاولة مسجّلة» — ده مسموح،
    // بس لازم يبقى فيه خطوة واحدة على الأقل بتوري HTTP فعلًا.
    if (!firstHttp.length) throw new Error('تقرير المزامنة مافيهوش HTTP لأي خطوة: ' + JSON.stringify(stepLines.slice(0, 8)));
    log('SYNC_REPORT_HTTP', firstHttp.join(','));
    await page.screenshot({ path: `${shotBase}-sync-report.png` });

    const pendingDiagnostic = page.waitForEvent('download', { timeout: 15000 });
    await page.getByRole('button', { name: 'تنزيل تشخيص المزامنة' }).click({ timeout: 10000 });
    const diagnostic = await pendingDiagnostic;
    assert.equal(diagnostic.suggestedFilename(), 'legalai-office-diagnostics.json');
    const diagnosticPath = path.join(process.env.RUNNER_TEMP, 'proof-office-diagnostic.json');
    await diagnostic.saveAs(diagnosticPath);
    const payload = JSON.parse(fs.readFileSync(diagnosticPath, 'utf8'));
    assert.deepEqual(Object.keys(payload), ['schema', 'exportedAt', 'appVersion', 'officeStoreRead', 'officeStoreWrite']);
    assert.equal(payload.schema, 'legalai-office-diagnostics-v1');
    // الخطوة اللي مااتعملتش بتتصرّف null، واللي اتعملت ليها أربع خانات بالظبط.
    for (const step of [payload.officeStoreRead, payload.officeStoreWrite]) {
      if (step === null) continue;
      assert.deepEqual(Object.keys(step), ['at', 'elapsedMs', 'httpStatus', 'completed']);
    }
    assert.notEqual(payload.officeStoreRead, null, 'القراءة لازم تكون مسجّلة — السجلات ظهرت على الشاشة');
    assert.ok(!JSON.stringify(payload).includes(CLIENT_MARK), 'ملف التشخيص فيه أسماء موكلين');
    fs.rmSync(diagnosticPath);
    log('OFFICE_DIAGNOSTIC_EXPORT_OK', 'yes');

    // رفض المزامنة: 403 على /api/sync. بنرفض القراءة نفسها مش الرفع، لأن
    // المحرك بيتعامل مع فشل الرفع بعد قراءة ناجحة على إنه «البيانات نزلت
    // ورفع تعديلاتك لسه» (حالة شبه طبيعية، مش خطأ)، والرفع أصلًا مش بيحصل
    // لو مفيش تعديل محلي مستني. فشل القراءة هو اللي بيودّي الحالة لـerror
    // وبيبان للمستخدم في زرار البار العلوي وفي تقرير المزامنة.
    // الرفض بيتركّب على مستويين، لأن الاعتراض على الشبكة لوحده طلع مش مضمون:
    // مرة لقط النداء، ومرة تانية النداءات عدّت للهب والاعتراض ما اشتغلش
    // (refused=0 والهب سجّل قراءات ناجحة في نفس اللحظة).
    //  ١) اعتراض الشبكة بـRegExp — بعد أول مزامنة العنوان بيبقى /api/sync?since=…
    //  ٢) استبدال window.fetch جوه الصفحة نفسه: أي نداء /api/sync بيرجع 403
    //     من غير ما يخرج للشبكة أصلًا. ده اللي بيضمن إن الرفض واقع فعلًا.
    let routedOnce = false;
    await page.route(/\/api\/sync(\?|$)/, async route => {
      refused += 1;
      if (!routedOnce) { routedOnce = true; log('REFUSAL_ROUTE', route.request().url().slice(0, 120)); }
      await route.fulfill({ status: 403, json: { success: false, error: 'TEST_REFUSAL' } });
    });
    const overridden = await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (/\/api\/sync(\?|$)/.test(url)) {
          window.__legalaiRefusalHits = (window.__legalaiRefusalHits || 0) + 1;
          return Promise.resolve(new Response(JSON.stringify({ success: false, error: 'TEST_REFUSAL' }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          }));
        }
        return original(input, init);
      };
      return true;
    }).catch(() => false);
    log('REFUSAL_FETCH_OVERRIDE', overridden ? 'yes' : 'no');
    const syncBtn = page.locator('button', { has: page.locator('span.sr-only', { hasText: 'مزامنة المكتب' }) }).first();
    if (!(await syncBtn.count())) throw new Error('زرار المزامنة في البار العلوي مش موجود');
    let shownToUser = null;
    let lastBtnState = null;
    let clicks = 0;
    for (let i = 0; i < 120 && !shownToUser; i += 1) {
      // الضغط بيتم مرة كل ~٦ ثواني: لو الضغطة الأولى اتلغت (سحب/انشغال)،
      // اللي بعدها بتقع، والسحب التلقائي كمان بياخد 403 في نفس الوقت.
      if (i % 12 === 0) {
        clicks += 1;
        await syncBtn.click({ timeout: 10000 }).catch(() => {});
      }
      const st = await syncBtn.evaluate((el) => ({
        label: String(el.innerText || '').replace('مزامنة المكتب', '').trim(),
        title: el.getAttribute('title') || '',
        // كلاس problem على اللمبة جوه الزرار، مش على الزرار نفسه.
        cls: String(el.outerHTML || '').includes('problem') ? 'problem' : '',
      }));
      lastBtnState = st;
      if (/problem/.test(st.cls) || /تعذر إكمال المزامنة|فيه مشكلة|غير متصل/.test(`${st.title} ${st.label}`)) shownToUser = st;
      else await sleep(500);
    }
    const overrideHits = await page.evaluate(() => window.__legalaiRefusalHits || 0).catch(() => 0);
    log('REFUSAL_HITS', `route=${refused} fetch=${overrideHits} clicks=${clicks}`);
    if (!shownToUser) throw new Error('رفض المزامنة ما ظهرش للمستخدم على زرار البار العلوي — آخر حالة: ' + JSON.stringify(lastBtnState) + ` route=${refused} fetch=${overrideHits} clicks=${clicks}`);
    log('FAIL_SHOWN_TO_USER', JSON.stringify({ label: shownToUser.label, title: shownToUser.title.slice(0, 140) }));
    const afterReport = await readReport();
    if (!/HTTP 403/.test(afterReport)) {
      // لو النداء ما اتعملش خالص، الشاشة مش هتقول حاجة — والفحص يقول الفرق
      // بين «الرفض ماوصلش» و«الرفض وصل ومحدش عرضه».
      throw new Error(`تقرير المزامنة ما سجّلش HTTP 403 بعد الرفض (route=${refused} fetch=${overrideHits}): ` + JSON.stringify(afterReport.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 10)));
    }
    log('SYNC_REPORT_AFTER_REFUSAL', 'HTTP 403');
    log('FAIL_REFUSALS_OBSERVED', refused);
    await page.screenshot({ path: `${shotBase}-fail.png` });
  } catch (error) {
    proofFailed = true;
    log('FAIL_VISIBLE_TO_USER', 'not proven');
    log('FAIL_PROOF_ERROR', String(error.message).slice(0, 500));
    if (page) await page.screenshot({ path: `${shotBase}-fail.png` }).catch(() => {});
  }
}

log('FIRST_PAINT_MS', shellPaintMs >= 0 ? shellPaintMs : 'NOT_SEEN');
log('FIRST_PAINT_METHOD', shellPaintMs >= 0 ? method : 'none');
log('RECORDS_ON_SCREEN_MS', recordsMs >= 0 ? recordsMs : 'NOT_SEEN');
const rows = (String(seenText).match(new RegExp(CLIENT_MARK, 'g')) || []).length;
log('CLIENT_ROWS_ON_SCREEN', rows);

try {
  const hubLog = fs.readFileSync(path.join(dataDir, 'hub.log'), 'utf8').trim().split('\n').slice(-10);
  for (const line of hubLog) console.log(`${LABEL}_HUBLOG: ${line}`);
} catch {}

try { if (browser) await browser.close(); } catch {}
killTree(rootPid);
await sleep(1500);
log('KILLED', 'yes');
if (verifiedRestore) {
  proofFailed ||= recordsMs < 0 || hubClients !== CLIENTS;
  log('RESTORED_RECORDS_ON_SCREEN', proofFailed ? 'not proven' : 'yes');
}
process.exit(proofFailed ? 1 : 0);
