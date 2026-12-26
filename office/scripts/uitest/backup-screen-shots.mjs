#!/usr/bin/env node
/**
 * لقطات شاشة النسخة الاحتياطية والاستعادة — المسار كامل: الشاشة الحقيقية
 * بتنادي طبقة الجسر الحقيقية (tauri/src-tauri/bridge/backup-bridge.js)
 * اللي بتنادي منفّذ النسخة الحقيقي (node-services/tauriBackupHost.cjs) والمحرك
 * (node-services/tauriBackup.cjs). اللي متحاكى هنا هو أوامر Rust بس (تشغيل
 * العملية ومربعات الحوار وإعادة التشغيل)، وبنفس شكل الطلب اللي الغلاف بيبعته.
 *
 * node office/scripts/uitest/backup-screen-shots.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { makeSeed, startSeededOffice } from './harness.mjs';
// مجلد اللقطات: /downloads على جهاز التطوير، ومجلد مؤقت على runner الـCI
// (المجلد مش موجود هناك، والسكربت كان بيقع ENOENT في مصفوفة القواعد).
const SHOTS = (() => {
  const wanted = process.env.LEGALAI_SHOTS_DIR || '/downloads';
  try { fs.mkdirSync(wanted, { recursive: true }); return wanted; } catch { return fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')); }
})();


const require_ = createRequire(import.meta.url);

const officeRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = process.env.SHOTS_OUT || `${SHOTS}/backup-shots`;
const PASS = 'عبارة-مرور-قوية-2026';
const WRONG = 'عبارة-غلط-غلط-غلط';
fs.mkdirSync(OUT, { recursive: true });

const hostScript = path.join(officeRoot, 'node-services/tauriBackupHost.cjs');
const bridgeScript = path.join(officeRoot, '../tauri/src-tauri/bridge/backup-bridge.js');
const bridgeSrc = fs.readFileSync(bridgeScript, 'utf8');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laip-shots-'));
const dataDir = path.join(root, 'office');
const archiveDir = path.join(root, 'archive');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(archiveDir, { recursive: true });

const seed = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c1', name: 'موكل أول' }, { id: 'c2', name: 'موكل تاني' }],
  cases: [{ id: 'k1', clientId: 'c1', number: '١٢٣/٢٠٢٦', court: 'محكمة أسيوط' }],
  sessions: [{ id: 's1', caseId: 'k1', at: '2027-02-01T09:00:00Z' }],
});
const port = 5100 + Math.floor(Math.random() * 60);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// تشغيل الهب على مجلد موجود من غير ما نكتب أي بذرة: بعد الاستعادة المجلد
// بقى فيه بيانات النسخة، وأي كتابة بذرة هتكون هي نفسها العيب اللي بنصلحه.
const startServerOn = async (dir, p) => {
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(p), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${p}`;
  for (let i = 0; i < 160; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
    await sleep(250);
  }
  let secret = '';
  for (let i = 0; i < 40; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
    await sleep(250);
  }
  return { base, port: p, dataDir: dir, officeUiSecret: secret, stop: () => { try { child.kill('SIGKILL'); } catch { /* gone */ } } };
};
let office = await startSeededOffice({ seed, port, dataDir });
const shots = [];
const log = (...args) => console.log(...args);

const runHost = (job) => new Promise((resolve) => {
  const child = spawn(process.execPath, [hostScript], {
    env: { ...process.env, LEGALAI_STORE_KEY: process.env.LEGALAI_STORE_KEY || '' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('exit', () => {
    const last = out.trim().split('\n').filter(Boolean).pop() || '{"ok":false,"error":"مفيش نتيجة من المنفّذ"}';
    resolve(last);
  });
  child.stdin.end(JSON.stringify(job));
});

// نسخة صالحة ونسخة قديمة (فيها مفتاح جهاز) عشان حالات الشاشة.
const goodArchive = await (async () => {
  await runHost({ op: 'setFolder', dataDir, folder: archiveDir });
  const raw = await runHost({ op: 'runPortable', dataDir, folder: archiveDir, password: PASS });
  const parsed = JSON.parse(raw);
  if (!parsed.ok) throw new Error(`النسخة ما اتعملتش: ${parsed.error}`);
  return parsed.result.file;
})();
const legacyArchive = await (async () => {
  const zip = require_(path.join(officeRoot, 'node-services/backupZip.cjs'));
  const portable = require_(path.join(officeRoot, 'node-services/portableArchive.cjs'));
  const stage = path.join(root, 'legacy-stage');
  fs.mkdirSync(stage, { recursive: true });
  fs.writeFileSync(path.join(stage, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  fs.writeFileSync(path.join(stage, 'store.key.dpapi'), crypto.randomBytes(120));
  fs.writeFileSync(path.join(stage, '.office_ui_secret'), crypto.randomBytes(24).toString('hex'));
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  fs.writeFileSync(path.join(stage, 'tauri-backup-manifest.json'), JSON.stringify({
    schema: 'legalai-tauri-backup-v1',
    createdAt: new Date().toISOString(),
    files: fs.readdirSync(stage).map((n) => ({ path: n, sha256: sha(path.join(stage, n)) })),
  }));
  const zipPath = path.join(root, 'legacy.zip');
  await zip.zipFromDirectory(stage, zipPath);
  const out = path.join(root, 'legacy.laip');
  await portable.seal({ zipPath, outPath: out, passphrase: PASS });
  return out;
})();


let pickNext = '';
const invocations = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1366, height: 900 },
  // سياق المكتب: الهيدر السري اللي الغلاف بيبعته، وإلا الشاشة بتقع على «دخول الأجهزة».
  extraHTTPHeaders: office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {},
});
const page = await ctx.newPage();

await page.exposeFunction('__invokeHost', async (cmd, args) => {
  const a = args || {};
  invocations.push(cmd);
  if (cmd === 'pick_backup_folder') return archiveDir;
  if (cmd === 'pick_backup_file') return pickNext;
  if (cmd === 'restart_app') return null;
  if (cmd === 'backup_job') {
    const job = JSON.parse(a.job || '{}');
    if (!job.dataDir) job.dataDir = dataDir;
    if (job.op === 'restore') {
      // نفس اللي الغلاف بيعمله: الهب بيتقفل الأول، وبعدين الملفات بتتبدل.
      office.stop();
      const end = Date.now() + 15000;
      for (;;) {
        let up = false;
        try { const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(300) }); up = r.ok; } catch { up = false; }
        if (!up) break;
        if (Date.now() > end) throw new Error('السيرفر لسه شغال');
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    const raw = await runHost(job);
    if (job.op === 'restore') {
      // البرنامج بيعيد التشغيل: الهب بيقوم تاني على البيانات المستعادة.
      office = await startServerOn(dataDir, port);
    }
    return raw;
  }
  return null;
});
await page.addInitScript({ content: bridgeSrc });
await page.addInitScript(() => {
  const invoke = (cmd, args) => window.__invokeHost(cmd, args || {});
  window.hostApi = { platform: 'win32', edition: 'main' };
  window.hostApi.backup = window.__installLegalaiBackupBridge(invoke);
  window.electronAPI = window.hostApi;
});
await page.addInitScript(() => {
  localStorage.setItem('app_system_palette', 'rgold');
  localStorage.setItem('app_active_theme', 'dark');
});

const shoot = async (name) => {
  const file = `${OUT}/${name}.png`;
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  shots.push(file);
  log(`SHOT ${file}`);
};
const openBackupScreen = async () => {
  // سر الواجهة بيتجدد بعد الاستعادة (مش جزء من الأرشيف)، فالغلاف بيقراه من
  // القرص ويبعته من جديد — هنا بنعمل نفس الحاجة قبل كل فتح.
  await page.setExtraHTTPHeaders(office.officeUiSecret ? { 'x-legalai-office-ui': office.officeUiSecret } : {});
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  const more = page.locator('.app-bottombar button, .app-bottombar a').filter({ hasText: /^المزيد$/, exact: true }).first();
  await more.click({ timeout: 8000 });
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'النسخ الاحتياطي', exact: true }).first().click({ timeout: 8000 });
  await page.waitForTimeout(1200);
};
const restorePass = () => page.locator('input[type="password"]').last();
const feedback = async () => (await page.locator('#full-backup-settings [role="status"], #backup-screen [role="status"]').allInnerTexts()).join(' | ');

await openBackupScreen();
await shoot('01-الشاشة');

// ١) ملف صالح: معاينة بأعداد حقيقية
pickNext = goodArchive;
await page.getByRole('button', { name: 'اختار نسخة للاستعادة' }).click({ timeout: 8000 });
await page.waitForTimeout(1200);
log('FEEDBACK_AFTER_PICK ' + (await feedback()));
await restorePass().fill(PASS);
await page.getByRole('button', { name: 'افتح نفس النسخة بالعبارة' }).click({ timeout: 8000 });
await page.waitForTimeout(1500);
await shoot('02-معاينة-نسخة-صالحة');
log('PREVIEW_TEXT ' + (await page.locator('#full-backup-settings').innerText()).replace(/\s+/g, ' ').slice(-500));

// ٢) عبارة مرور غلط
await openBackupScreen();
pickNext = goodArchive;
await page.getByRole('button', { name: 'اختار نسخة للاستعادة' }).click({ timeout: 8000 });
await page.waitForTimeout(800);
await restorePass().fill(WRONG);
await page.getByRole('button', { name: 'افتح نفس النسخة بالعبارة' }).click({ timeout: 8000 });
await page.waitForTimeout(1500);
await shoot('03-عبارة-مرور-غلط');
log('WRONG_PASS_TEXT ' + (await page.locator('#full-backup-settings').innerText()).replace(/\s+/g, ' ').slice(-300));

// ٣) أرشيف قديم فيه مفتاح جهاز
await openBackupScreen();
pickNext = legacyArchive;
await page.getByRole('button', { name: 'اختار نسخة للاستعادة' }).click({ timeout: 8000 });
await page.waitForTimeout(800);
await restorePass().fill(PASS);
await page.getByRole('button', { name: 'افتح نفس النسخة بالعبارة' }).click({ timeout: 8000 });
await page.waitForTimeout(1500);
await shoot('04-أرشيف-قديم-فيه-مفتاح');
log('LEGACY_TEXT ' + (await page.locator('#full-backup-settings').innerText()).replace(/\s+/g, ' ').slice(-300));

// ٤) نجاح: استعادة حقيقية وبعدها البرنامج بيعيد التشغيل
await openBackupScreen();
pickNext = goodArchive;
await page.getByRole('button', { name: 'اختار نسخة للاستعادة' }).click({ timeout: 8000 });
await page.waitForTimeout(800);
await restorePass().fill(PASS);
await page.getByRole('button', { name: 'افتح نفس النسخة بالعبارة' }).click({ timeout: 8000 });
await page.waitForTimeout(1200);
await page.getByRole('button', { name: 'استعادة النسخة دي' }).click({ timeout: 8000 });
await page.waitForTimeout(3000);
const scrollToRestore = async () => {
  const block = page.locator('#full-backup-settings p[role="status"]').last();
  try { await block.scrollIntoViewIfNeeded({ timeout: 4000 }); } catch { /* الشاشة قصيرة */ }
  await page.waitForTimeout(400);
};
await scrollToRestore();
await shoot('05-بعد-الاستعادة-قبل-الاعادة');
await openBackupScreen();
await scrollToRestore();
await shoot('06-بعد-إعادة-التشغيل-نجاح');
log('SUCCESS_TEXT ' + (await page.locator('#full-backup-settings').innerText()).replace(/\s+/g, ' ').slice(-400));

log('INVOKED ' + JSON.stringify(invocations));
log('BACKUP_SHOTS_TOTAL ' + shots.length);
await browser.close();
office.stop?.();
fs.rmSync(root, { recursive: true, force: true });
process.exit(0);
