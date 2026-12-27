#!/usr/bin/env node
/**
 * بناء حزمة الأندرويد — نفس البناء اللي في CI، ومن نفس المكان.
 *
 * تلات حوادث اتقفلوا هنا:
 * 1) `npm run cap:sync` كان بينادي `vite build` عادي، وسطح الذكاء القضائي وسطح
 *    النسخ الاحتياطي بيتغيّروا بس لما `LEGALAI_TARGET=android` يتضبط — فحزمة
 *    أندرويد محلية كانت بتطلع وفيها الذكاء القضائي والنسخ الاحتياطي.
 * 2) `vite build` من غير `--outDir` بيكتب في `dist/` ويفضيها — يعني بناء
 *    الأندرويد كان بيمسح حزمة الكمبيوتر ويحط مكانها حزمة التليفون، و`cap sync`
 *    كان بينسخ من `dist-android` قديمة. دلوقتي الوجهة `--outDir dist-android`
 *    صريحة، والسكربت بيفشل لو `dist/index.html` اتغيّر.
 * 3) مفيش فحص إن الحزمة اللي `cap sync` خدها هي اللي اتبنت دلوقتي: بقى فيه
 *    بصمة sha256 للاتنين، وفحص إن `dist-android/index.html` أحدث من آخر تعديل
 *    في المصدر — لو أقدم، السكربت بيفشل بدل ما ينسخ حزمة قديمة بصمت.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = 'dist-android';
const env = { ...process.env, LEGALAI_TARGET: 'android', LEGALAI_WEB_DIR: webDir };

const die = (msg) => {
  console.error(`FAIL ${msg}`);
  process.exit(1);
};
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run = (cmd, args) => {
  const res = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) die(`فشل: ${cmd} ${args.join(' ')} (كود ${res.status})`);
};

/** أحدث تعديل في المصدر اللي المفروض الحزمة تعكسه. */
const newestSource = () => {
  let newest = { ms: 0, rel: '—' };
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const ms = fs.statSync(full).mtimeMs;
        if (ms > newest.ms) newest = { ms, rel: path.relative(root, full) };
      }
    }
  };
  walk(path.join(root, 'src'));
  for (const f of ['package.json', 'index.html', 'vite.config.ts', 'capacitor.config.ts']) {
    const full = path.join(root, f);
    if (fs.existsSync(full) && fs.statSync(full).mtimeMs > newest.ms) newest = { ms: fs.statSync(full).mtimeMs, rel: f };
  }
  return newest;
};

// بصمة حزمة الكمبيوتر قبل أي حاجة: بناء الأندرويد ممنوع يلمسها.
const desktopIndex = path.join(root, 'dist', 'index.html');
const desktopBefore = fs.existsSync(desktopIndex) ? sha(desktopIndex) : '';

run('npx', ['vite', 'build', '--outDir', webDir, '--emptyOutDir']);
run('npx', ['cap', 'sync', 'android']);
run(process.execPath, ['scripts/prepare-android-assets.cjs']);

// ١) حزمة الكمبيوتر زي ما هي
const desktopAfter = fs.existsSync(desktopIndex) ? sha(desktopIndex) : '';
if (desktopBefore !== desktopAfter) {
  die(`حزمة الكمبيوتر اتغيّرت أثناء بناء الأندرويد (dist/index.html: ${desktopBefore.slice(0, 8) || 'مش موجود'} → ${desktopAfter.slice(0, 8) || 'مش موجود'})`);
}

// ٢) الحزمة المبنية جديدة مش قديمة
const built = path.join(root, webDir, 'index.html');
if (!fs.existsSync(built)) die(`${webDir}/index.html مش موجود بعد البناء`);
const builtMs = fs.statSync(built).mtimeMs;
const newest = newestSource();
if (builtMs < newest.ms) {
  die(`حزمة ${webDir} أقدم من آخر تعديل في ${newest.rel} (الحزمة ${new Date(builtMs).toISOString()} · المصدر ${new Date(newest.ms).toISOString()})`);
}

// ٣) اللي cap sync نسخه هو نفس الحزمة اللي اتبنت دلوقتي
const synced = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'public', 'index.html');
if (!fs.existsSync(synced)) die('cap sync مامسخش android/app/src/main/assets/public/index.html');
if (sha(synced) !== sha(built)) die('اللي cap sync نسخه مش نفس حزمة dist-android — راجع LEGALAI_WEB_DIR في capacitor.config.ts');

console.log('ANDROID_BUILD_OK');
