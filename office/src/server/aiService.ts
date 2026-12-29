/**
 * The single AI service for the whole app.
 *
 * Everything that needs a model goes through here, and this module only talks to
 * a local, open-source backend on the office PC:
 *
 *   - `ollama` (default): POST {baseUrl}/api/chat
 *   - `openai`          : any OpenAI-compatible local server
 *                         (LM Studio, llama.cpp server, vLLM, LocalAI)
 *
 * No API key, no Google SDK, and no client data leaves the office. Branch and
 * phone installs reach it over Tailscale through the hub's `/api/ai` endpoint.
 *
 * The model is a configuration value, never hard-coded: the office PC's RAM and
 * GPU decide it. Set it with LEGALAI_AI_MODEL (or POST /api/ai/config) before
 * the AI features can answer.
 */
// عميل المحرك المشترك: مستمعات على الرد، فحص ذاكرة، وقاطع للفشل المتكرر.
import engine from '../../node-services/engineClient.cjs';
import { postJson, type HttpReply } from '../lib/httpJson';

export type AiProvider = 'ollama' | 'openai';

export interface AiConfig {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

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
  provider: AiProvider;
}

/**
 * الموديل الافتراضي: Jais-3-3.7B بترميز IQ3_XS (2.36 جيجا بدل 3.16 للـQ4_K_M)،
 * عربي أولاً، وهو اللي بيدخل في 8 جيجا رام مع باقي البرنامج. بيتسجّل في Ollama
 * من ملف `ai/jais3/Modelfile` بالاسم `jais3-3.7b`.
 */
export const DEFAULT_MODEL = 'jais3-3.7b';

/**
 * نافذة السياق ثابتة على 2048 توكن، مش الحد الأقصى للموديل (512 ألف): كاش
 * المفاتيح والقيم بيتحجز مرة واحدة عند التحميل، وكل ما السياق يكبر يكبر معاه.
 * على 2048 الكاش 288 ميجا بدل 576، وده اللي بيخلي الموديل يدخل في المتاح.
 */
export const MODEL_NUM_CTX = 2048;

/**
 * الموديل يتشال من الرام بعد دقيقتين سكون، مش يقعد محمّل اليوم كله.
 */
export const MODEL_KEEP_ALIVE = '2m';

/** النسخة المدمجة بتحكم إعداداتها من متغيرات البيئة اللي بتحطها نافذة Electron. */
export function isManagedRuntime(): boolean {
  return readEnv('LEGALAI_AI_MANAGED') === '1';
}

function positiveNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  ollama: 'http://127.0.0.1:11434',
  openai: 'http://127.0.0.1:1234',
};

function readEnv(name: string): string {
  return String(process.env[name] || '').trim();
}

export function resolveAiConfig(overrides?: Partial<AiConfig> | null): AiConfig {
  const provider: AiProvider =
    overrides?.provider || (readEnv('LEGALAI_AI_PROVIDER') === 'openai' ? 'openai' : 'ollama');

  const baseUrl = (
    overrides?.baseUrl ||
    readEnv('LEGALAI_AI_BASE_URL') ||
    DEFAULT_BASE_URLS[provider]
  ).replace(/\/+$/, '');

  return {
    provider,
    baseUrl,
    model: overrides?.model || readEnv('LEGALAI_AI_MODEL') || DEFAULT_MODEL,
    temperature: positiveNumber(overrides?.temperature ?? readEnv('LEGALAI_AI_TEMPERATURE'), 0.3),
    maxTokens: positiveNumber(overrides?.maxTokens ?? readEnv('LEGALAI_AI_MAX_TOKENS'), 900),
    timeoutMs: positiveNumber(overrides?.timeoutMs ?? readEnv('LEGALAI_AI_TIMEOUT_MS'), 300000),
  };
}

export function aiConfigSummary(config: AiConfig) {
  return {
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model || null,
    configured: Boolean(config.model),
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    timeoutMs: config.timeoutMs,
    managed: isManagedRuntime(),
    localOnly: true,
  };
}

function buildMessages(request: AiGenerateRequest): AiMessage[] {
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
 * كل نداء للمحرك بيمر من هنا: فحص ذاكرة، وقاطع بعد فشلين، وتسجيل في سجل
 * الأعطال. المحرك لو وقع أو ذاكرته خلصت، الهب بيقول السبب ويفضل شغال.
 */
async function callEngine<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const guard: any = engine.preflight();
  if (!guard.ok) {
    // الرفض بيوصل للشاشة برسالة مفهومة وكود مسمّى، مش كخطأ شبكة غامض.
    const refusal: any = new Error(guard.message);
    refusal.code = guard.code;
    refusal.status = 503;
    throw refusal;
  }
  try {
    const value = await fn();
    engine.noteSuccess();
    return value;
  } catch (err: any) {
    engine.noteFailure(err?.code || 'ENGINE_FAILED', String(err?.message || err));
    throw err;
  }
}

/** إرسال POST عبر node:http — الواجهة بتستخدم fetch، والخادم ده. */
function sendOverNodeHttp(
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<HttpReply> {
  // العميل المشترك: مستمعات على الطلب والرد، ووعد بيتحل مرة واحدة.
  return engine.engineRequestJson({ url, method: 'POST', body, headers, timeoutMs, label: 'chat' }) as Promise<HttpReply>;
}

async function getJson(url: string, timeoutMs: number): Promise<{ status: number; body: string }> {
  return (await engine.engineRequestJson({ url, method: 'GET', timeoutMs, label: 'health' })) as { status: number; body: string };
}

/**
 * Qwen3 بيكتب تفكيره بين وسوم `<think`، والتفكير ده مش جزء من العريضة.
 * المحرك بيقفل التفكير من الأساس، ودي شبكة أمان تانية لو النسخة اللي شغالة
 * ما قبلتش الإعداد: بنشيل الوسوم وكل اللي جوّاها، ولو الوسم مفتوح وما اتقفلش
 * بنرمي اللي بعده.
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
 * Generates text from the local model. Throws when the backend is unreachable or
 * no model is configured; callers keep their existing offline legal templates
 * as the final fallback.
 */
export async function generateText(
  request: AiGenerateRequest,
  config: AiConfig = resolveAiConfig()
): Promise<AiGenerateResult> {
  const messages = buildMessages(request);
  if (messages.length === 0) throw new Error('لا يوجد نص لإرساله إلى النموذج.');
  if (!config.model) {
    throw new Error(
      'لم يتم اختيار موديل الذكاء الصناعي. اضبط LEGALAI_AI_MODEL على جهاز المكتب (أو POST /api/ai/config) باسم الموديل المثبت في Ollama.'
    );
  }

  const model = request.model && request.model.trim() ? request.model.trim() : config.model;
  const temperature = request.temperature ?? config.temperature;
  const maxTokens = request.maxTokens ?? config.maxTokens;

  if (config.provider === 'ollama') {
    const { status, body } = await callEngine('ollama-chat', () =>
      postJson(
        sendOverNodeHttp,
        `${config.baseUrl}/api/chat`,
        {
          model,
          messages,
          stream: false,
          keep_alive: MODEL_KEEP_ALIVE,
          options: { temperature, num_predict: maxTokens, num_ctx: MODEL_NUM_CTX },
        },
        config.timeoutMs
      )
    );
    if (status < 200 || status >= 300) {
      throw new Error(`Ollama رد بحالة ${status}: ${body.slice(0, 300)}`);
    }
    const parsed = JSON.parse(body);
    const text = stripReasoning(parsed?.message?.content);
    if (!text) throw new Error('لم يرجع النموذج أي نص.');
    return { text, model, provider: 'ollama' };
  }

  const { status, body } = await callEngine('openai-chat', () =>
    postJson(
      sendOverNodeHttp,
      `${config.baseUrl}/v1/chat/completions`,
      { model, messages, temperature, max_tokens: maxTokens, stream: false },
      config.timeoutMs
    )
  );
  if (status < 200 || status >= 300) {
    // المحرك رد بحالة خطأ: ده فشل بيتحسب على القاطع، مش نجاح.
    engine.noteFailure(`ENGINE_HTTP_${status}`, String(body || '').slice(0, 300));
    throw new Error(`مزود الذكاء الصناعي رد بحالة ${status}: ${body.slice(0, 300)}`);
  }
  let parsed: any;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('مزود الذكاء الصناعي رجّع رد مش JSON صحيح.');
  }
  const text = stripReasoning(parsed?.choices?.[0]?.message?.content);
  if (!text) throw new Error('لم يرجع النموذج أي نص.');
  return { text, model, provider: 'openai' };
}

/** Health probe used by /api/ai/status and by the settings screen. */
export async function checkAiHealth(config: AiConfig = resolveAiConfig()): Promise<{
  ok: boolean;
  provider: AiProvider;
  baseUrl: string;
  model: string | null;
  models: string[];
  detail?: string;
}> {
  try {
    if (config.provider === 'ollama') {
      const { status, body } = await getJson(`${config.baseUrl}/api/tags`, 4000);
      if (status < 200 || status >= 300) {
        return { ok: false, provider: config.provider, baseUrl: config.baseUrl, model: config.model || null, models: [], detail: `HTTP ${status}` };
      }
      const parsed = JSON.parse(body);
      const models = Array.isArray(parsed?.models) ? parsed.models.map((m: any) => String(m.name || m.model || '')) : [];
      return {
        ok: Boolean(config.model) && (models.length === 0 || models.includes(config.model)),
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model || null,
        models,
        detail: config.model ? undefined : 'لم يتم اختيار موديل بعد (LEGALAI_AI_MODEL).',
      };
    }
    const { status, body } = await getJson(`${config.baseUrl}/v1/models`, 4000);
    if (status < 200 || status >= 300) {
      return { ok: false, provider: config.provider, baseUrl: config.baseUrl, model: config.model || null, models: [], detail: `HTTP ${status}` };
    }
    const parsed = JSON.parse(body);
    const models = Array.isArray(parsed?.data) ? parsed.data.map((m: any) => String(m.id || '')) : [];
    return { ok: Boolean(config.model), provider: config.provider, baseUrl: config.baseUrl, model: config.model || null, models };
  } catch (err: any) {
    return {
      ok: false,
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model || null,
      models: [],
      detail: err?.message || 'تعذر الوصول إلى مزود الذكاء الصناعي المحلي.',
    };
  }
}
