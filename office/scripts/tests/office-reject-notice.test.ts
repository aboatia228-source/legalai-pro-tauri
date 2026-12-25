/**
 * رسالة رفض السجل عند المكتب: مرة واحدة، ونص واحد لكل سبب.
 * القاعدة: «٢ سجل اترفض» ما تتكررش جوه نفس الرسالة، وما ترجعش كل مزامنة.
 */
import { buildRejectNotice } from '../../src/lib/officeRejectNotice';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};

const twoSameReason = [
  { collection: 'sessions', id: 's1', error: 'OFFICE_IS_MASTER' },
  { collection: 'sessions', id: 's2', error: 'OFFICE_IS_MASTER' },
];

// ١) نفس السبب في سجلين: الجملة تطلع مرة واحدة والعدد ٢.
const first = buildRejectNotice({ rejectedCount: 2, droppedByScope: 0, reasons: twoSameReason, announced: {} });
check('رسالة واحدة للرفضين', Boolean(first), first?.notice || '(مفيش رسالة)');
const occurrences = (first?.notice.match(/المكتب عدّل السجل ده/g) || []).length;
check('السبب مش متكرر جوه الرسالة', occurrences === 1, `مرات=${occurrences}`);
check('العدد بيقول ٢ سجل', (first?.notice || '').includes('2 سجل اترفض عند المكتب'), first?.notice || '');
check('فيها تنبيه الرجوع لقيمة المكتب', (first?.notice || '').includes('الصف هيرجع لقيمة المكتب'), first?.notice || '');

// ٢) نفس الرفض تاني في المزامنة اللي بعدها: ما يطلعش تاني.
const second = buildRejectNotice({
  rejectedCount: 2, droppedByScope: 0, reasons: twoSameReason, announced: first?.next || {},
});
check('نفس الرفض ما يتكررش في المزامنة الجاية', second === null, second ? second.notice : 'null');

// ٣) سجل جديد بنفس السبب: يطلع، والعدد ١.
const third = buildRejectNotice({
  rejectedCount: 3,
  droppedByScope: 0,
  reasons: [...twoSameReason, { collection: 'sessions', id: 's3', error: 'OFFICE_IS_MASTER' }],
  announced: first?.next || {},
});
check('السجل الجديد بيبان لوحده', Boolean(third) && (third?.notice || '').includes('1 سجل اترفض'), third?.notice || 'null');

// ٤) بعد مزامنة نضيفة (السجل اتصفّر) نفس الرفض يبان تاني.
const afterClean = buildRejectNotice({ rejectedCount: 2, droppedByScope: 0, reasons: twoSameReason, announced: {} });
check('بعد ما الرفض ينتهي، التغيير الجديد يبان من أول مرة', Boolean(afterClean));

// ٥) أكواد مختلفة: كل سبب يتقال، والعدد ٢.
const mixed = buildRejectNotice({
  rejectedCount: 2,
  droppedByScope: 0,
  reasons: [
    { collection: 'clients', id: 'c1', error: 'CLIENT_MANAGER_ONLY' },
    { collection: 'sessions', id: 's1', error: 'OFFICE_IS_MASTER' },
  ],
  announced: {},
});
check('سببين مختلفين بيتقالوا الاتنين',
  Boolean(mixed) && (mixed?.notice || '').includes('بيانات الموكلين') && (mixed?.notice || '').includes('المكتب عدّل السجل'),
  mixed?.notice || 'null');

// ٦) رفض بالعدّاد بس (مفيش معرّفات): يتقال مرة، وما يتكررش بنفس العدد.
const scopeOnly = buildRejectNotice({ rejectedCount: 0, droppedByScope: 3, reasons: [], announced: {} });
check('العدّاد بيطلع لوحده', Boolean(scopeOnly) && (scopeOnly?.notice || '').includes('3 سجل اتجاهل عند المكتب'), scopeOnly?.notice || 'null');
const scopeAgain = buildRejectNotice({ rejectedCount: 0, droppedByScope: 3, reasons: [], announced: scopeOnly?.next || {} });
check('نفس العدّاد ما يتكررش', scopeAgain === null, scopeAgain ? scopeAgain.notice : 'null');

if (failures > 0) {
  console.log(`\nOFFICE_REJECT_NOTICE_FAILED ${failures}`);
  process.exit(1);
}
console.log('\nOFFICE_REJECT_NOTICE_OK');
