/** الفرع اللي بنسلّم منه هو اللي بنشتغل عليه: مفيش شغل على فرع تاني بيتسرب
 *  للتسليم، ومفيش شغل على فرع التسليم بيتوه في فرع تاني. */
import { execFileSync } from 'node:child_process';

const run = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const head = run(['rev-parse', 'HEAD']);
// على pull_request GitHub بيعمل checkout بـdetached HEAD، فـ`rev-parse
// --abbrev-ref` بترجع HEAD ومش بتقول اسم الفرع. الفرع اللي بيتحاسب هو فرع
// الـPR نفسه، وبنقراه من GITHUB_HEAD_REF — مفيش تخطي للفحص على الـPR.
const event = process.env.GITHUB_EVENT_NAME || '';
const headRef = process.env.GITHUB_HEAD_REF || '';
const branch = event === 'pull_request' && headRef ? headRef : run(['rev-parse', '--abbrev-ref', 'HEAD']);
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
const problems = [];
if (!branch || branch === 'HEAD') problems.push('detached HEAD — مفيش فرع');
else if (!why) {
  problems.push(
    `فرع غير متوقع: ${branch} — المسموح كفرع تسليم: ${DELIVERY_BRANCHES.join(' / ')} أو ${DELIVERY_PREFIXES.join(' / ')}*`,
  );
}
console.log(`BRANCH_SCOPE branch=${branch} head=${head.slice(0, 7)} delivery=${why || 'مرفوض'}`);
if (problems.length) {
  console.log('BRANCH_SCOPE_FAILED ' + problems.join(' | '));
  process.exit(1);
}
console.log('BRANCH_SCOPE_OK');
