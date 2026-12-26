#!/usr/bin/env node
/**
 * بوابة شكل سطح الأندرويد: كل دالة في السطح الفاضي لازم ترجّع نفس **شكل**
 * اللي الكمبيوتر بيرجّعه.
 *
 * السبب: `useBackupState` في نسخة الأندرويد رجّعت undefined مرة، وApp بيفكّ
 * `{ state }` منها — يعني الحزمة تقع على التليفون قبل أي رسم (شاشة بيضا)،
 * وtsc مش شايفها (الـalias بيروح للنسخة الحقيقية)، والبوابات اللي بتدور على
 * نصوص في الحزمة مش شايفة الشكل. البوابة دي بتنفّذ الدوال نفسها وتفحص الناتج.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
let failures = 0;
const pass = (m) => console.log('PASS  ' + m);
const fail = (m) => { failures += 1; console.log('FAIL  ' + m); };

// بننفّذ الوحدات بـtsx (موجود في الشجرة) عشان نقرا الشكل الحقيقي مش نص.
const probe = `
const stub = await import('./src/backup/stub.tsx');
const actions = await import('./src/backup/actions.stub.ts');
const constants = await import('./src/backup/constants.stub.ts');
// المفاتيح بس: JSON.stringify بيشيل الدوال والقيم undefined، فلو بعتنا القيم
// نفسها هنحسب إن الخاصية ناقصة وهي موجودة.
const shape = (v) => (v && typeof v === 'object' ? Object.keys(v) : String(v === undefined ? 'undefined' : typeof v));
const out = {
  useBackupState: shape(stub.useBackupState()),
  useBackupJsonActions: shape(actions.useBackupJsonActions()),
  makeBackupPanelProps: shape(constants.makeBackupPanelProps()),
  makeBackupScreenProps: shape(constants.makeBackupScreenProps()),
};
console.log(JSON.stringify(out));
`;
fs.writeFileSync(path.join(root, '.android-surface-probe.mjs'), probe);
let raw = '';
try {
  raw = execFileSync('npx', ['tsx', '.android-surface-probe.mjs'], { cwd: root, encoding: 'utf8', timeout: 120000 });
} catch (err) {
  fail(`تنفيذ سطح الأندرويد وقع: ${String(err.stdout || err.message).slice(0, 300)}`);
}
fs.rmSync(path.join(root, '.android-surface-probe.mjs'), { force: true });

if (raw.trim()) {
  const out = JSON.parse(raw.trim().split('\n').pop());
  const need = (name, value, keys) => {
    if (!Array.isArray(value)) { fail(`${name} رجّعت ${value} — لازم كائن`); return; }
    const missing = keys.filter((k) => !value.includes(k));
    if (missing.length) fail(`${name} ناقصة فيها: ${missing.join(', ')}`);
    else pass(`${name} بترجّع الشكل الصح (${keys.join(', ')})`);
  };
  // نفس اللي App بيفكّه من الدالة الحقيقية.
  need('useBackupState', out.useBackupState, ['state', 'setState', 'error']);
  need('useBackupJsonActions', out.useBackupJsonActions, ['handleExportBackup', 'handleImportBackup']);
  need('makeBackupPanelProps', out.makeBackupPanelProps, []);
  need('makeBackupScreenProps', out.makeBackupScreenProps, []);
}

console.log(failures === 0 ? 'ANDROID_SURFACE_SHAPE_OK' : `ANDROID_SURFACE_SHAPE_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
