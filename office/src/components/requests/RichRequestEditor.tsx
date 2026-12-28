/** غلاف رفيع حوالين المحرر المشترك (components/document/DocumentEditor).
 *  الأسماء القديمة باقية هنا عشان شاشة الطلبات تقرا منها من غير تغيير،
 *  والمكوّن نفسه واحد في كل التطبيق.
 */

export {
  useDocumentEditor as useRequestEditor,
  DocumentToolbar as RequestToolbar,
  DocumentSurface as RequestEditorSurface,
} from '../document/DocumentEditor';
