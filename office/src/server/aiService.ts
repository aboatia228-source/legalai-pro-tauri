/**
 * خدمة الذكاء الوحيدة في البرنامج: OpenAI (شكل الطلب متوافق مع OpenAI، فأي
 * مزوّد تاني يتوجّه بنفس الكود من غير تغيير).
 *
 * قرار 29 ديسمبر 2026: مفيش موديل محلي خالص — لا تحميل، لا محرك، لا حارس
 * ذاكرة. الذكاء كله أونلاين بمفتاح المستخدم نفسه. لما مفيش اتصال أو مفتاح،
 * التوليد بيرمي خطأ عربي واضح (`code` + `message`) وكل شاشة بتعرض السبب؛
 * مفيش رجوع لأي حاجة محلية.
 */
import {
  CHAT_TIMEOUT_MS,
  DRAFT_TIMEOUT_MS,
  generateWithProvider,
  type ProviderRuntime,
} from './aiProvider';

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiGenerateRequest {
  system?: string;
  prompt?: string;
  messages?: AiMessage[];
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

export interface AiGenerateResult {
  text: string;
  model: string;
  provider: 'openai';
}

/** آخر توليد: نجح ولا لأ، والموديل، وسبب الفشل — الشاشة بتعرضه. */
export interface LastAiAnswer {
  ok: boolean;
  model: string;
  at: string;
  code: string;
  message: string;
}

let lastAnswer: LastAiAnswer | null = null;

export function lastAiAnswer(): LastAiAnswer | null {
  return lastAnswer;
}

function recordAnswer(ok: boolean, model: string, code = '', message = ''): void {
  lastAnswer = {
    ok,
    model: String(model || ''),
    at: new Date().toISOString(),
    code: String(code || ''),
    message: String(message || '').slice(0, 300),
  };
}

export function buildMessages(request: AiGenerateRequest): AiMessage[] {
  const messages: AiMessage[] = [];
  if (request.system) messages.push({ role: 'system', content: request.system });
  if (Array.isArray(request.messages) && request.messages.length > 0) {
    request.messages.forEach((message) => {
      if (!message || !message.content) return;
      const role: AiMessage['role'] =
        message.role === 'assistant' ? 'assistant' : message.role === 'system' ? 'system' : 'user';
      messages.push({ role, content: String(message.content) });
    });
  }
  if (request.prompt && request.prompt.trim()) {
    messages.push({ role: 'user', content: request.prompt });
  }
  return messages;
}

/**
 * موديلات التفكير بتكتب تفكيرها بين وسوم `<think`، والتفكير ده مش جزء من
 * العريضة. بنشيل الوسوم وكل اللي جوّاها، ولو الوسم مفتوح وما اتقفلش بنرمي
 * اللي بعده.
 */
export function stripReasoning(text: string | null | undefined): string {
  let out = String(text || '');
  if (!out) return '';
  out = out.replace(new RegExp('<' + 'think' + '[^>]*>[\\s\\S]*?<' + '/think' + '>', 'gi'), ' ');
  const openAt = out.search(new RegExp('<' + 'think' + '[^>]*>', 'i'));
  if (openAt !== -1) out = out.slice(0, openAt);
  out = out.replace(new RegExp('</?' + 'think' + '[^>]*>', 'gi'), ' ');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * نقطة التوليد الواحدة للتطبيق كله.
 * `kind: 'draft'` للصياغة الكاملة (مهلة 180 ثانية)، و`'chat'` للردود القصيرة
 * (60 ثانية). أي فشل بيطلع كخطأ فيه كود ورسالة عربية من aiProvider.
 */
export async function generateText(
  request: AiGenerateRequest,
  provider: ProviderRuntime,
  options: { kind?: 'draft' | 'chat'; maxTokens?: number } = {}
): Promise<AiGenerateResult> {
  const messages = buildMessages(request);
  if (messages.length === 0) throw new Error('لا يوجد نص لإرساله إلى النموذج.');
  const kind = options.kind === 'draft' ? 'draft' : 'chat';
  const model = request.model && request.model.trim() ? request.model.trim() : provider.model;

  try {
    const result = await generateWithProvider({
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      model,
      messages,
      temperature: request.temperature,
      maxTokens: options.maxTokens ?? request.maxTokens,
      timeoutMs: kind === 'draft' ? DRAFT_TIMEOUT_MS : CHAT_TIMEOUT_MS,
    });
    const text = stripReasoning(result.text);
    if (!text) {
      const err: any = new Error('رد OpenAI كان كله تفكير من غير نص. جرّب تاني أو غيّر الموديل.');
      err.code = 'AI_EMPTY_ANSWER';
      err.status = 502;
      throw err;
    }
    recordAnswer(true, result.model);
    return { text, model: result.model, provider: 'openai' };
  } catch (err: any) {
    recordAnswer(false, model, String(err?.code || 'AI_PROVIDER_ERROR'), String(err?.message || err));
    throw err;
  }
}
