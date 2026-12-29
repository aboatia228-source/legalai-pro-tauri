/**
 * صندوق الاعتماد: عدّاد البنود المستنية، من المكتب نفسه.
 *
 * الشريط العلوي بيسأل المكتب «كام بند مستني اعتماد؟» وبياخد الرقم من رد
 * المكتب — مش من عدّاد محلي على الجهاز. الرقم لازم يبقى واحد على المكتب وعلى
 * تليفون المدير العام، ولو كل جهاز عدّ بنفسه كانوا هيعرضوا أرقام مختلفة.
 *
 * نفس هوية الجهاز اللي كل نداءات المزامنة بتحملها (معرّف + توكن + قناة):
 * من غيرها المكتب مش عارف مين بيسأل، ويرد 403 — وده اللي كان بيخلّي شاشة
 * القائمة على التليفون تقول «المكتب رد 403» وهي متفتوحة للمدير العام.
 */
import { deviceChannelHeaders, hubHeaders, readHubIdentity } from '../auth/hubClient';
import { fetchWithDeadline } from './hubEndpoint';

/** بيتنادى لما القرار يتغيّر (اعتماد/رفض) عشان العدّاد يتحدّث فورًا مش بعد دورة. */
export const APPROVALS_CHANGED_EVENT = 'legalai-approvals-changed';

export function notifyApprovalsChanged(): void {
  try {
    window.dispatchEvent(new Event(APPROVALS_CHANGED_EVENT));
  } catch {
    /* بيئة من غير window: مفيش حد سامع */
  }
}

/**
 * عدد البنود المفتوحة. `null` معناه «مش عارفين» (المكتب مش واصل، أو الجهاز
 * مش مربوط): النقطة بتختفي بدل ما تعرض رقم مخترع.
 */
export async function fetchApprovalCount(timeoutMs = 6000): Promise<number | null> {
  try {
    const res = await fetchWithDeadline(
      '/api/sync/reviews/count',
      {
        headers: {
          'Cache-Control': 'no-store',
          ...hubHeaders(readHubIdentity()),
          ...deviceChannelHeaders(),
        },
      },
      timeoutMs
    );
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const count = Number(body?.count);
    return Number.isFinite(count) && count >= 0 ? count : null;
  } catch {
    return null;
  }
}
