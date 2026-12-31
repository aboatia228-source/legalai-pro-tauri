/**
 * أول مكتب على نسخة توزيع: من الاسم اللي بيكتبه صاحب المكتب لحد المخزن بتاعه.
 *
 * الجزء اللي بيتقاس هنا هو اللي بعد شاشة الإعداد (الغلاف بيكتب الاسم في البيئة
 * وبيشغّل الهب): الاسم بيبقى اسم المكتب في مخزنه، والمكتب بيبدأ فاضي، ومكتب
 * تاني على نفس الجهاز بياخد اسمه هو ومخزنه هو، ومخزن الأول ما بيتغيّرش.
 *
 * اللي مش هنا: ضغطة الزرار نفسها في Rust (finish_distribution_setup) — دي
 * بتتغطى في CI على ويندوز (scripts/uitest/distribution-first-run-proof.mjs).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { officeRoot, sleep } from './harness.mjs';

let failures = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures += 1;
};

const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); });
  });

async function bootOffice({ dir, name }) {
  fs.mkdirSync(dir, { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, ['dist/server.cjs'], {
    cwd: officeRoot,
    env: {
      ...process.env,
      PORT: String(port),
      LEGALAI_DATA_DIR: dir,
      LEGALAI_ACCESS_MODE: 'enforce',
      LEGALAI_OFFICE_NAME: name,
      NODE_ENV: 'production',
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  let secret = '';
  for (let i = 0; i < 120; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) secret = fs.readFileSync(f, 'utf8').trim();
    if (secret) {
      try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {}
    }
    await sleep(250);
  }
  assert.ok(secret, `الهب ما قامش على ${dir}`);
  return { child, base, secret, dir, name };
}

const readStore = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));

const stamp = Date.now();
const dirA = `/tmp/dist-office-a-${stamp}`;
const dirB = `/tmp/dist-office-b-${stamp}`;
const NAME_A = 'مكتب النيل للمحاماة';
const NAME_B = 'مكتب الدلتا للاستشارات';

const a = await bootOffice({ dir: dirA, name: NAME_A });
const b = await bootOffice({ dir: dirB, name: NAME_B });
const browser = await chromium.launch();
try {
  // ── المكتب الأول: اسمه من الإعداد، ومخزنه فاضي ─────────────────────
  const storeA = readStore(dirA);
  check(storeA?.meshConfig?.officeName === NAME_A, 'اسم المكتب اللي اتكتب بقى اسم المكتب في مخزنه', String(storeA?.meshConfig?.officeName));
  check((storeA?.clients || []).length === 0, 'المكتب بدأ بلا موكلين', String((storeA?.clients || []).length));
  check((storeA?.cases || []).length === 0, 'المكتب بدأ بلا قضايا', String((storeA?.cases || []).length));
  check(!storeA?.lawyerDevices || storeA.lawyerDevices.length === 0, 'مفيش أجهزة مربوطة بمكتب تاني', String((storeA?.lawyerDevices || []).length));

  const healthA = await (await fetch(`${a.base}/api/health`, { headers: { 'x-legalai-office-ui': a.secret } })).json();
  check(healthA.ready?.ready === true, 'المكتب الأول جاهز', String(healthA.ready?.phase || ''));
  check(healthA.claimed === false, 'مفيش مالك متسولّف من مكتب تاني', String(healthA.claimed));

  // الشاشة: المكتب بيفتح على شاشته، ومش بيسأل نفسه دخول أجهزة.
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ar-EG', extraHTTPHeaders: { 'x-legalai-office-ui': a.secret } });
  const page = await ctx.newPage();
  await page.goto(a.base + '/', { waitUntil: 'domcontentloaded' });
  await sleep(9000);
  const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  check(!/دخول الأجهزة|امسح رمز الربط/.test(text), 'المكتب الجديد ما بيسألش دخول أجهزة', text.slice(0, 80));
  check(/مرحب|الموكلون/.test(text), 'المكتب الجديد فتح على شاشته', text.slice(0, 80));
  check(!text.includes(NAME_B), 'المكتب الأول ما شافش اسم مكتب تاني');
  await page.screenshot({ path: '/tmp/dist-new-office-home.png' });
  await ctx.close();

  // ── المكتب التاني: اسمه هو، ومخزنه هو، ومخزن الأول ما اتغيّرش ──────
  const before = fs.readFileSync(path.join(dirA, '.office_sync_db.json'));
  const storeB = readStore(dirB);
  check(storeB?.meshConfig?.officeName === NAME_B, 'المكتب التاني خد اسمه هو', String(storeB?.meshConfig?.officeName));
  check((storeB?.clients || []).length === 0, 'المكتب التاني بدأ فاضي برضه', String((storeB?.clients || []).length));
  const after = fs.readFileSync(path.join(dirA, '.office_sync_db.json'));
  check(before.equals(after), 'مخزن المكتب الأول ما اتغيّرش لما قام مكتب تاني على نفس الجهاز');
  check(dirA !== dirB, 'كل مكتب في مجلد لوحده');
} finally {
  await browser.close();
  a.child.kill('SIGKILL');
  b.child.kill('SIGKILL');
}

console.log(failures ? `FAILURES=${failures}` : 'DISTRIBUTION_EMPTY_OFFICE_E2E_OK');
process.exit(failures ? 1 : 0);
