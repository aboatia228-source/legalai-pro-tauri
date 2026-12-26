/**
 * فتح رابط خارجي في متصفح النظام.
 *
 * قرار المستخدم (26 ديسمبر 2026): مفيش متصفح جوه التطبيق خالص. كل لينك خارجي
 * (موقع حكومي، مصدر مادة، رابط في ملاحظة) بيتفتح برّه البرنامج:
 * - على التليفون: Capacitor Browser (متصفح النظام).
 * - على الكمبيوتر: أمر `open_external` في غلاف Tauri.
 *
 * مفيش فتح نافذة جديدة من الواجهة عن قصد: غلاف Tauri بيسمح للنافذة الجديدة، فالرابط
 * كان بيتفتح في webview تاني جوّه التطبيق — يعني متصفح داخلي بالاسم التاني.
 */
export function openExternalUrl(url: string): boolean {
  if (!url) return false;
  const w = window as any;
  const capacitor = w.Capacitor;
  const browser = capacitor?.Plugins?.Browser;
  if (capacitor?.isNativePlatform?.() && browser?.open) {
    void browser.open({ url });
    return true;
  }
  if (w.hostApi?.openExternal) {
    void w.hostApi.openExternal(url);
    return true;
  }
  return false;
}
