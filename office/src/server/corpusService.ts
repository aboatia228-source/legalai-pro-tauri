/**
 * مكان واحد بيتكلم مع الموسوعة: في العملية دي، أو في العملية اللي شايلاها.
 *
 * المفتاح: LEGALAI_CORPUS_CHILD=1 يشغّل الطفل. من غيره السلوك القديم بالحرف
 * (الفهرس جوه الهب)، فالتجربة والرجوع بيبقوا سطر واحد.
 */
import path from 'node:path';
import { createCorpusClient, type CorpusAnswer, type CorpusClient } from './corpusClient';
import { searchLegalCorpus, type AssistantSearchResult, type DocumentKind } from '../lib/judicial/assistantCorpus';

let client: CorpusClient | null = null;

export function corpusChildEnabled(): boolean {
  return String(process.env.LEGALAI_CORPUS_CHILD || '') === '1';
}

export function corpusChildScriptPath(webDir?: string): string {
  const explicit = String(process.env.LEGALAI_CORPUS_CHILD_SCRIPT || '').trim();
  if (explicit) return explicit;
  const base = webDir || String(process.env.LEGALAI_WEB_DIR || '');
  return path.join(base || process.cwd(), 'corpus-child.cjs');
}

function ensureClient(scriptPath: string, onLog?: (line: string) => void): CorpusClient {
  if (!client) client = createCorpusClient({ scriptPath, onLog });
  return client;
}

/** بيبني الفهرس في الطفل ويرجّع نفس شكل warmCorpus. */
export async function warmCorpusInChild(
  scriptPath: string,
  onLog?: (line: string) => void
): Promise<{ ok: boolean; ms: number; documents: number; error: string }> {
  const outcome = await ensureClient(scriptPath, onLog).ask({
    type: 'warm',
  });
  if (!outcome.ok) return { ok: false, ms: outcome.ms, documents: 0, error: String(outcome.error || '') };
  const result: any = outcome.result || {};
  return {
    ok: Boolean(result.ok),
    ms: Number(result.ms || outcome.ms || 0),
    documents: Number(result.documents || 0),
    error: String(result.error || ''),
  };
}

/**
 * السؤال اللي التطبيق والتليفون بيسألوه. الطفل لو مفعّل، وإلا العملية دي.
 * الفشل بيرجع نتيجة فاضية مع سبب، مش استثناء: الشاشة بتقول «الموسوعة مش
 * متاحة» والسيرفر بيفضل شغال.
 */
export async function askCorpus(
  question: string,
  options: { limit?: number; kinds?: DocumentKind[]; minTerms?: number } = {},
  scriptPath?: string
): Promise<{ ok: boolean; result?: AssistantSearchResult; error?: string }> {
  if (!corpusChildEnabled()) {
    try {
      return { ok: true, result: searchLegalCorpus(question, options) };
    } catch (error: any) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  }
  const answer: CorpusAnswer = await ensureClient(
    scriptPath || corpusChildScriptPath()
  ).ask({ question, options });
  if (!answer.ok) return { ok: false, error: String(answer.error || '') };
  return { ok: true, result: answer.result as AssistantSearchResult };
}

export function corpusChildStats() {
  return client ? client.stats() : { requests: 0, restarts: 0, failures: 0, deaths: 0 };
}

export function closeCorpusChild() {
  client?.close();
  client = null;
}
