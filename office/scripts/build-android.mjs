#!/usr/bin/env node
/**
 * بناء حزمة الأندرويد — نفس البناء اللي في CI، ومن نفس المكان.
 *
 * قبل كده `npm run cap:sync` كان بينادي `vite build` عادي، وسطح الذكاء القضائي
 * وسطح النسخ الاحتياطي بيتغيّروا بس لما `LEGALAI_TARGET=android` يتضبط. الـCI
 * كان بيضبطه، والبناء المحلي لأ — فحزمة أندرويد محلية كانت بتطلع وفيها الذكاء
 * القضائي والنسخ الاحتياطي. الحل: البناء بيتضبط هنا مرة واحدة، ومفيش سكربت
 * أندرويد بينده vite من غير الهدف.
 *
 * `LEGALAI_WEB_DIR=dist-android` كمان: `cap sync` بياخد من dist-android، والبناء
 * العادي للكمبيوتر بيفضل في dist — الاتنين مابيتلغوش بعض.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, LEGALAI_TARGET: 'android', LEGALAI_WEB_DIR: 'dist-android' };

const run = (cmd, args) => {
  const res = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) {
    console.error(`\nفشل: ${cmd} ${args.join(' ')} (كود ${res.status})`);
    process.exit(res.status || 1);
  }
};

run('npx', ['vite', 'build']);
run('npx', ['cap', 'sync', 'android']);
run(process.execPath, ['scripts/prepare-android-assets.cjs']);
console.log('ANDROID_BUILD_OK');
