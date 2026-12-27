'use strict';

const form = document.getElementById('setup');
const status = document.getElementById('status');
const submit = form.querySelector('button[type=submit]');
const announce = text => { status.textContent = text; status.hidden = false; };
const reasons = {
  OFFICE_NAME_REQUIRED: 'اكتب اسم المكتب عشان تكمّل الإعداد.',
  LAWYER_NAME_REQUIRED: 'اكتب اسم الأستاذ المحامي عشان تكمّل الإعداد.',
  FOREIGN_STORE: 'فيه ملفات مكتب على الجهاز من غير إعداد للتنصيب ده. البرنامج ما فتحهاش وما غيّرش فيها، عشان ما يفتحش مكتب مش بتاعه.',
  NO_FREE_PORT: 'مفيش منفذ فاضي على الجهاز. اقفل أي نسخة تانية من البرنامج وجرّب تاني.',
  SETUP_ALREADY_DONE: 'المكتب ده متسجّل بالفعل على الجهاز. اقفل البرنامج وافتحه تاني.',
  port: 'المنفذ اللي المكتب محتاجه مشغول ببرنامج تاني على الجهاز. اقفل أي نسخة تانية من البرنامج وجرّب تاني.',
  hub: 'خدمة المكتب ما قامتش على الجهاز، فالمكتب ما اتفتحش. اقفل البرنامج وافتحه تاني، ولو الرسالة رجعت ابعت تقرير المشكلة من البرنامج.',
  store: 'مخزن المكتب ما جهزش للفتح، فالمكتب ما اتفتحش. اتأكد إن مجلد بيانات المكتب مش مقفول ولا عليه صلاحيات ناقصة وجرّب تاني.',
};

// كود الفشل ممكن يوصل نص عادي، أو "CODE"، أو "CODE: تفاصيل". بنجرّب الشكل
// الكامل وأول جزء قبل النقطتين وآخر جزء بعده — بدل ما نقطع نص فيه نقطتين
// فنضيّع الكود ونطلع الرسالة العامة اللي مش بتقول السبب.
const reasonFor = raw => {
  const text = String(raw || '').trim();
  if (!text) return '';
  const candidates = [text, (text.split(':')[0] || '').trim(), text.replace(/^.*:\s*/, '').trim()];
  for (const candidate of candidates) {
    if (candidate && reasons[candidate]) return reasons[candidate];
  }
  return '';
};

document.getElementById('cancel').addEventListener('click', () => {
  form.reset();
  announce('إعداد المكتب ما اكتملش. مفيش مكتب اتفتح. تقدر تبدأ الإعداد من جديد.');
  document.getElementById('office-name').focus();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, String(v).trim()]));
  if (!fields.officeName) {
    announce('اكتب اسم المكتب عشان تكمّل الإعداد.');
    document.getElementById('office-name').focus();
    return;
  }
  if (!fields.lawyerName) {
    announce('اكتب اسم الأستاذ المحامي عشان تكمّل الإعداد.');
    document.getElementById('lawyer-name').focus();
    return;
  }
  const api = window.__TAURI_INTERNALS__;
  if (!api?.invoke) {
    announce('ده عرض لشاشة الإعداد. لسه ما اتفتحش أي مكتب.');
    return;
  }
  submit.disabled = true;
  try {
    await api.invoke('finish_distribution_setup', { fields });
  } catch (error) {
    const raw = String((error && (error.code || error.message || error)) || '');
    announce(reasonFor(raw) || 'الإعداد ما اتحفظش، والمكتب ما اتفتحش. جرّب تاني.');
  } finally { submit.disabled = false; }
});
