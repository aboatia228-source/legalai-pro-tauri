import type { DeadlineRule } from './types';

/**
 * The rules, each read out of the article it cites.
 *
 * Three deliberate behaviours. Every rule carries the window in which its version of the law
 * governs, because the codes change: the Criminal Procedure Code 150/1950 stops applying to events
 * after 30 September 2027, and no date is produced for a trigger date the engine has no version for.
 * The three articles whose text is an amended text not yet checked against the Official Gazette are
 * listed as 'needs-verification' and never produce a date. And two rule families the office asked to
 * park (economic courts, tax appeals) are listed as 'parked': visible, explained, and silent.
 *
 * A rule entry per article, not per paragraph: the prosecutor's longer period in article 227 and in
 * article 406 is the same article, so it is the amount that changes with the party moving, not the
 * rule.
 */

const VERIFY = 'النص المشتق من تعديل لم يُراجع على الجريدة الرسمية بعد. القاعدة موقوفة حتى مطابقة النص.';
const PARKED = 'مؤجلة بقرار المكتب: مفيش نص متحقق بعد. بتتفعّل لما تيجي قضية من النوع ده ويتراجع نصها.';

export const DEADLINE_RULES: DeadlineRule[] = [
  {
    id: 'appeal_civil',
    name: 'استئناف حكم محكمة أول درجة',
    branch: 'civil',
    citation: {
      code: '13/1968',
      number: '227',
      quote:
        'ميعاد الاستئناف أربعون يوماً ما لم ينص القانون على غير ذلك. ويكون الميعاد خمسة عشر يوماً في المواد المستعجلة أياً كانت المحكمة التي أصدرت الحكم. ويكون ميعاد الاستئناف ستين يوماً بالنسبة للنائب العام أو من يقوم مقامه.',
      note: 'وبدء الميعاد في المادة 213: من تاريخ صدور الحكم، ومن تاريخ إعلانه إذا تخلف المحكوم عليه عن الحضور في جميع الجلسات ولم يقدم مذكرة بدفاعه. ولا معارضة في المواد المدنية: الطريق هو الاستئناف.',
    },
    status: 'active',
    effectiveFrom: '1968-11-09',
    effectiveTo: null,
    unit: 'days',
    amount: { party: 40, public_prosecutor: 60 },
    start: 'judgment',
    needs: [
      { field: 'judgmentDate', label: 'تاريخ صدور الحكم', why: 'بداية الحساب في المادة 213' },
      { field: 'attendedAllSessions', label: 'هل حضر المحكوم عليه أي جلسة أو قدّم مذكرة', why: 'هو الفاصل بين البدء من الصدور والبدء من الإعلان' },
    ],
    addDistance: true,
    holidayRule: 'article18',
  },
  {
    id: 'appeal_urgent',
    name: 'استئناف في المواد المستعجلة',
    branch: 'civil',
    citation: {
      code: '13/1968',
      number: '227',
      quote: 'ويكون الميعاد خمسة عشر يوماً في المواد المستعجلة أياً كانت المحكمة التي أصدرت الحكم.',
    },
    status: 'active',
    effectiveFrom: '1968-11-09',
    effectiveTo: null,
    unit: 'days',
    amount: 15,
    start: 'judgment',
    needs: [{ field: 'judgmentDate', label: 'تاريخ صدور الحكم', why: 'بداية الحساب' }],
    appliesWhen: (facts) =>
      facts.urgency === 'urgent' ? null : 'المادة تخص المواد المستعجلة، ونوع المادة المسجّل ليس مستعجلًا.',
    addDistance: true,
    holidayRule: 'article18',
  },
  {
    id: 'cassation_civil',
    name: 'الطعن بالنقض في المواد المدنية والتجارية',
    branch: 'civil',
    citation: {
      code: '13/1968',
      number: '252',
      quote: 'ميعاد الطعن بطريق النقض ستون يوماً. ولا يسري هذا الميعاد على الطعن الذي يرفعه النائب العام لمصلحة القانون وفقاً للمادة 250.',
      note: 'والشكل في المادة 253: صحيفة تودع قلم كتاب محكمة النقض وتشتمل على أسباب الطعن، وإلا كانت باطلة.',
    },
    status: 'active',
    effectiveFrom: '1968-11-09',
    effectiveTo: null,
    unit: 'days',
    amount: 60,
    start: 'judgment',
    needs: [{ field: 'judgmentDate', label: 'تاريخ صدور الحكم', why: 'بداية الحساب' }],
    addDistance: true,
    holidayRule: 'article18',
  },
  {
    id: 'retrial',
    name: 'التماس إعادة النظر',
    branch: 'civil',
    citation: {
      code: '13/1968',
      number: '242',
      quote:
        'ميعاد الالتماس أربعون يوماً. ولا يبدأ في الحالات المنصوص عليها في الفقرات الأربع الأولى من المادة السابقة إلا من اليوم الذي ظهر فيه الغش أو الذي أقر فيه بالتزوير فاعله أو حكم بثبوته أو الذي حكم فيه على شاهد الزور أو اليوم الذي ظهرت فيه الورقة المحتجزة.',
    },
    status: 'active',
    effectiveFrom: '1968-11-09',
    effectiveTo: null,
    unit: 'days',
    amount: 40,
    start: 'reason',
    needs: [{ field: 'reasonDate', label: 'تاريخ ظهور سبب الالتماس', why: 'الميعاد لا يبدأ إلا من السبب المحدد في المادة 241' }],
    holidayRule: 'article18',
  },
  {
    id: 'payment_order',
    name: 'التظلم من أمر الأداء',
    branch: 'civil',
    citation: {
      code: '13/1968',
      number: '206',
      quote:
        'يجوز للمدين التظلم من الأمر خلال عشرة أيام من تاريخ إعلانه إليه… ويبدأ ميعاد استئناف الأمر إن كان قابلًا له من تاريخ فوات ميعاد التظلم منه أو من تاريخ اعتبار التظلم كأن لم يكن.',
    },
    status: 'active',
    effectiveFrom: '1968-11-09',
    effectiveTo: null,
    unit: 'days',
    amount: 10,
    start: 'service',
    needs: [{ field: 'serviceDate', label: 'تاريخ إعلان الأمر للمدين', why: 'بداية الميعاد' }],
    holidayRule: 'article18',
    interruption: 'التظلم يجب أن يكون مسببًا وإلا كان باطلًا.',
  },
  {
    id: 'criminal_appeal',
    name: 'استئناف الحكم في الجنح والمخالفات',
    branch: 'criminal',
    citation: {
      code: '150/1950',
      number: '406',
      quote:
        'يحصل الاستئناف بتقرير في قلم كتاب المحكمة التي أصدرت الحكم في ظرف عشرة أيام من تاريخ النطق بالحكم الحضوري، أو الحكم الصادر في المعارضة، أو من تاريخ انقضاء الميعاد المقرر للمعارضة في الحكم الغيابي، أو من تاريخ الحكم باعتبارها كأن لم تكن.',
      note: 'المادة 406 من القانون 150/1950 سارية اليوم. أحكام القانون الجديد للأحداث الواقعة من أول أكتوبر 2027 غير مجهزة في المحرك بقرار المكتب، فلا يُحسب عليها ميعاد.',
    },
    status: 'active',
    effectiveFrom: '1951-11-14',
    effectiveTo: '2027-09-30',
    unit: 'days',
    amount: { party: 10, public_prosecutor: 30 },
    start: 'judgment',
    needs: [
      { field: 'judgmentDate', label: 'تاريخ النطق بالحكم', why: 'بداية الميعاد في الحكم الحضوري' },
      { field: 'judgmentKind', label: 'نوع الحكم', why: 'لكل نوع بداية مختلفة في المادة نفسها' },
    ],
    addDistance: true,
    holidayRule: 'practice',
  },
  {
    id: 'criminal_objection',
    name: 'المعارضة في الحكم الغيابي الجنائي',
    branch: 'criminal',
    citation: {
      code: '150/1950',
      number: '398',
      quote:
        'تقبل المعارضة في الأحكام الغيابية الصادرة في الجنح المعاقب عليها بعقوبة مقيدة للحرية، وذلك من المتهم أو من المسئول عن الحقوق المدنية في خلال العشرة الأيام التالية لإعلانه بالحكم الغيابي خلاف ميعاد المسافة القانونية.',
    },
    status: 'needs-verification',
    statusReason: VERIFY,
    effectiveFrom: '1951-11-14',
    effectiveTo: '2027-09-30',
    unit: 'days',
    amount: 10,
    start: 'service',
    needs: [{ field: 'serviceDate', label: 'تاريخ إعلان الحكم الغيابي', why: 'بداية الميعاد' }],
    addDistance: true,
    holidayRule: 'practice',
  },
  {
    id: 'criminal_cassation',
    name: 'الطعن بالنقض في المواد الجنائية',
    branch: 'criminal',
    citation: {
      code: '57/1959',
      number: '34',
      quote:
        'يحصل الطعن بتقرير في قلم كتاب المحكمة التي أصدرت الحكم في ظرف ستين يوماً من تاريخ الحكم الحضوري، أو من تاريخ انقضاء ميعاد المعارضة أو من تاريخ الحكم الصادر في المعارضة. ويجب إيداع الأسباب التي بني عليها الطعن في هذا الميعاد.',
    },
    status: 'needs-verification',
    statusReason: VERIFY,
    effectiveFrom: '1959-02-21',
    effectiveTo: null,
    unit: 'days',
    amount: 60,
    start: 'judgment',
    needs: [{ field: 'judgmentDate', label: 'تاريخ الحكم', why: 'بداية الميعاد' }],
    addDistance: true,
    holidayRule: 'practice',
  },
  {
    id: 'criminal_lapse',
    name: 'سقوط الدعوى العمومية',
    branch: 'criminal',
    citation: {
      code: '150/1950',
      number: '15',
      quote:
        'تنقضي الدعوى الجنائية في مواد الجنايات بمضي عشر سنين من يوم وقوع الجريمة، وفي مواد الجنح بمضي ثلاث سنين، وفي مواد المخالفات بمضي سنة، ما لم ينص القانون على خلاف ذلك.',
    },
    status: 'needs-verification',
    statusReason: VERIFY,
    effectiveFrom: '1951-11-14',
    effectiveTo: '2027-09-30',
    unit: 'years',
    amount: 3,
    start: 'crime',
    needs: [{ field: 'crimeDate', label: 'تاريخ وقوع الجريمة', why: 'بداية المدة' }],
    holidayRule: 'none',
  },
  {
    id: 'admin_annulment',
    name: 'دعوى إلغاء القرار الإداري',
    branch: 'administrative',
    citation: {
      code: '47/1972',
      number: '24',
      quote:
        'ميعاد رفع الدعوى أمام المحكمة فيما يتعلق بطلبات الإلغاء ستون يوماً من تاريخ نشر القرار الإداري المطعون فيه في الجريدة الرسمية أو في النشرات التي تصدرها المصالح العامة أو إعلان صاحب الشأن به. وينقطع سريان هذا الميعاد بالتظلم إلى الهيئة الإدارية التي أصدرت القرار أو الهيئات الرئاسية.',
    },
    status: 'active',
    effectiveFrom: '1972-10-05',
    effectiveTo: null,
    unit: 'days',
    amount: 60,
    start: 'notice',
    needs: [{ field: 'noticeDate', label: 'تاريخ نشر القرار أو إعلان صاحب الشأن به', why: 'بداية الميعاد' }],
    holidayRule: 'article18',
    interruption: 'التظلم يقطع الميعاد، وعلى الجهة أن تبت في ستين يوماً، ومضيها دون رد يساوي رفضاً.',
  },
  {
    id: 'admin_supreme',
    name: 'الطعن أمام المحكمة الإدارية العليا',
    branch: 'administrative',
    citation: {
      code: '47/1972',
      number: '23',
      quote:
        'ويكون لذوي الشأن ولرئيس هيئة مفوضي الدولة أن يطعن في تلك الأحكام خلال ستين يوماً من تاريخ صدور الحكم وذلك مع مراعاة الأحوال التي يوجب عليه القانون فيها الطعن في الحكم.',
    },
    status: 'active',
    effectiveFrom: '1972-10-05',
    effectiveTo: null,
    unit: 'days',
    amount: 60,
    start: 'judgment',
    needs: [{ field: 'judgmentDate', label: 'تاريخ صدور الحكم', why: 'بداية الميعاد' }],
    holidayRule: 'article18',
  },
  {
    id: 'arbitration_annulment',
    name: 'دعوى بطلان حكم التحكيم',
    branch: 'arbitration',
    citation: {
      code: '27/1994',
      number: '54',
      quote: 'ترفع دعوى بطلان حكم التحكيم خلال التسعين يوماً التالية لتاريخ إعلان حكم التحكيم للمحكوم عليه.',
    },
    status: 'active',
    effectiveFrom: '1994-05-22',
    effectiveTo: null,
    unit: 'days',
    amount: 90,
    start: 'award',
    needs: [{ field: 'awardServiceDate', label: 'تاريخ إعلان حكم التحكيم', why: 'بداية الميعاد' }],
    holidayRule: 'article18',
  },
  {
    id: 'family_appeal',
    name: 'استئناف أحكام الأحوال الشخصية',
    branch: 'family',
    citation: {
      code: '1/2000',
      number: '56',
      quote:
        'طرق الطعن في الأحكام والقرارات المبينة في هذا القانون هي الاستئناف والنقض والتماس إعادة النظر. وتتبع - فيما لم يرد به حكم خاص في المواد الآتية - القواعد والإجراءات المنصوص عليها في قانون المرافعات المدنية والتجارية.',
      note: 'الميعاد نفسه من المادة 227 مرافعات: أربعون يوماً. ولا نص خاص بمدة الاستئناف في المواد 56–62 من القانون 1/2000.',
    },
    status: 'active',
    effectiveFrom: '2000-02-29',
    effectiveTo: null,
    unit: 'days',
    amount: 40,
    start: 'judgment',
    needs: [
      { field: 'judgmentDate', label: 'تاريخ صدور الحكم', why: 'بداية الحساب' },
      { field: 'attendedAllSessions', label: 'هل حضر المحكوم عليه أي جلسة أو قدّم مذكرة', why: 'الفاصل بين البدء من الصدور والبدء من الإعلان' },
    ],
    addDistance: true,
    holidayRule: 'article18',
  },
  {
    id: 'family_cassation',
    name: 'النقض في الأحوال الشخصية',
    branch: 'family',
    citation: {
      code: '1/2000',
      number: '62',
      quote:
        'للخصوم وللنيابة العامة الطعن بالنقض في الأحكام الصادرة من محاكم الاستئناف. كما يكون لهم الطعن بالنقض في القرارات الصادرة من هذه المحاكم في مواد الحجر والغيبة والمساعدة القضائية وعزل الوصي وسلب الولاية أو وقفها أو الحد منها أو ردها واستمرار الولاية أو الوصاية والحساب.',
      note: 'الميعاد من المادة 252 مرافعات: ستون يوماً.',
    },
    status: 'active',
    effectiveFrom: '2000-02-29',
    effectiveTo: null,
    unit: 'days',
    amount: 60,
    start: 'judgment',
    needs: [{ field: 'judgmentDate', label: 'تاريخ صدور الحكم', why: 'بداية الحساب' }],
    addDistance: true,
    holidayRule: 'article18',
  },
  {
    id: 'economic_court_appeal',
    name: 'استئناف أحكام الدوائر الاقتصادية',
    branch: 'parked',
    citation: {
      code: '120/2008',
      number: '—',
      quote: 'لم يُراجع نص المادة المنظِّمة لميعاد الطعن في قانون المحاكم الاقتصادية بعد.',
    },
    status: 'parked',
    statusReason: PARKED,
    effectiveFrom: '2008-06-01',
    effectiveTo: null,
    unit: 'days',
    amount: 40,
    start: 'judgment',
    needs: [{ field: 'judgmentDate', label: 'تاريخ صدور الحكم', why: 'بداية الحساب' }],
    holidayRule: 'article18',
  },
  {
    id: 'tax_appeal',
    name: 'الطعن في القرارات الضريبية',
    branch: 'parked',
    citation: {
      code: '—',
      number: '—',
      quote: 'لم يُراجع نص المادة المنظِّمة لميعاد الطعن في القرارات الضريبية أو قرارات لجان الطعن بعد.',
    },
    status: 'parked',
    statusReason: PARKED,
    effectiveFrom: '2005-01-01',
    effectiveTo: null,
    unit: 'days',
    amount: 30,
    start: 'service',
    needs: [{ field: 'serviceDate', label: 'تاريخ إعلان القرار', why: 'بداية الحساب' }],
    holidayRule: 'article18',
  },
];

export const DEADLINE_RULES_BY_ID: Record<string, DeadlineRule> = DEADLINE_RULES.reduce(
  (acc, rule) => ({ ...acc, [rule.id]: rule }),
  {} as Record<string, DeadlineRule>,
);

export const BRANCH_LABELS: Record<string, string> = {
  civil: 'مدني وتجاري',
  criminal: 'جنائي',
  administrative: 'إداري',
  arbitration: 'تحكيم',
  family: 'أحوال شخصية',
  parked: 'مؤجلة',
};
