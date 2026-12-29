/**
 * عدّاد قائمة الاعتماد للشريط العلوي.
 *
 * الرقم بيجي من المكتب (`/api/sync/reviews/count`)، مش من عدّاد محلي: نفس
 * الرقم على تليفون المدير العام وعلى جهاز المكتب، وبيختفي لما مفيش بنود.
 * الشاشة اللي مش من حقها القائمة ما بتسألش خالص (الصلاحية المقفولة = مفيش زر
 * ومفيش طلب).
 */
import React from 'react';
import { APPROVALS_CHANGED_EVENT, fetchApprovalCount } from '../lib/approvalInbox';
import { canAccessModule, type RoleProfile } from '../auth/roles';

/** كل 30 ثانية سؤال صغير: تعديل جهاز بيوصل المكتب في أي لحظة. */
const POLL_MS = 30_000;

export function useApprovalInboxCount(profile: RoleProfile | null | undefined): number {
  const enabled = canAccessModule(profile, 'approvals');
  const [count, setCount] = React.useState(0);

  const refresh = React.useCallback(() => {
    if (!enabled) {
      setCount(0);
      return;
    }
    void fetchApprovalCount().then((value) => setCount(value && value > 0 ? value : 0));
  }, [enabled]);

  React.useEffect(() => {
    if (!enabled) {
      setCount(0);
      return;
    }
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    // قرار اتسجل في الشاشة، أو المستخدم رجع للتطبيق: نحدّث فورًا مش بعد الدورة.
    const onChanged = () => refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener(APPROVALS_CHANGED_EVENT, onChanged);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(APPROVALS_CHANGED_EVENT, onChanged);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, refresh]);

  return count;
}
