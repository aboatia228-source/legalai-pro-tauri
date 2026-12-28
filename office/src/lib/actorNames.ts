/**
 * أسماء أصحاب التعديلات.
 *
 * سجل التعديلات كان بيطبع معرّف الجهاز (office_main / office_v2) مكان اسم
 * المستخدم. الأسماء موجودة في سجل المستخدمين على المكتب، فالواجهة بتحلّ
 * المعرّف لاسم وقت العرض — كده السجلات القديمة اللي اتكتبت بالمعرّف تتحل هي
 * كمان، ومفيش حاجة لازم تتكتب من جديد.
 */
export interface ActorRow {
  uid: string;
  name: string;
  deviceIds: string[];
}

let directory: ActorRow[] = [];
let loading: Promise<void> | null = null;

export function registerActorDirectory(rows: ActorRow[] | null | undefined) {
  directory = Array.isArray(rows) ? rows.filter((row) => row && row.uid) : [];
}

/** تحميل الأسماء مرة واحدة وبتخزين مؤقت؛ الفشل بيسيب المعرّف زي ما هو. */
export function loadActorDirectory(base?: string): Promise<void> {
  if (directory.length > 0) return Promise.resolve();
  if (loading) return loading;
  const root = String(base || '').replace(/\/+$/, '');
  loading = fetch(`${root}/api/actor-names`, { headers: { Accept: 'application/json' }, cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => {
      if (body?.success && Array.isArray(body.actors)) registerActorDirectory(body.actors);
    })
    .catch(() => { /* الشاشة بتعرض المعرّف */ })
    .finally(() => { loading = null; });
  return loading;
}

/** الاسم الحقيقي لمعرّف مستخدم أو جهاز، ولو مش معروف بيرجع المعرّف نفسه. */
export function actorLabel(uid?: string | null, deviceId?: string | null): string {
  const id = String(uid || '').trim();
  const device = String(deviceId || '').trim();
  if (id) {
    const byUid = directory.find((row) => row.uid === id);
    if (byUid) return byUid.name;
  }
  if (device) {
    const byDevice = directory.find((row) => row.deviceIds.includes(device));
    if (byDevice) return byDevice.name;
  }
  if (id) {
    const byDevice = directory.find((row) => row.deviceIds.includes(id));
    if (byDevice) return byDevice.name;
  }
  return id || device || 'غير معروف';
}
