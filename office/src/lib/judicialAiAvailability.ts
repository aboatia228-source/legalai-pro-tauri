/**
 * الذكاء القضائي: نسخة الكمبيوتر بس (الوثيقة الهندسية، بند ٦).
 *
 * مش موجود على نسخة الهاتف ولا على أي جهاز مربوط: لا قسم، ولا استوديو صياغة،
 * ولا تحليل قضايا، ولا مواعيد وسبوابق، ولا تحميل نماذج ولا خدمات نماذج محليًا.
 * الموسوعة تفضل قسم مستقل على كل النسخ.
 *
 * مصدر واحد للسؤال ده — كل اللي بيعرض الذكاء القضائي بيسأل هنا.
 */
import { isNativeShell, isOfficeHostEdition } from './hubEndpoint';

export function isJudicialAiAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  // جهاز الهاتف أو واجهة التليفون: مفيش ذكاء قضائي خالص.
  if (isNativeShell()) return false;
  // المكتب هو اللي بيشغّل النماذج والخدمات.
  return isOfficeHostEdition();
}
