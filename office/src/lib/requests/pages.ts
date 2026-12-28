/** قوالب متعددة الصفحات (OFF-023 وأمثاله).
 *
 * نموذج وزارة العدل «تسوية منازعات أسرية (نموذج 1)» مش متن واحد: 3 صفحات
 * بتقسيم ثابت (الطلب + بيانات موظف المكتب / جدول أطراف النزاع / مرفق 2).
 * الشاشة والطباعة الاتنين بيقروا نفس الهيكل ده، فالورقة اللي على الشاشة هي
 * اللي بتطلع من الطباعة.
 */

export interface PageTextBlock {
  kind: 'text';
  /** نص فيه {{اسم الحقل}} — بيتحوّل لقيمة الحقل أو نقاط لو فاضي. */
  text: string;
  /** عنوان قسم (bold + خط فاصل). */
  heading?: boolean;
}

export interface PageTableRow {
  label: string;
  /** مفاتيح الحقول في الأعمدة (الطرف الأول / الثاني). */
  cells: [string, string];
}

export interface PageTableBlock {
  kind: 'table';
  head: [string, string, string];
  rows: PageTableRow[];
}

export interface PageListBlock {
  kind: 'list';
  /** صفوف «البيان: {{الحقل}}». */
  rows: { label: string; field: string }[];
}

export type PageBlock = PageTextBlock | PageTableBlock | PageListBlock;

export interface RequestPage {
  title?: string;
  blocks: PageBlock[];
}

const OFF_023_PAGES: RequestPage[] = [
  {
    blocks: [
      { kind: 'text', text: 'السيد / رئيس مكتب تسوية المنازعات الأسرية — مكتب {{مكتب التسوية}} لتسوية المنازعات الأسرية' },
      { kind: 'text', text: 'تحية طيبة وبعد ،،،' },
      {
        kind: 'text',
        text: 'أرجو اتخاذ ما يلزم لتسوية المنازعة الأسرية مع السيد {{اسم الطرف الثاني}} مع الإحاطة بأن جميع البيانات الخاصة بالطرفين وبالنزاع مبينة بالنموذجين المرفقين بهذا الطلب .',
      },
      { kind: 'text', text: 'وتفضلوا بقبول الاحترام ،،،' },
      { kind: 'text', text: 'مقدم الطلب — الاسم: {{اسم مقدم الطلب}} — التوقيع: ....................' },
      {
        kind: 'text',
        text: 'بيانات يحررها موظف المكتب المختص: قدم الطلب يوم {{تاريخ تقديم الطلب}} — وقيد برقم {{رقم القيد}} — اسم وتوقيع الموظف: ....................',
      },
    ],
  },
  {
    title: 'بيانات أطراف النزاع',
    blocks: [
      {
        kind: 'table',
        head: ['البيان', 'الطرف الأول', 'الطرف الثاني'],
        rows: [
          { label: 'الاسم كاملًا', cells: ['اسم الطرف الأول', 'اسم الطرف الثاني'] },
          { label: 'تاريخ الميلاد', cells: ['تاريخ ميلاد الطرف الأول', 'تاريخ ميلاد الطرف الثاني'] },
          { label: 'الوظيفة', cells: ['وظيفة الطرف الأول', 'وظيفة الطرف الثاني'] },
          { label: 'المؤهل الدراسي', cells: ['مؤهل الطرف الأول', 'مؤهل الطرف الثاني'] },
          { label: 'العنوان', cells: ['عنوان الطرف الأول', 'عنوان الطرف الثاني'] },
          { label: 'الحالة الاجتماعية', cells: ['حالة الطرف الأول الاجتماعية', 'حالة الطرف الثاني الاجتماعية'] },
          { label: 'تاريخ الزواج أو الطلاق', cells: ['تاريخ الزواج أو الطلاق للطرف الأول', 'تاريخ الزواج أو الطلاق للطرف الثاني'] },
          { label: 'عدد الأولاد من الزواج الحالي', cells: ['عدد أولاد الطرف الأول من الزواج الحالي', 'عدد أولاد الطرف الثاني من الزواج الحالي'] },
          { label: 'عدد مرات الزواج السابق', cells: ['عدد مرات الزواج السابق للطرف الأول', 'عدد مرات الزواج السابق للطرف الثاني'] },
          { label: 'عدد مرات الطلاق', cells: ['عدد مرات الطلاق للطرف الأول', 'عدد مرات الطلاق للطرف الثاني'] },
          { label: 'عدد الأولاد من الزواج السابق', cells: ['عدد أولاد الطرف الأول من الزواج السابق', 'عدد أولاد الطرف الثاني من الزواج السابق'] },
          { label: 'وسائل الاتصال', cells: ['وسائل اتصال الطرف الأول', 'وسائل اتصال الطرف الثاني'] },
        ],
      },
    ],
  },
  {
    title: 'مرفق (2) نموذج (1) — استمارة بيانات منازعة أسرية',
    blocks: [
      {
        kind: 'list',
        rows: [
          { label: 'نوع النزاع', field: 'نوع النزاع' },
          { label: 'أسباب النزاع', field: 'أسباب النزاع' },
          { label: 'الغرض من تقديم طلب التسوية', field: 'الغرض من تقديم طلب التسوية' },
          { label: 'مقترحات مقدم الطلب في خصوص التسوية', field: 'مقترحات مقدم الطلب في خصوص التسوية' },
          { label: 'ما يركن إليه مقدم الطلب في الإثبات', field: 'ما يركن إليه مقدم الطلب في الإثبات' },
          { label: 'بيانات المستندات المرفقة بالطلب', field: 'بيانات المستندات المرفقة بالطلب' },
        ],
      },
      { kind: 'text', text: 'اسم مقدم الطلب: {{اسم مقدم الطلب}} — التوقيع: ....................' },
    ],
  },
];

/** صفحات القالب لو كان متعدد الصفحات، وإلا null (يمشي على المتن العادي). */
export function pagesFor(templateId: string): RequestPage[] | null {
  const id = templateId.replace(/^office-style:/, '');
  if (id === 'OFF-023') return OFF_023_PAGES;
  return null;
}

/** كل مفاتيح الحقول اللي الصفحات بتحتاجها — عشان البانل يعرضها. */
export function pageFieldKeys(pages: RequestPage[]): string[] {
  const keys: string[] = [];
  const push = (value: string) => {
    for (const match of value.matchAll(/\{\{([^}]+)\}\}/g)) {
      const key = (match[1] ?? '').trim();
      if (key && !keys.includes(key)) keys.push(key);
    }
  };
  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind === 'text') push(block.text);
      else if (block.kind === 'table') block.rows.forEach((row) => row.cells.forEach(push));
      else block.rows.forEach((row) => push(`{{${row.field}}}`));
    }
  }
  return keys;
}

/** تعبئة {{حقل}} بقيمته، أو بنقاط لو لسه فاضي. */
export function fillPageText(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{([^}]+)\}\}/g, (_whole, raw: string) => {
    const key = String(raw).trim();
    const value = (values[key] ?? '').trim();
    return value || '................';
  });
}
