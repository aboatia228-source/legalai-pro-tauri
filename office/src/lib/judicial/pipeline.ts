/**
 * The judicial-AI pipeline: intake → retrieval → reasoning → drafting → verification → repair.
 *
 * One entry point, so the route (and therefore the screen) keeps its shape. A model is optional:
 * when it is missing, slow, or returns something the verifier will not pass, the grounded composer
 * still produces a draft, and the trace says which path produced it.
 */

import { readIntake } from './intake';
import type { Intake } from './intake';
import { retrieve } from './retriever';
import type { RetrievalResult } from './retriever';
import { buildPlan } from './reason';
import type { ReasoningPlan } from './reason';
import { buildPrompt, composeDraft } from './draft';
import type { DraftRequest } from './draft';
import { repairInstruction, verifyDraft } from './verify';
import type { DraftShape, Violation } from './verify';
import { booksAvailable, searchBooks } from './booksCorpus';
import type { BookHit } from './booksCorpus';
import { questionTerms } from './assistantCorpus';

export type ModelFn = (call: { system?: string; prompt: string }) => Promise<string>;

export interface PipelineDeps {
  model?: ModelFn | null;
  maxRepairs?: number;
  onStep?: (step: string, detail: string) => void;
}

export interface PipelineTrace {
  branch: string | null;
  /** صفحات الكتب المرجعية اللي دخلت الخطة كدليل إضافي. */
  bookPages: number;
  issues: Array<{ id: string; ar: string; elements: number; satisfied: number }>;
  citations: Array<{ citation: string; verified: boolean }>;
  unknowns: number;
  unverifiedNumbers: string[];
  violations: Violation[];
  path: 'model' | 'model_repaired' | 'composer' | 'composer_after_model';
  attempts: number;
  modelError?: string;
  timingsMs: { retrieve: number; draft: number; verify: number };
}

export interface PipelineResult {
  result: DraftShape;
  trace: PipelineTrace;
}

function parseDraft(text: string): DraftShape | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const candidates = [raw];
  const fenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  if (fenced !== raw) candidates.push(fenced);
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof (parsed as Partial<DraftShape>).subjectBody === 'string'
      ) {
        const draft = parsed as Partial<DraftShape>;
        return {
          suggestedTitle: String(draft.suggestedTitle || ''),
          marginTitle: String(draft.marginTitle || draft.suggestedTitle || ''),
          subjectBody: String(draft.subjectBody || ''),
          requestsBody: String(draft.requestsBody || ''),
          legalArticles: String(draft.legalArticles || ''),
          defenses: Array.isArray(draft.defenses)
            ? draft.defenses.map((defense) => ({
                title: String((defense as any)?.title || ''),
                type: String((defense as any)?.type || ''),
                legalBasis: String((defense as any)?.legalBasis || ''),
                explanation: String((defense as any)?.explanation || ''),
              }))
            : [],
          refinementNotes: Array.isArray(draft.refinementNotes)
            ? draft.refinementNotes.map((note) => String(note))
            : [],
        };
      }
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

export interface PipelineInput extends Omit<DraftRequest, 'facts'> {
  facts: string;
  plaintiffGender?: 'male' | 'female';
  typedContext?: string;
  extractedDocuments?: string;
}

export async function runJudicialPipeline(input: PipelineInput, deps: PipelineDeps = {}): Promise<PipelineResult> {
  const maxRepairs = deps.maxRepairs ?? 1;
  const step = deps.onStep || (() => undefined);

  const t0 = Date.now();
  const intake: Intake = readIntake({
    facts: input.facts || '',
    plaintiffGender: input.plaintiffGender,
    typedContext: input.typedContext || input.caseContextText || '',
    extractedDocuments: input.extractedDocuments || '',
    opponentArguments: input.opponentArguments || '',
  });
  const retrieval: RetrievalResult = retrieve(intake.facts, {
    branch: undefined,
  });
  const plan: ReasoningPlan = buildPlan(intake.facts, retrieval);

  // مسار الدمج (فلاج): الاسترجاع الموحّد بيجيب المواد + صفحات الكتب + مستندات
  // المكتبة اللي القاموس ما وصلهاش، وكلها بأدلة حقيقية من الفهرس — فالموديل
  // بيستشهد بمصدر موجود، والتحقق (verifyDraft) بيقبل اللي اتسترجع فعلًا بس.
  const mergeEnabled = process.env.LEGALAI_RETRIEVAL_MERGE === '1';
  let bookCount = 0;
  let bookHits: BookHit[] = [];
  if (mergeEnabled) {
    const { searchAsync } = await import('./retrieval/search');
    const merged = await searchAsync(intake.facts, { limit: 12 });
    bookCount = merged.bySource.book.length;
    // صفحات الكتب بتتحوّل لشكل `BookHit` القديم عشان برومبت الصياغة يفضل زي ما هو.
    bookHits = merged.bySource.book.map((hit) => ({
      id: hit.citation.docId ?? hit.citation.id,
      kind: 'book' as const,
      law: hit.citation.code ?? '',
      lawTitle: hit.citation.sourceTitle ?? '',
      number: hit.citation.number ?? '',
      branch: hit.citation.branch ?? '',
      citation: hit.citation.citationAr,
      verified: hit.citation.verified,
      source: hit.citation.source ?? '',
      text: hit.text,
      score: hit.score,
      termsMatched: hit.termsMatched,
      snippet: hit.snippet,
      page: hit.citation.page ?? 0,
      part: '',
      ocrWeak: false,
      confidence: 100,
    }));
    if (merged.hits.length) {
      // مواد القاموس بتفضل الأول بنفس ترتيبها؛ الاسترجاع الواسع بيتضاف بعدها.
      const seen = new Set(plan.citations.map((citation) => `${citation.code}/${citation.number}`));
      const extra = merged.hits
        .filter((hit) => {
          const key = `${hit.citation.code ?? ''}/${hit.citation.number ?? hit.citation.id}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((hit) => ({
          code: hit.citation.code ?? '',
          number: hit.citation.number ?? '',
          citationAr: hit.citation.citationAr,
          gazetteVerified: hit.citation.verified,
          score: hit.score,
        }));
      plan.citations = [...plan.citations, ...extra];
    }
  } else {
    // كتب المكتبة المرجعية: بتتضاف للخطة كأدلة إضافية، فالصياغة تقدر تستند لنص الكتاب
    // وتستشهد بالصفحة، والتحقق (verifyDraft) يعرف إن الصفحة دي مسترجعة فعلًا.
    bookHits = booksAvailable() ? searchBooks(questionTerms(intake.facts), { limit: 3 }) : [];
    bookCount = bookHits.length;
    if (bookHits.length) {
      plan.citations = [
        ...plan.citations,
        ...bookHits.map((hit) => ({
          code: hit.law,
          number: hit.number,
          citationAr: hit.citation,
          gazetteVerified: false,
          score: hit.score,
        })),
      ];
    }
  }
  const retrieveMs = Date.now() - t0;
  step(
    'retrieve',
    `${retrieval.branch || 'بلا قسم'} — ${plan.issues.length} مسألة — ${plan.citations.length} مادة` +
      (bookCount ? ` — ${bookCount} صفحة كتاب` : '')
  );

  const request: DraftRequest = { ...input, facts: intake.facts };
  const verifyInput = {
    allowed: plan.citations,
    caseNumbers: intake.caseNumbers,
    dates: intake.dates,
    gender: intake.gender,
    sourceText: [input.facts, input.typedContext, input.caseContextText].filter(Boolean).join('\n'),
  };

  const trace: PipelineTrace = {
    branch: retrieval.branch,
    bookPages: bookHits.length,
    issues: plan.issues.map((issue) => ({
      id: issue.id,
      ar: issue.ar,
      elements: issue.elements.length,
      satisfied: issue.elements.filter((element) => element.status === 'satisfied').length,
    })),
    citations: plan.citations.map((citation) => ({ citation: citation.citationAr, verified: citation.gazetteVerified })),
    unknowns: plan.unknowns.length,
    unverifiedNumbers: intake.unverifiedNumbers,
    violations: [],
    path: 'composer',
    attempts: 0,
    timingsMs: { retrieve: retrieveMs, draft: 0, verify: 0 },
  };

  const draftStart = Date.now();
  let draft: DraftShape | null = null;
  let modelError: string | undefined;

  if (deps.model) {
    const { system, prompt } = buildPrompt(request, plan, intake, bookHits);
    let currentPrompt = prompt;
    for (let attempt = 0; attempt <= maxRepairs; attempt += 1) {
      trace.attempts = attempt + 1;
      try {
        const text = await deps.model({ system, prompt: currentPrompt });
        const parsed = parseDraft(text);
        if (!parsed) {
          modelError = 'رد النموذج ليس JSON صالحاً';
          currentPrompt = `${prompt}\n\nردك السابق لم يكن JSON صالحاً. أعد النتيجة JSON فقط دون أي نص خارجها.`;
          continue;
        }
        const violations = verifyDraft({ draft: parsed, ...verifyInput });
        trace.violations = violations;
        if (!violations.length) {
          draft = parsed;
          trace.path = attempt === 0 ? 'model' : 'model_repaired';
          break;
        }
        if (attempt < maxRepairs) {
          step('repair', violations.map((violation) => violation.detail).join(' | '));
          currentPrompt = `${prompt}\n\n${repairInstruction(violations)}`;
        }
      } catch (error: any) {
        modelError = error?.message || String(error);
        break;
      }
    }
  }

  if (!draft) {
    const composed = composeDraft(request, plan, intake);
    const violations = verifyDraft({ draft: composed, ...verifyInput });
    trace.violations = violations;
    trace.path = trace.attempts ? 'composer_after_model' : 'composer';
    draft = composed;
  }

  const draftMs = Date.now() - draftStart;
  const verifyStart = Date.now();
  if (trace.path === 'composer' || trace.path === 'composer_after_model') {
    trace.violations = verifyDraft({ draft, ...verifyInput });
  }
  trace.timingsMs = { retrieve: retrieveMs, draft: draftMs, verify: Date.now() - verifyStart };
  if (modelError) trace.modelError = modelError;

  return { result: draft, trace };
}
