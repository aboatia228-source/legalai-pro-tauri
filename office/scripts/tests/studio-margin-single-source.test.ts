/**
 * الهامش مصدر واحد: اللي المستخدم بيكتبه (في شاشة الإعداد أو جوه الصفحة في
 * وضع التحرير الحر) هو اللي بيطلع في الطباعة وملف Word وملف .docx والنص
 * المنسوخ — مش الهامش القديم اللي المحرك ولّده. وكان قبل كده العيب ده بالظبط:
 * التعديل بيظهر على الشاشة بس، والورقة المطبوعة بتنزل بالهامش الأصلي.
 */
import {
  buildCourtDocumentPlainText,
  generateStructuredCourtDocument,
  renderEgyptianCourtDocumentHtml,
} from '../../src/lib/lawsuitDraftEngine';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (ok) console.log(`PASS  ${label}${detail ? ' — ' + detail : ''}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label} — ${detail}`);
  }
};

const doc = generateStructuredCourtDocument({
  category: 'notices',
  lawsuitType: 'إعادة إعلان بصحيفة الدعوى',
  marginTitle: 'إعادة إعلان بصحيفة الدعوى',
  plaintiff: 'محمد عطية',
  plaintiffRole: 'الطالب',
  defendant: 'علاء محمود',
  defendantAddress: 'شارع الجمهورية',
  facts: 'واقعة تجريبية للاختبار.',
  customRequests: 'إلزام المدعى عليه بالتسليم.',
  lawyerName: 'المحامي محمد عطية',
});

const EDITED = ['إعلان', 'بصحيفة الدعوى', '', 'وتحت مسؤوليته', 'وكيل الطالب', '', 'المحامي محمد عطية'];

const printHtml = renderEgyptianCourtDocumentHtml(doc, { forWord: false, marginLines: EDITED });
const wordHtml = renderEgyptianCourtDocumentHtml(doc, { forWord: true, marginLines: EDITED });
const plain = buildCourtDocumentPlainText(doc, { marginLines: EDITED });
const hiddenHtml = renderEgyptianCourtDocumentHtml(doc, { forWord: false, marginLines: EDITED, hideMarginBox: true });
const defaultHtml = renderEgyptianCourtDocumentHtml(doc, { forWord: false });

check('١ الطباعة فيها نص الهامش المعدّل', printHtml.includes('وتحت مسؤوليته') && printHtml.includes('وكيل الطالب'));
check('٢ ملف Word (.doc) فيه نص الهامش المعدّل', wordHtml.includes('وتحت مسؤوليته') && wordHtml.includes('وكيل الطالب'));
check('٣ النص المنسوخ فيه نص الهامش المعدّل', plain.includes('وتحت مسؤوليته') && plain.includes('المحامي محمد عطية'));
const blockCount = (html: string) => (html.match(/<div class="margin-block">/g) || []).length;
check('٤ الهامش المعدّل مش بيخلط مع الافتراضي (٣ بلوكات بس)', blockCount(printHtml) === 3, `blocks=${blockCount(printHtml)}`);
check(
  '٥ إخفاء الهامش بيشيل الصندوق من الطباعة',
  !hiddenHtml.includes('<div class="sheet-margin">') && hiddenHtml.includes('class="sheet-main"')
);
check('٦ من غير تعديل: الهامش الافتراضي زي ما هو (٤ بلوكات)', blockCount(defaultHtml) === 4, `blocks=${blockCount(defaultHtml)}`);

console.log(failures === 0 ? 'MARGIN_SINGLE_SOURCE_OK' : `MARGIN_SINGLE_SOURCE_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
