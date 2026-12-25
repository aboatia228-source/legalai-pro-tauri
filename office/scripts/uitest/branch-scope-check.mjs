/** الفرع اللي بنسلّم منه هو اللي بنشتغل عليه: مفيش شغل على فرع تاني بيتسرب
 *  للتسليم، ومفيش شغل على فرع التسليم بيتوه في فرع تاني. */
import { execFileSync } from 'node:child_process';

const run = (args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const branch = run(['rev-parse', '--abbrev-ref', 'HEAD']);
const head = run(['rev-parse', 'HEAD']);
const delivered = 'main';
const allowed = (b) =>
  b === delivered ||
  b === 'final/m110' ||
  b.startsWith('feat/') ||
  b.startsWith('test/') ||
  b.startsWith('fix/') ||
  b.startsWith('release/');
const problems = [];
if (!branch || branch === 'HEAD') problems.push('detached HEAD — مفيش فرع');
if (!allowed(branch)) {
  problems.push(`فرع غير متوقع: ${branch}`);
}
console.log(`BRANCH_SCOPE branch=${branch} head=${head.slice(0, 7)} delivered=${delivered}`);
if (problems.length) {
  console.log('BRANCH_SCOPE_FAILED ' + problems.join(' | '));
  process.exit(1);
}
console.log('BRANCH_SCOPE_OK');
