/**
 * فحص سلامة صغير على فروع التسليم — مش الحماية الحقيقية.
 *
 * الحماية الحقيقية هي `acceptance` كـrequired check على الـPR لـ`main`.
 * الـacceptance مش بيشتغل غير على PR لـ`main` وعلى دفع لفروع التسليم، يعني:
 *   - على الدفع: الفرع دايمًا فرع تسليم، فالفحص ده بيمرّ في الحالة العادية.
 *   - على الـPR: اللي بيوقف الحالات الشاذة هو إن الهدف مش فرع تسليم، أو إن
 *     الـPR مصدره فرع تسليم على نفسه (main → main مثلًا).
 * القاعدة: الهدف (على PR) أو الفرع المدفوع (على push) لازم يكون
 * `main` أو `final/m110` أو `release/*`، والمصدر على الـPR ميكونش فرع تسليم.
 */
import { execFileSync } from 'node:child_process';

const run = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const head = run(['rev-parse', 'HEAD']);
// على pull_request: الهدف لازم فرع تسليم (GITHUB_BASE_REF)، والمصدر لازم
// ميكونش فرع تسليم (GITHUB_HEAD_REF) — مفيش PR من فرع تسليم على نفسه.
// على push: الفرع المدفوع عليه لازم يكون فرع تسليم.
const event = process.env.GITHUB_EVENT_NAME || '';
const baseRef = process.env.GITHUB_BASE_REF || '';
const headRef = process.env.GITHUB_HEAD_REF || '';
const isPullRequest = event === 'pull_request';
const branch = isPullRequest ? baseRef : run(['rev-parse', '--abbrev-ref', 'HEAD']);
// فروع التسليم بس: main و final/m110 و release/*.
// feat/ و fix/ و test/ ممنوعة تمامًا كفرع تسليم — الفرع اللي بيتشاف في الـPR
// هو اللي بيتحاسب، مش اسمه.
const DELIVERY_BRANCHES = ['main', 'final/m110'];
const DELIVERY_PREFIXES = ['release/'];
const acceptedBy = (b) => {
  if (!b || b === 'HEAD') return null;
  if (DELIVERY_BRANCHES.includes(b)) return `فرع تسليم معروف: ${b}`;
  const prefix = DELIVERY_PREFIXES.find((p) => b.startsWith(p));
  return prefix ? `فرع إصدار (${prefix}*): ${b}` : null;
};
const why = acceptedBy(branch);
const headIsDelivery = isPullRequest ? acceptedBy(headRef) !== null : false;
const problems = [];
if (!branch || branch === 'HEAD') problems.push('مفيش فرع للفحص (detached HEAD أو GITHUB_BASE_REF فاضي)');
else if (!why) {
  problems.push(
    `فرع غير متوقع: ${branch} — المسموح كفرع تسليم: ${DELIVERY_BRANCHES.join(' / ')} أو ${DELIVERY_PREFIXES.join(' / ')}*`,
  );
}
if (isPullRequest && headIsDelivery) {
  problems.push(`الـPR مصدره فرع تسليم (${headRef}) — فرع تسليم ما بيعملش PR على فرع تسليم`);
}
console.log(
  `BRANCH_SCOPE event=${event || 'local'} base=${isPullRequest ? baseRef || '(فاضي)' : '-'} head=${isPullRequest ? headRef || '(فاضي)' : branch} commit=${head.slice(0, 7)} delivery=${why || 'مرفوض'}`,
);
if (problems.length) {
  console.log('BRANCH_SCOPE_FAILED ' + problems.join(' | '));
  process.exit(1);
}
console.log('BRANCH_SCOPE_OK');
