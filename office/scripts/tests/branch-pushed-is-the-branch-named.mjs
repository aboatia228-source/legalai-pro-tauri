/**
 * الدرس ٤: الفرع اللي اتدفع فعلًا لازم يتأكد قبل ما يتسمى في أي تقرير.
 * الاختبار بيقارن رأس الفرع على الريموت بالكوميت اللي عندنا — مش بيثق في
 * الذاكرة ولا في اسم الفرع المكتوب في رسالة.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const cwd = new URL('../..', import.meta.url).pathname;
const run = (args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) console.log(`PASS  ${label}`);
  else { failures += 1; console.log(`FAIL  ${label} — ${String(detail).slice(0, 200)}`); }
};

// الشجرة دي بتدفع بعنوان صريح، فمفيش origin. بنستخدم عنوان المستودع نفسه —
// الريبو عام، فالسؤال بيتسأل من غير توكن.
const REPO_URL = 'https://github.com/aboatia228-source/legalai-pro-tauri.git';
let remote = '';
try { remote = run(['remote', 'get-url', 'origin']); } catch { remote = REPO_URL; }

const head = run(['rev-parse', 'HEAD']);
const branch = (() => { try { return run(['rev-parse', '--abbrev-ref', 'HEAD']); } catch { return 'HEAD'; } })();
// على pull_request الـcheckout بيبقى detached HEAD، فمفيش فرع محلي يقارن بالريموت.
// القاعدة دي لسطور الدفع، والـPR بيفحص الكود نفسه.
if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
  console.log('PASS  فحص الفرع المدفوع متخطى على pull_request (detached HEAD من GitHub)');
  console.log('BRANCH_PUSHED_OK');
  process.exit(0);
}
const remoteHeads = run(['ls-remote', remote, 'refs/heads/*'])
  .split('\n')
  .map((line) => line.split('\t'))
  .filter((parts) => parts.length === 2);

check('١ في فرع حقيقي مش detached', branch !== 'HEAD', branch);
const sameName = remoteHeads.find(([, ref]) => ref === `refs/heads/${branch}`);
if (sameName) {
  check(`٢ الفرع «${branch}» على الريموت بيشير لنفس الكوميت اللي عندنا`, sameName[0] === head, `remote=${sameName[0].slice(0, 8)} local=${head.slice(0, 8)}`);
} else {
  const containing = remoteHeads.filter(([sha]) => sha === head);
  check(`٢ الكوميت اللي عندنا موجود على الريموت في فرع باسمه`, containing.length > 0, `local=${head.slice(0, 8)} branches=${remoteHeads.map(([, r]) => r).join(',')}`);
}

// الدرس ٦: مفيش تسليم ببناء فيه عيب معروف. القائمة لو فيها بند مفتوح، البوابة حمراء.
// المسار الصح من scripts/tests/ لمجلد المستودع: ٣ مستويات فوق. المسار القديم
// (مستويين) كان بيشاور على office/docs — مش موجود — فالبوابة كانت بتقول
// «مفيش عيوب مفتوحة» وهي أصلاً ما قرأتش الملف. ده اللي خلّى ٩ بنود موثّقة
// تعدّي. وملف العيوب المفقود بقى فشل صريح، مش نجاح.
const defects = ['../../../docs/known-defects.md', '../../../KNOWN-DEFECTS.md']
  .map((p) => new URL(p, import.meta.url).pathname)
  .find((p) => fs.existsSync(p));
if (!defects) {
  check('٣ ملف العيوب المعروفة موجود ومقروء', false, 'مفيش docs/known-defects.md في المستودع');
} else {
  const open = fs.readFileSync(defects, 'utf8').split('\n').filter((l) => /^\s*[-*]\s*\[ \]/.test(l));
  check('٣ مفيش عيب معروف مفتوح في قائمة العيوب', open.length === 0, `${open.length} بند مفتوح في ${defects}`);
}

console.log(failures === 0 ? 'BRANCH_PUSHED_OK' : `BRANCH_PUSHED_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
