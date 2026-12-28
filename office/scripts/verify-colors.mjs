/**
 * بوابة الألوان: كل لون واجهة لازم ييجي من متغيّر ثيم، مش قيمة ثابتة.
 * بتفشل على أي hex/rgb/hsl ثابت في مكوّنات الواجهة، والاستثناءات مكتوبة
 * بالاسم والسبب (ألوان مستندات/طباعة/رسم على canvas، وألوان بيانات مخزّنة).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['src/components', 'src/lib'];
const SCAN_FILES = ['src/App.tsx'];

// ملفات مسموح لها بقيم ثابتة، ولها سبب مكتوب.
const ALLOWED = [
  ['src/config/themePalettes.ts', 'ملف الثيم نفسه — ده مصدر كل لون'],
  ['src/config/dataColors.ts', 'ألوان بيانات بتتخزن في السجل (لون مجلد/ترويسة/ختم)'],
  ['src/components/DocumentScanner/CornerCropper.tsx', 'رسم على canvas (أخضر/أزرق مؤشرات السحب) — مش واجهة'],
  ['src/components/JudicialAIStudio.tsx', 'خطوط سوداء في معاينة الطباعة (A4) — لون ورق مش لون واجهة'],
  ['src/components/PleadingWordEditor.tsx', 'HTML مطبوع للعريضة — أسود/أبيض ورق'],
  ['src/components/document/paper.ts', 'ورقة A4 المطبوعة (الطلبات/استوديو الصياغة) — أبيض/أسود ورق مش ألوان واجهة'],
  ['src/lib/docx/letterhead.ts', 'توليد مستند Word'],
  ['src/lib/docx/exportPleading.ts', 'توليد مستند Word'],
  ['src/lib/lawsuitDraftEngine.ts', 'HTML مستند مطبوع'],
  ['src/lib/printPdfUtils.ts', 'HTML ورق مطبوع (PDF) — ألوان ورق مش واجهة'],
  ['src/lib/appBars.ts', 'لون شريط نظام (شريط الحالة) بيتحسب من الثيم نفسه'],
];
const allowed = new Map(ALLOWED);
const PATTERN = /#[0-9a-fA-F]{3,8}\b|\brgba?\(\s*\d+\s*,|\bhsla?\(\s*\d+\s*,/;

const files = [];
for (const dir of SCAN_DIRS) {
  const walk = (d) => {
    for (const entry of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
      const rel = path.join(d, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(rel);
    }
  };
  walk(dir);
}
files.push(...SCAN_FILES.filter((f) => fs.existsSync(path.join(root, f))));

const hits = [];
for (const rel of files) {
  const normalized = rel.split(path.sep).join('/');
  if (allowed.has(normalized)) continue;
  const lines = fs.readFileSync(path.join(root, rel), 'utf8').split('\n');
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    // سطور التعليقات (// أو /* ... */) مش كود — مفيش لون بيتنفّذ منها.
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
    // قيمة احتياطية جوه var(--theme, #fff) مش لون ثابت: اللون نفسه من متغيّر
    // الثيم، والاحتياطي بيتنفّذ بس لو المتغيّر مش موجود.
    const code = line.replace(/var\([^()]*\)/g, 'var()');
    // استثناء مكتوب على السطر نفسه: // color-gate-allow: <السبب>
    if (/color-gate-allow:\s*\S/.test(line)) return;
    if (PATTERN.test(code)) hits.push(`${normalized}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
}

if (hits.length > 0) {
  console.log('COLOR_GATE_FAILED — ألوان ثابتة بره الثيم:');
  for (const hit of hits.slice(0, 40)) console.log('  ' + hit);
  console.log(`المجموع: ${hits.length}`);
  process.exit(1);
}
console.log(`COLOR_GATE_OK — ${files.length} ملف، صفر لون ثابت بره الثيم (${allowed.size} استثناء مكتوب)`);
