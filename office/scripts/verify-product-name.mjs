#!/usr/bin/env node
/**
 * بوابة: اسم المنتج ورقمه مكان واحد، ومفيش نسخة «نصها متغيّر».
 *
 * السبب: التغيير لاسم جديد (Legal AI Pro 0.0.1) بيمس ٨ ملفات على الأقل — اسم
 * المثبت والـexe في tauri.conf، عنوان النافذة في Rust، عنوان الصفحة، اسم
 * تطبيق كاباسيتور، اسم تطبيق أندرويد، الـmanifest، واسم ملف المثبت في الوركفلو.
 * لو واحد منهم اتنسي، المستخدم بيشوف اسمين لنفس البرنامج، أو مثبت اسمه حاجة
 * والبرنامج اللي جواه حاجة تانية.
 *
 * الفحص بيقرا المصدر الواحد (tauri.conf.json + office/package.json) ويتأكد إن
 * كل اللي بيعرض الاسم بياخده منهم، وإن الأرقام كلها متطابقة.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const repo = path.resolve(root, '..');
const read = (p) => fs.readFileSync(path.resolve(repo, p), 'utf8');
const exists = (p) => fs.existsSync(path.resolve(repo, p));

let failures = 0;
const fail = (m) => { failures += 1; console.log('FAIL ' + m); };
const pass = (m) => console.log('PASS ' + m);

// ── ١) الاسم: مصدره tauri.conf.json ──────────────────────────────────────
const conf = JSON.parse(read('tauri/src-tauri/tauri.conf.json'));
const product = String(conf.productName || '').trim();
if (!product) fail('tauri.conf.json مفيهوش productName');
else pass(`اسم المنتج من tauri.conf.json: ${product}`);

const mustMention = [
  ['office/index.html', '<title>', 'عنوان صفحة التطبيق'],
  ['office/capacitor.config.ts', "appName: '", 'اسم تطبيق كاباسيتور'],
  ['office/android/app/src/main/res/values/strings.xml', '<string name="app_name">', 'اسم تطبيق أندرويد'],
  ['office/vite.config.ts', "short_name: '", 'الاسم المختصر في الـmanifest'],
];
for (const [file, marker, label] of mustMention) {
  if (!exists(file)) { console.log(`SKIP  ${label} (${file} مش في الشجرة)`); continue; }
  const text = read(file);
  const idx = text.indexOf(marker);
  const line = idx >= 0 ? text.slice(idx, text.indexOf('\n', idx) > 0 ? text.indexOf('\n', idx) : idx + 200) : '';
  if (!line.includes(product)) fail(`${label}: مش حامل «${product}» — ${line.trim().slice(0, 90)}`);
  else pass(`${label}: ${line.trim().slice(0, 80)}`);
}

// عنوان النافذة في الغلاف
const mainRs = read('tauri/src-tauri/src/main.rs');
if (!mainRs.includes(`"${product} — `)) fail(`عنوان النافذة في main.rs مش بيبدأ باسم المنتج «${product}»`);
else pass('عنوان النافذة في main.rs بيبدأ باسم المنتج');

// ── ٢) الرقم: package.json هو المصدر، والباقي بيطابقه ───────────────────
const pkg = JSON.parse(read('office/package.json'));
const version = String(pkg.version || '').trim();
const display = String(pkg.displayVersion || '').trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`package.json version مش رقم صحيح: ${version}`);
if (display.replace(/^M-/, '') !== version) fail(`displayVersion (${display}) مش نفس الرقم (${version})`);

const cargo = read('tauri/src-tauri/Cargo.toml');
const cargoVersion = (cargo.match(/^version\s*=\s*"([^"]+)"/m) || [])[1] || '';
if (cargoVersion !== version) fail(`Cargo.toml (${cargoVersion}) مش زي package.json (${version})`);
else pass(`Cargo.toml = ${version}`);

const lock = read('tauri/src-tauri/Cargo.lock');
const lockVersion = (lock.match(/name = "legalai-tauri"\nversion = "([^"]+)"/) || [])[1] || '';
if (lockVersion !== version) fail(`Cargo.lock (${lockVersion}) مش زي package.json (${version}) — البناء المقفول هيفشل`);
else pass(`Cargo.lock = ${version}`);

const appVersionTs = read('office/src/lib/appVersion.ts');
const fallback = (appVersionTs.match(/FALLBACK_VERSION\s*=\s*'([^']+)'/) || [])[1] || '';
if (fallback !== version) fail(`FALLBACK_VERSION (${fallback}) مش زي package.json (${version})`);
else pass(`FALLBACK_VERSION = ${version}`);

const confVersion = String(conf.version || '');
if (!confVersion.includes('package.json')) fail(`tauri.conf.json مش بياخد الرقم من package.json: ${confVersion}`);
else pass('tauri.conf.json بياخد الرقم من package.json');

// ── ٣) المثبت والتغليف: الاسم القديم مش بيتبهدل ──────────────────────────
const hooks = read('tauri/src-tauri/nsis/hooks.nsh');
if (!hooks.includes(`taskkill /F /IM "${product}.exe"`)) fail(`hooks.nsh مش بيقفل «${product}.exe» — التحديث هيفشل على ملف مقفول`);
else pass(`hooks.nsh بيقفل ${product}.exe قبل الكتابة`);

const winWorkflow = read('.github/workflows/tauri-windows.yml');
if (!winWorkflow.includes(product)) fail(`وركفلو ويندوز مش بيسمّي المثبت باسم المنتج «${product}»`);
else pass('وركفلو ويندوز بيسمّي المثبت باسم المنتج');

// ── ٤) مفيش الاسم القديم في واجهة أو عنوان ──────────────────────────────
// المسموح: سطور تنظيف التثبيت القديم، وملفات الاختبار اللي بتجرّب الاسم القديم.
const OLD = ['Mohamoun', 'Legal AI Pro T'];
const allowed = [
  'tauri/src-tauri/nsis/hooks.nsh',
  'office/scripts/uitest/tauri-first-run-setup.mjs',
  'office/scripts/uitest/phone-brand-and-connection.mjs',
  'office/scripts/tests/backup-folder-pick.test.ts',
  'office/scripts/uitest/promo-shots.mjs',
];
const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(path.resolve(repo, dir), { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', 'dist-android', 'target'].includes(entry.name)) continue;
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
};
const files = walk('office/src').concat(walk('tauri').filter((f) => !f.includes('target'))).concat(['office/index.html']);
const offenders = [];
for (const f of files) {
  if (allowed.includes(f)) continue;
  if (!/\.(ts|tsx|js|mjs|cjs|json|html|rs|xml|toml|nsh)$/.test(f)) continue;
  const text = fs.readFileSync(path.resolve(repo, f), 'utf8');
  for (const old of OLD) if (text.includes(old)) offenders.push(`${f} («${old}»)`);
}
if (offenders.length) fail(`الاسم القديم لسه في كود بيظهر للمستخدم: ${offenders.slice(0, 4).join('، ')}`);
else pass(`مفيش اسم قديم في الكود الظاهر (المسموح بس: ${allowed.length} ملف تنظيف/اختبار)`);

if (failures) {
  console.error(`\n${failures} فشل في اسم المنتج أو رقمه.`);
  process.exit(1);
}
console.log(`\nPRODUCT_NAME_OK — ${product} ${display}، والاسم والرقم من مصدر واحد.`);
