/**
 * تحويل القيم لنص للعرض: كل سلوك باسمه، وكل اسم في مكان واحد.
 *
 * asText: نص بس. أي شكل تاني (كائن، رقم، null) بيرجع فاضي. ده اللي بيمنع
 * إن كائن يترسم في الحالة كنص وReact يشيل الشاشة كلها.
 * asString: نفس الحاجة للنصوص، لكن الأرقام والمنطقي بيتحوّلوا لنص — لردود JSON.
 */
export const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

export const asString = (value: unknown): string =>
  typeof value === 'string' ? value : value == null ? '' : String(value);
