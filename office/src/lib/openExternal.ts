/**
 * فتح رابط خارجي في متصفح النظام.
 *
 * قرار المستخدم (26 ديسمبر 2026): مفيش متصفح جوه التطبيق خالص. كل لينك خارجي
 * (موقع حكومي، مصدر مادة، رابط في ملاحظة) بيتفتح برّه البرنامج:
 * - على التليفون: البلجن الأصلي GovBrowser (متسجّل في MainActivity) بيبعت
 *   Intent على متصفح الجهاز.
 * - على الكمبيوتر: أمر `open_external` في غلاف Tauri.
 *
 * ليه GovBrowser ومش @capacitor/browser: الحزمة دي مش متثبتة أصلًا، والقراءة
 * منها كانت بترجع undefined فالدالة ترجّع false — وده اللي طلّع رسالة «مفيش
 * متصفح متاح» على كل موقع. الكاباسيتور بيحقن كل بلجن أصلي في `Capacitor.Plugins`
 * باسمه (JSExport.getPluginJS)، فمفيش داعي لحزمة جديدة ولا لفتح نافذة من الواجهة.
 *
 * مفيش فتح نافذة جديدة من الواجهة عن قصد: غلاف Tauri بيسمح للنافذة الجديدة، فالرابط
 * كان بيتفتح في webview تاني جوّه التطبيق — يعني متصفح داخلي بالاسم التاني.
 *
 * بترجّع true لو النداء راح للمتصفح، وfalse لو مفيش متصفح على الجهاز — عشان
 * الشاشة تقول «مفيش متصفح متاح» بدل ما تفشل بصمت.
 */
export async function openExternalUrl(url: string): Promise<boolean> {
  if (!url) return false;
  const w = window as any;
  const capacitor = w.Capacitor;
  const govBrowser = capacitor?.Plugins?.GovBrowser;
  if (capacitor?.isNativePlatform?.() && typeof govBrowser?.openExternal === 'function') {
    try {
      await govBrowser.openExternal({ url });
      return true;
    } catch {
      return false;
    }
  }
  if (w.hostApi?.openExternal) {
    try {
      const res = await w.hostApi.openExternal(url);
      return res?.success !== false;
    } catch {
      return false;
    }
  }
  return false;
}
