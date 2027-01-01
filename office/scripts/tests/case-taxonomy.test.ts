/**
 * قسم القضية ونوعها: النوع لازم يبقى من قايمة القسم نفسه.
 *
 * العيب اللي بيمنعه: قضية مدني بنوع «جنح»، أو نوع قديم محفوظ على قضية اتغيّر
 * قسمها. الشاشة بتسأل sectionHasKinds قبل ما توري خانة النوع، وnormalizeKind
 * بيرجّع فاضي لأي نوع مش من القسم — فالمخزن ما بياخدش قيمة غريبة.
 */
import assert from 'node:assert/strict';
import {
  CASE_SECTIONS,
  CASE_UNSPECIFIED,
  kindLabel,
  kindsOfSection,
  normalizeKind,
  sectionHasKinds,
  sectionLabel,
} from '../../src/lib/caseTaxonomy.ts';

const checks = [];
const check = (label, fn) => {
  try { fn(); checks.push(`PASS  ${label}`); } catch (error) { checks.push(`FAIL  ${label} — ${error.message}`); }
};

check('فيه أقسام معرّفة، وكل قسم له مفتاح واسم', () => {
  assert.ok(CASE_SECTIONS.length >= 5, `أقسام: ${CASE_SECTIONS.length}`);
  for (const section of CASE_SECTIONS) {
    assert.ok(String(section.key || '').trim(), 'قسم من غير مفتاح');
    assert.ok(String(section.label || '').trim(), `قسم ${section.key} من غير اسم`);
  }
});

check('قسم من غير أنواع ما بيعرضش خانة نوع', () => {
  const noKinds = CASE_SECTIONS.find((s) => (s.kinds || []).length === 0);
  assert.ok(noKinds, 'مفيش ولا قسم من غير أنواع — الاختبار محتاج واحد');
  assert.equal(sectionHasKinds(noKinds.key), false);
});

check('قسم له أنواع بيعرض خانة نوع، والنوع من قايمته بيترجع زي ما هو', () => {
  const withKinds = CASE_SECTIONS.find((s) => (s.kinds || []).length > 0);
  assert.ok(withKinds, 'مفيش قسم بأنواع');
  assert.equal(sectionHasKinds(withKinds.key), true);
  const kind = withKinds.kinds[0];
  assert.equal(normalizeKind(withKinds.key, kind), kind);
});

check('نوع مش من القسم بيترجع فاضي (مش بيتحفظ غلط)', () => {
  const withKinds = CASE_SECTIONS.find((s) => (s.kinds || []).length > 0);
  assert.equal(normalizeKind(withKinds.key, 'نوع مخترع'), '');
});

check('نوع قسم تاني ما بيتقبلش في القسم ده', () => {
  const two = CASE_SECTIONS.filter((s) => (s.kinds || []).length > 0);
  assert.ok(two.length >= 2, 'محتاج قسمين بأنواع على الأقل');
  const [first, second] = two;
  const foreign = (second.kinds || []).find((k) => !(first.kinds || []).includes(k));
  assert.ok(foreign, 'مفيش نوع مشترك بين القسمين');
  assert.equal(normalizeKind(first.key, foreign), '');
});

check('قسم مش موجود أو فاضي: «غير محدد» ومفيش أنواع', () => {
  assert.equal(sectionLabel(''), CASE_UNSPECIFIED);
  assert.equal(sectionLabel('قسم_مش_موجود'), CASE_UNSPECIFIED);
  assert.equal(kindsOfSection('').length, 0);
  assert.equal(kindLabel(''), CASE_UNSPECIFIED);
  assert.equal(kindLabel('  '), CASE_UNSPECIFIED);
});

const failures = checks.filter((line) => line.startsWith('FAIL'));
for (const line of checks) console.log(line);
console.log(failures.length ? `CASE_TAXONOMY_FAILED ${failures.length}` : `CASE_TAXONOMY_OK ${checks.length}/${checks.length}`);
process.exit(failures.length ? 1 : 0);
