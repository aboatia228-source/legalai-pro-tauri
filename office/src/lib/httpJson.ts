/**
 * POST JSON واحد للاتنين: الواجهة (fetch) وخادم المكتب (http/https).
 * الدالة هنا بتملك التغليف والهيدرز؛ الإرسال نفسه بيتوصّل من برّه لأن
 * الواجهة بتستخدم fetch وخادم المكتب بيستخدم node:http.
 */
export interface HttpReply {
  status: number;
  body: string;
}

export type HttpSend = (
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number
) => Promise<HttpReply>;

/** إرسال من الواجهة (وأي مكان فيه fetch). */
export const sendJsonOverFetch: HttpSend = async (url, body, headers) => {
  const response = await fetch(url, { method: 'POST', headers, body });
  return { status: response.status, body: await response.text().catch(() => '') };
};

export function postJson(
  send: HttpSend,
  url: string,
  payload: unknown,
  timeoutMs = 0
): Promise<HttpReply> {
  const body = JSON.stringify(payload);
  return send(url, body, { 'Content-Type': 'application/json' }, timeoutMs);
}
