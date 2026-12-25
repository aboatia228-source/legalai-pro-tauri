/** أنواع وحدة «طلباتي»: قالب طلب + حقوله + مسودة محفوظة. */

/** حقل واحد جوه قالب: مفتاح ثابت + اسم بيتعرض للمستخدم + قيمة. */
export interface RequestField {
  /** مفتاح فريد جوه القالب (f1, f2 … أو اسم الحقل في قوالب المكتب). */
  key: string;
  /** الاسم اللي بيتعرض في الفورم. */
  label: string;
  /** نص حوالين الفراغ بيساعد المستخدم يفهم المطلوب (من المصدر). */
  hint?: string;
  /** القيمة اللي كتبها المستخدم. */
  value?: string;
}

/** قالب طلب موحّد — سواء جه من مكتبة الصيغ أو من قوالب بشكل المكتب. */
export interface RequestTemplate {
  id: string;
  title: string;
  category: string;
  /** الترويسة اللي بتطبع فوق الورقة (اسم المكتب وسطر المحامي والعنوان). */
  header?: RequestHeader;
  /** سطر الطالب/المدعي (بيتحط قبل المخاطَب). */
  clientLine?: string;
  /** سطور المخاطَب (المعلن إليه / المحكمة / الجلسة). */
  addressee?: string[];
  /** موضوع الطلب. */
  subject?: string;
  /** متن الطلب بالحقول — إما {{اسم}} أو فراغات نقطية. */
  body: string;
  fields: RequestField[];
  /** من فين جه القالب: مكتبة الصيغ ولا قوالب المكتب. */
  origin: 'library' | 'office-style';
}

export interface RequestHeader {
  officeName?: string;
  capacity?: string;
  address?: string;
  phones?: string;
}

/** مسودة محفوظة: قالب + القيم اللي اتكتبت. */
export interface RequestDraft {
  id: string;
  templateId: string;
  title: string;
  category: string;
  values: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  status: 'draft' | 'final';
}
