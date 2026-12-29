/**
 * عملية فهرس الموسوعة: بتشيل الفهرس بدل الهب.
 *
 * السبب: فك 117 ميجا وبناء 4٫3 مليون مدخل و433 ميجا ذاكرة مش شغل يتعمل جوه
 * عملية الهب، لأن أي ضغط ذاكرة ساعتها بيوقّع البرنامج كله. هنا لو حصل،
 * العملية دي بتموت لوحدها والهب بيسجل ويكمّل.
 *
 * البروتوكول بسيط ومتوافق مع corpusClient: سؤال واحد في كل سطر على stdin
 * ({id, question, options}) والرد في سطر ({id, ok, result}) أو ({id, ok:false, error}).
 * وطلب خاص {id, type:'warm'} بيبني الفهرس قبل أول سؤال.
 */
import { searchLegalCorpus, warmCorpus } from './assistantCorpus';
// نفس كاتب الردود اللي منفّذي النسخة الاحتياطية بيستخدموه — مكان واحد،
// عشان بروتوكول العملية الابنة ما يبقاش له نسختين مختلفتين.
import { say } from '../../../node-services/hostCommon.cjs';

const answerOne = (message: any) => {
  const id = message?.id;
  try {
    if (message?.type === 'warm') {
      const warm = warmCorpus();
      say({ id, ok: warm.ok, result: warm, error: warm.ok ? undefined : warm.error });
      return;
    }
    const question = String(message?.question || '');
    if (!question.trim()) {
      say({ id, ok: false, error: 'سؤال فاضي' });
      return;
    }
    const result = searchLegalCorpus(question, message?.options || {});
    say({ id, ok: true, result });
  } catch (error: any) {
    say({ id, ok: false, error: String((error && error.message) || error) });
  }
};

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let index = buffer.indexOf('\n');
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) {
      try {
        answerOne(JSON.parse(line));
      } catch {
        say({ ok: false, error: 'رسالة مش JSON' });
      }
    }
    index = buffer.indexOf('\n');
  }
});

// المدخل اتقفل = الهب قفل أو قفل العميل: نخرج بهدوء.
process.stdin.on('end', () => {
  process.exit(0);
});
