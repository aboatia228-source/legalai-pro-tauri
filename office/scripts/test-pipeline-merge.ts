/**
 * قياس دمج استوديو الصياغة: نفس الوقائع، مرة بالقاموس ومرة بالدمج.
 *
 * البوابة: كل استشهاد كان متاح للصياغة قبل الدمج لازم يفضل متاح بعده (مفيش فقد)،
 * والدمج بيضيف أدلة من الكتب/المكتبة اللي القاموس ما وصلهاش.
 *
 * التشغيل: npx tsx scripts/test-pipeline-merge.ts
 */

import { runJudicialPipeline } from '../src/lib/judicial/pipeline';

const FACTS = [
  'الزوجة تريد التطليق للضرر بعد تعدي الزوج عليها بالضرب والسب، والزواج موثق بعقد رسمي ولهما أولاد.',
  'المتهم تصالح مع المجني عليه في جنحة ضرب وطلب وقف تنفيذ العقوبة.',
  'الحاضنة تطلب أمرًا على عريضة بثبوت الولاية التعليمية لصغارها بعد رفض الأب.',
  'المدعي يطلب فسخ عقد إيجار لعدم سداد الأجرة وتخلّف المستأجر عن الوفاء.',
  'مستفيد شيك بدون رصيد يطالب بقيمة الشيك والتعويض.',
];

const stubModel = async () => 'مذكرة مبدئية للقياس فقط.';

async function run(facts: string, merge: boolean) {
  process.env.LEGALAI_RETRIEVAL_MERGE = merge ? '1' : '0';
  return runJudicialPipeline({ facts } as never, { model: stubModel, maxRepairs: 0 });
}

let failures = 0;
let before = 0;
let after = 0;
let beforeMs = 0;
let afterMs = 0;

for (const facts of FACTS) {
  const t0 = Date.now();
  const off = await run(facts, false);
  const offMs = Date.now() - t0;
  const t1 = Date.now();
  const on = await run(facts, true);
  const onMs = Date.now() - t1;

  const onSet = new Set(on.trace.citations.map((citation) => citation.citation));
  // المواد: مطابقة بالحرف — أي مادة كانت متاحة قبل لازم تفضل متاحة.
  // الكتب: العدد مش الهوية — الفهرس بيرجّع صفحات تانية بنفس الغرض، فالمهم إن
  // أدلة الكتب ما تقلّش، مش إن الصفحة بعينها هي هي.
  const lost = off.trace.citations.filter(
    (citation) => !onSet.has(citation.citation) && !/—\s*ص\s/.test(citation.citation),
  );
  if (on.trace.bookPages < off.trace.bookPages) {
    failures += 1;
    console.error(`✗ ${facts.slice(0, 40)}… — أدلة الكتب قلت: ${off.trace.bookPages} → ${on.trace.bookPages}`);
    continue;
  }
  before += off.trace.citations.length;
  after += on.trace.citations.length;
  beforeMs += offMs;
  afterMs += onMs;

  if (lost.length) {
    failures += 1;
    console.error(`✗ ${facts.slice(0, 40)}… — ضاع ${lost.length}: ${lost.slice(0, 2).map((c) => c.citation).join(' | ')}`);
    continue;
  }
  console.log(
    `✓ ${facts.slice(0, 40)}… — استشهادات: قبل ${off.trace.citations.length} · بعد ${on.trace.citations.length} · كتب: قبل ${off.trace.bookPages} · بعد ${on.trace.bookPages} · ${offMs}ms → ${onMs}ms`,
  );
}

console.log(`\nالإجمالي: استشهادات ${before} → ${after} (+${after - before}) · الزمن ${beforeMs}ms → ${afterMs}ms`);
if (failures) {
  console.error(`فشل: ${failures} واقعة فقدت استشهادات.`);
  process.exit(1);
}
console.log('تمام: مفيش فقد، والدمج بيوسّع الأدلة المتاحة للصياغة.');
