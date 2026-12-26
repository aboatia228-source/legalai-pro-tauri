#!/usr/bin/env node
/**
 * بوابة حزمة الأندرويد: صفر أثر للذكاء القضائي.
 *
 * بتفتح الحزمة المبنية نفسها (dist-android) وبتدوّر على أسماء الموديولات
 * والدوال والنصوص بتاعة الذكاء القضائي. أي نتيجة = الحاجة لسه في التطبيق،
 * يعني ما اتشالتش — حتى لو الشاشة مخفية.
 *
 * الشرط مش «الشاشة مش بتعرضه»، الشرط: الاسم مش موجود في الحزمة خالص.
 * وفي نفس الوقت: الموسوعة لازم تكون موجودة (هي اللي بتفضل على التليفون).
 *
 * الاستخدام: node scripts/verify-android-bundle.mjs [dir]   (الافتراضي dist-android)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2] || 'dist-android');
const assets = path.join(dir, 'assets');

// أسماء الموديولات والدوال والنصوص بتاعة الذكاء القضائي.
const FORBIDDEN = [
  'ai-assistant',
  'الذكاء القضائي',
  'استوديو الصياغة',
  'تحليل القضايا',
  'المواعيد والسبوابق',
  'judicial-draft',
  'analyze-case-dossier',
  'deadlines-research',
  'assistant-chat',
  'AIAssistantTab',
  'AiModelPanel',
  'JudicialAIStudio',
  'CaseIntelligenceAnalyzer',
  'LegalDeadlinesResearcher',
  'FloatingLegalRobot',
  'judicialAiClient',
  // محرّك الموديل وخدماته — مش على التليفون
  'llama',
  'gguf',
  'Qwen3',
  'ai-runtime',
  'ai-retry',
  'ai-verify',
  'AiRuntimeBanner',
  'الذكاء المحلي',
  // النسخ الاحتياطي: اتشال من حزمة الأندرويد بنفس الطريقة (سطح build-time).
  'النسخ الاحتياطي',
  'نسخة احتياطية',
  'BackupScreen',
  'FullBackupPanel',
  'JsonBackupCard',
  'BackupBanner',
  'BackupSettingsSection',
  'useBackupState',
  'useBackupJsonActions',
  'handleExportBackup',
  'handleImportBackup',
  'listLocalBackups',
  'createLocalBackup',
  'restoreLocalBackup',
  'deleteLocalBackup',
  'Legal_Office_Backup',
  'onOpenBackupScreen',
  'onExportJsonBackup',
  'onImportJsonBackup',
];
// الموسوعة لازم تكون في الحزمة.
const REQUIRED = ['encyclopedia', 'موسوعة'];
// وعلى الكمبيوتر النسخ الاحتياطي لازم يكون موجود — الإثبات إننا شلناه من
// التليفون بس، مش من البرنامج.
const REQUIRED_DESKTOP = ['النسخ الاحتياطي', 'نسخة احتياطية', 'Legal_Office_Backup'];

if (!fs.existsSync(assets)) {
  // القاعدة بتبني حزمة الأندرويد بنفسها لو مش موجودة، عشان تشتغل في أي تشغيل
  // من غير خطوة يدوية قبلها.
  console.log(`[bundle] مفيش حزمة — بتبني ${dir} بـLEGALAI_TARGET=android`);
  const build = spawnSync('npx', ['vite', 'build', '--outDir', dir, '--emptyOutDir'], {
    cwd: path.resolve('.'),
    env: { ...process.env, LEGALAI_TARGET: 'android' },
    stdio: 'inherit',
  });
  if (build.status !== 0 || !fs.existsSync(assets)) {
    console.log(`ANDROID_BUNDLE_SCAN_FAILED فشل بناء الحزمة (${build.status})`);
    process.exit(1);
  }
}
const files = fs.readdirSync(assets).filter((f) => /\.(js|css|html)$/.test(f)).map((f) => path.join(assets, f));
const read = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));

let failures = 0;
for (const token of FORBIDDEN) {
  const hits = files.filter((f) => read.get(f).includes(token));
  if (hits.length) {
    failures += 1;
    console.log(`FAIL  «${token}» لسه في الحزمة — ${hits.map((h) => path.basename(h)).join(', ')}`);
  }
}
for (const token of REQUIRED) {
  const hits = files.filter((f) => read.get(f).includes(token));
  if (!hits.length) {
    failures += 1;
    console.log(`FAIL  «${token}» مش موجود في الحزمة — الموسوعة لازم تفضل`);
  }
}
// فحص الجهة التانية: حزمة الكمبيوتر (dist) فيها النسخ الاحتياطي فعلًا.
const desktopDir = path.resolve('dist/assets');
if (!fs.existsSync(desktopDir)) {
  console.log('[bundle] مفيش حزمة كمبيوتر — بتبني dist');
  spawnSync('npx', ['vite', 'build'], { cwd: path.resolve('.'), stdio: 'inherit' });
}
if (fs.existsSync(desktopDir)) {
  const deskFiles = fs.readdirSync(desktopDir).filter((f) => /\.(js|css)$/.test(f)).map((f) => path.join(desktopDir, f));
  const deskText = deskFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  for (const token of REQUIRED_DESKTOP) {
    if (!deskText.includes(token)) {
      failures += 1;
      console.log(`FAIL  «${token}» مش موجود في حزمة الكمبيوتر — النسخ الاحتياطي اتشال من النسختين`);
    }
  }
} else {
  failures += 1;
  console.log('FAIL  مفيش حزمة كمبيوتر نقيس عليها');
}

console.log(`ANDROID_BUNDLE_SCAN files=${files.length} forbidden=${FORBIDDEN.length} failures=${failures}`);
console.log(failures === 0 ? 'ANDROID_BUNDLE_NO_JUDICIAL_AI_OK' : `ANDROID_BUNDLE_SCAN_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
