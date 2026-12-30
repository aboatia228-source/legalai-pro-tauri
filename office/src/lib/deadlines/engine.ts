import {
  addDays,
  addMonths,
  addYears,
  distanceDays,
  firstWorkingDayAfterRecess,
  formatArabic,
  holidayDetailFor,
  holidayName,
  holidayTableStatusFor,
  isHolidayTableComplete,
  isInsideRecess,
  isWorkingDay,
  parseIso,
  recessWindowFor,
  toIso,
  weekdayArabic,
} from './calendar';
import type { DeadlineFacts, DeadlineOutcome, DeadlineRule, DeadlineStep } from './types';

const ROLE_LABELS: Record<string, string> = {
  party: 'خصم',
  public_prosecutor: 'نيابة عامة',
};

function amountFor(rule: DeadlineRule, facts: DeadlineFacts): number {
  if (typeof rule.amount === 'number') return rule.amount;
  return facts.role === 'public_prosecutor' ? rule.amount.public_prosecutor : rule.amount.party;
}

function startDateFor(rule: DeadlineRule, facts: DeadlineFacts): { date: Date; label: string } | null {
  switch (rule.start) {
    case 'judgment':
      return parseIso(facts.judgmentDate) ? { date: parseIso(facts.judgmentDate) as Date, label: 'تاريخ صدور الحكم' } : null;
    case 'service':
      return parseIso(facts.serviceDate) ? { date: parseIso(facts.serviceDate) as Date, label: 'تاريخ الإعلان' } : null;
    case 'notice':
      return parseIso(facts.noticeDate) ? { date: parseIso(facts.noticeDate) as Date, label: 'تاريخ نشر القرار أو الإعلان به' } : null;
    case 'award':
      return parseIso(facts.awardServiceDate)
        ? { date: parseIso(facts.awardServiceDate) as Date, label: 'تاريخ إعلان حكم التحكيم' }
        : null;
    case 'crime':
      return parseIso(facts.crimeDate) ? { date: parseIso(facts.crimeDate) as Date, label: 'تاريخ وقوع الجريمة' } : null;
    case 'reason':
      return parseIso(facts.reasonDate) ? { date: parseIso(facts.reasonDate) as Date, label: 'تاريخ ظهور سبب الالتماس' } : null;
    default:
      return null;
  }
}

/**
 * Computes one rule against the facts.
 *
 * The order matters: the rule version is checked first (a trigger date the engine has no law for
 * produces nothing), then whether the rule applies at all, then whether the starting fact exists.
 * A missing fact never falls back to another date.
 */
export function computeDeadline(rule: DeadlineRule, facts: DeadlineFacts, todayIsoDate?: string): DeadlineOutcome {
  const today = parseIso(todayIsoDate || toIso(new Date())) as Date;

  if (rule.status === 'needs-verification') {
    return { status: 'inactive', rule, reason: rule.statusReason || 'القاعدة موقوفة.' };
  }

  if (rule.status === 'parked') {
    return { status: 'parked', rule, reason: rule.statusReason || 'القاعدة مؤجلة.' };
  }

  const trigger = startDateFor(rule, facts);
  const triggerIso = trigger ? toIso(trigger.date) : null;

  if (triggerIso) {
    if (triggerIso < rule.effectiveFrom) {
      return {
        status: 'not-applicable',
        rule,
        reason: `الواقعة سابقة على سريان هذه النسخة من القانون (${rule.effectiveFrom}).`,
      };
    }
    if (rule.effectiveTo && triggerIso > rule.effectiveTo) {
      return {
        status: 'not-applicable',
        rule,
        reason: `النسخة السارية بعد ${rule.effectiveTo} من هذا القانون غير مدعومة في المحرك بعد، فلا يُحسب ميعاد عليها.`,
      };
    }
  }

  if (rule.appliesWhen) {
    const reason = rule.appliesWhen(facts);
    if (reason) return { status: 'not-applicable', rule, reason };
  }

  if (rule.id === 'criminal_appeal' && facts.judgmentKind === 'in_absentia') {
    return {
      status: 'inactive',
      rule,
      reason:
        'الحكم غيابي: بداية الميعاد هي انقضاء ميعاد المعارضة، وميعاد المعارضة نفسه (المادة 398) موقوف حتى مطابقة نصه. لا يُحسب تاريخ من قاعدة موقوفة.',
    };
  }

  const missing = rule.needs.filter((need) => {
    const value = facts[need.field];
    return value === null || value === undefined || value === '';
  });
  if (missing.length) {
    return { status: 'missing', rule, missing };
  }

  if (!trigger) {
    return { status: 'missing', rule, missing: rule.needs };
  }

  const steps: DeadlineStep[] = [];
  let caution = false;

  const excluded = rule.holidayRule !== 'none';
  steps.push({
    kind: 'start',
    text: `البداية: ${formatArabic(trigger.date)} (${weekdayArabic(trigger.date)}) — ${trigger.label}${
      excluded ? '، ويوم الواقعة لا يُحسب (م 15 مرافعات)' : ''
    }.`,
  });

  const amount = amountFor(rule, facts);
  const unitLabel = rule.unit === 'days' ? 'يومًا' : rule.unit === 'months' ? 'شهرًا' : 'سنوات';

  if (rule.start === 'judgment' && rule.needs.some((n) => n.field === 'attendedAllSessions') && facts.attendedAllSessions === false) {
    const service = parseIso(facts.serviceDate);
    if (!service) {
      return {
        status: 'missing',
        rule,
        missing: [
          {
            field: 'serviceDate',
            label: 'تاريخ إعلان الحكم',
            why: 'المحكوم عليه لم يحضر أي جلسة ولم يقدم مذكرة، فالميعاد يبدأ من الإعلان لا من الصدور (م 213)',
          },
        ],
      };
    }
    steps.push({
      kind: 'rule',
      text: `المحكوم عليه لم يحضر ولم يقدم مذكرة، فالميعاد يبدأ من الإعلان لا من الصدور (م 213): ${formatArabic(service)}.`,
    });
    const fromService = addDays(service, amount);
    return finish(rule, facts, today, fromService, steps, amount, unitLabel, caution, facts);
  }

  let raw = trigger.date;
  if (rule.unit === 'days') {
    raw = addDays(trigger.date, amount);
    steps.push({ kind: 'arithmetic', text: `الحساب: ${amount} ${unitLabel} من ${formatArabic(trigger.date)} تنتهي ${formatArabic(raw)}.` });
  } else if (rule.unit === 'months') {
    raw = addMonths(trigger.date, amount);
    steps.push({ kind: 'arithmetic', text: `الحساب: ${amount} ${unitLabel} بالتقويم الشمسي تنتهي ${formatArabic(raw)}.` });
  } else {
    raw = addYears(trigger.date, amount);
    steps.push({ kind: 'arithmetic', text: `الحساب: ${amount} ${unitLabel} بالتقويم الشمسي تنتهي ${formatArabic(raw)}.` });
  }

  if (rule.id === 'criminal_appeal' && facts.judgmentKind === 'after_objection') {
    steps.push({ kind: 'rule', text: 'الحكم صادر في المعارضة، والميعاد يبدأ من تاريخه (م 406).' });
  }

  if (rule.id === 'admin_annulment') {
    const grievance = parseIso(facts.grievanceDate);
    if (grievance) {
      const decision = addDays(grievance, 60);
      const claim = addDays(decision, 60);
      steps.push({
        kind: 'rule',
        text: `التظلم بتاريخ ${formatArabic(grievance)} قطع الميعاد، وعلى الجهة أن تبت في ستين يوماً (حتى ${formatArabic(decision)})، ثم ستون يوماً للطعن في الرفض.`,
      });
      raw = claim;
    }
  }

  return finish(rule, facts, today, raw, steps, amount, unitLabel, caution, facts);
}

function finish(
  rule: DeadlineRule,
  facts: DeadlineFacts,
  today: Date,
  raw: Date,
  steps: DeadlineStep[],
  amount: number,
  unitLabel: string,
  caution: boolean,
  allFacts: DeadlineFacts,
): DeadlineOutcome {
  let last = raw;

  if (rule.addDistance) {
    if (facts.domicileAbroad) {
      last = addDays(last, 60);
      steps.push({ kind: 'distance', text: 'موطن المحكوم عليه خارج مصر: يضاف ميعاد مسافة ستون يوماً (م 17 مرافعات).' });
    } else {
      const days = distanceDays(facts.distanceKm);
      if (days > 0) {
        last = addDays(last, days);
        steps.push({
          kind: 'distance',
          text: `ميعاد المسافة من موطن الخصم: ${facts.distanceKm} كم تضيف ${days} ${days === 1 ? 'يوم' : 'أيام'} (م 16 مرافعات).`,
        });
      } else {
        steps.push({ kind: 'warning', text: 'ميعاد المسافة غير محسوب: مسافة الانتقال غير مسجّلة. لم تُقدَّر.' });
      }
    }
  }

  // ── نقطة قانونية مفتوحة: هل العطلة القضائية بتمدّ الميعاد في المستعجل؟ ──
  //
  // قرار المكتب 30 ديسمبر 2026: «العطلة القضائية تطبَّق على كل عائلات القواعد،
  // المستعجل داخلهم».
  // المادة 87 من قانون السلطة القضائية 46/1972: الأمور المستعجلة بتُسمع أثناء
  // العطلة، فميعادها ما بيمتدش بسببها.
  // محمد لسه ما حسمش بعد ما عرضنا عليه المادة. التنفيذ الحالي على المادة (87):
  // المستعجل ما بيتزحلقش بالعطلة، وغير المستعجل بيتزحلق. السبب: ميعاد بدري
  // بيخلّي المحامي يقدّم بدري، وميعاد متأخر بيخلّيه يفوت — فبناخد الأقدم لحد
  // ما يتقال غير كده. لما يجاوب، التغيير سطر واحد: RECESS_MOVES_URGENT = true.
  const RECESS_MOVES_URGENT = false;
  const urgentFamily = facts.urgency === 'urgent' || rule.id === 'appeal_urgent';
  const recessApplies = RECESS_MOVES_URGENT || !urgentFamily;

  if (recessApplies && isInsideRecess(last)) {
    const window = recessWindowFor(last);
    const afterRecess = firstWorkingDayAfterRecess(last);
    if (window && afterRecess) {
      steps.push({
        kind: 'holiday',
        text: `آخر يوم ${formatArabic(last)} واقع داخل العطلة القضائية (${formatArabic(parseIso(window.from) as Date)} إلى ${formatArabic(
          parseIso(window.to) as Date
        )})، فيمتد إلى أول يوم عمل بعدها.`,
      });
      last = afterRecess;
      while (!isWorkingDay(last)) {
        last = addDays(last, 1);
      }
    }
  }

  if (rule.holidayRule !== 'none') {
    let moved = false;
    while (!isWorkingDay(last)) {
      const holiday = holidayName(last);
      steps.push({
        kind: 'holiday',
        text: `${formatArabic(last)} ${holiday ? `— ${holiday}` : '— نهاية أسبوع'}، فيمتد الميعاد إلى أول يوم عمل بعده.`,
      });
      // العطلة اللي الدولة نقلتها: بنقول اليوم اللي أخدته والتاريخ الاسمي مع بعض،
      // عشان ما يبقاش في تاريخ في دماغ المحامي وتاريخ تاني في الحساب.
      const movedHoliday = holidayDetailFor(last);
      if (movedHoliday?.movedNote) {
        steps.push({ kind: 'holiday', text: movedHoliday.movedNote });
      }
      last = addDays(last, 1);
      moved = true;
    }
    if (moved) {
      steps.push({
        kind: 'rule',
        text: rule.holidayRule === 'article18' ? 'الامتداد بالمادة 18 مرافعات.' : 'الامتداد عن العطلة جارٍ العمل به في الجنائي.',
      });
    }
    if (!isHolidayTableComplete(last)) {
      caution = true;
      const status = holidayTableStatusFor(last);
      const year = last.getUTCFullYear();
      steps.push({
        kind: 'warning',
        text: status
          ? `جدول العطلات لسنة ${year}: محمّل، ${status.approved ? 'ومعتمد من المكتب' : 'وغير معتمد بعد'} — الأعياد المتحركة فيه لسه محتاجة اعتمادك.`
          : `جدول العطلات لسنة ${year} غير محمّل أصلًا، فراجع اليوم يدويًا.`,
      });
    }
  }

  const daysRemaining = Math.round((last.getTime() - today.getTime()) / 86400000);
  steps.push({
    kind: 'arithmetic',
    text: `آخر يوم: ${formatArabic(last)} (${weekdayArabic(last)}) — ${
      daysRemaining >= 0 ? `المتبقي ${daysRemaining} يومًا` : `فات منذ ${Math.abs(daysRemaining)} يومًا`
    }.`,
  });

  if (rule.interruption) {
    steps.push({ kind: 'warning', text: rule.interruption });
  }
  if (typeof rule.amount !== 'number') {
    steps.push({ kind: 'rule', text: `المدة حسب صفة الطاعن (${ROLE_LABELS[allFacts.role || 'party']}): ${amount} ${unitLabel}.` });
  }

  // حالة سنة التقويم اللي الحساب اعتمد عليها: سنة رسمية، تقديرات صحفية، أو
  // تقويم رسمي لسه ما صدرش. المحرك بيقول أنهي واحدة استخدمها، مش بيسيبها
  // للشاشة تخمّن.
  const yearStatus = holidayTableStatusFor(last);
  if (yearStatus && yearStatus.state && yearStatus.state !== 'official') {
    caution = true;
    steps.push({
      kind: 'warning',
      text:
        yearStatus.state === 'absent'
          ? `سنة ${yearStatus.year}: التقويم الرسمي ما صدرش لسه، فأي عيد هجري فيها تقدير صحفي غير رسمي — راجع التاريخ قبل الاعتماد.`
          : `سنة ${yearStatus.year}: الأعياد الهجرية فيها تقديرات صحفية غير رسمية لحد ما يتنشر الإعلان الرسمي.`,
    });
  }

  return { status: 'computed', rule, lastDay: toIso(last), daysRemaining, steps, caution };
}

export function computeForBranch(rules: DeadlineRule[], facts: DeadlineFacts, todayIsoDate?: string): DeadlineOutcome[] {
  return rules.map((rule) => computeDeadline(rule, facts, todayIsoDate));
}
