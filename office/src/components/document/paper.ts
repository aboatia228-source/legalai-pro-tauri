/** الورقة المشتركة: مقاسات A4، خط الورقة، ستايل الصفحات، وبناء مستند
 *  الطباعة/المعاينة. كل شاشة فيها مستند بتقرا من هنا — قسم الطلبات واستوديو
 *  الصياغة — فالصفحة على الشاشة هي نفسها في المعاينة ونفسها في الطباعة.
 */

import type { RequestHeader } from '../../lib/requests/types';
import type { RequestPage } from '../../lib/requests/pages';
import { fillPageText } from '../../lib/requests/pages';
import { escapeHtml } from '../../lib/printPdfUtils';

export const PAPER_FONT = 'Amiri, "Noto Naskh Arabic", "Traditional Arabic", serif';

export function paperFontFaces(): string {
  const url = (file: string) => {
    try {
      return new URL(`fonts/${file}`, document.baseURI).href;
    } catch {
      return `/fonts/${file}`;
    }
  };
  return `
    @font-face { font-family: 'Amiri'; font-style: normal; font-weight: 400; font-display: block;
      src: url('${url('amiri-400-arabic.woff2')}') format('woff2'); }
    @font-face { font-family: 'Amiri'; font-style: normal; font-weight: 700; font-display: block;
      src: url('${url('amiri-700-arabic.woff2')}') format('woff2'); }
  `;
}

/** ارتفاع محتوى صفحة A4 (1123px - هوامش 30px فوق وتحت). */
export const PAGE_CONTENT_PX = 1047; // 297mm - 2×10mm هوامش الطباعة = 1123px - 76px

/** ستايل صفحات A4 المتعددة — واحد للشاشة وللطباعة والمعاينة. */
export const PAGED_CSS = `
.rq-pages { display: flex; flex-direction: column; gap: 10px; align-items: center; }
.rq-page { width: 794px; min-height: 1123px; background: #fff; color: #000; font-family: ${PAPER_FONT};
  font-size: 14.7px; line-height: 1.75; padding: 30px 42px; box-sizing: border-box; position: relative;
  border: 1px solid #cbd5e1; box-shadow: 0 10px 30px -12px rgba(0,0,0,.5); }
.rq-page .rq-head { text-align: center; margin-bottom: 6px; }
.rq-page .rq-office { font-size: 11px; font-weight: 700; }
.rq-page .rq-cap, .rq-page .rq-addr, .rq-page .rq-tel { font-size: 7.5px; }
.rq-page .rq-rule { border-top: 1.2pt solid #000; margin: 6px 0 10px; }
/* خانة الهامش: بتبدأ 10مم تحت الترويسة وتنتهي 90مم قبل آخر الصفحة —
   بنسب من ارتفاع الصفحة (12% ≈ ارتفاع الترويسة) مش أرقام ثابتة. */
.rq-page .rq-margin { position: absolute; left: 6px; top: calc(9% + 10mm); bottom: 25%; width: 34px;
  border: 1pt solid #000; border-radius: 6px; padding: 6px 2px; text-align: center; font-size: 8.5px; line-height: 1.9; overflow: hidden; }
.rq-page .rq-body { padding-left: 46px; }
.rq-page p { margin: 0 0 10px; text-align: justify; }
.rq-page h3 { font-size: 15px; font-weight: 700; margin: 6px 0 10px; text-align: center; }
.rq-page table.rq-table { width: 100%; border-collapse: collapse; margin: 6px 0 10px; font-size: 12.5px; }
.rq-page table.rq-table th, .rq-page table.rq-table td { border: 1px solid #000; padding: 5px 6px; text-align: right; vertical-align: top; }
.rq-page table.rq-table th { background: #eef2f7; font-weight: 700; }
.rq-page table.rq-table td.rq-lbl { width: 30%; font-weight: 700; }
.rq-page .rq-row { display: grid; grid-template-columns: 34% 66%; gap: 6px; border-bottom: 1px dotted #94a3b8; padding: 5px 0; font-size: 13.5px; }
.rq-page .rq-row .rq-lbl { font-weight: 700; }
`;

/** صفحة واحدة كـHTML — نفس المتن للشاشة والطباعة. */
export function pageInnerHtml(
  page: RequestPage,
  values: Record<string, string>,
  options: { header?: RequestHeader; margin?: string; first: boolean },
): string {
  const { header, margin, first } = options;
  const head = first && header
    ? `<div class="rq-head">
         <div class="rq-office">${escapeHtml(header.officeName ?? '')}</div>
         ${header.capacity ? `<div class="rq-cap">${escapeHtml(header.capacity)}</div>` : ''}
         ${header.address ? `<div class="rq-addr">${escapeHtml(header.address)}</div>` : ''}
         ${header.phones ? `<div class="rq-tel">${escapeHtml(header.phones)}</div>` : ''}
         <div class="rq-rule"></div>
       </div>`
    : '';
  const marginBox = first && margin && margin.trim()
    ? `<div class="rq-margin">${margin.split('\n').map((line) => `<div>${escapeHtml(line) || '&nbsp;'}</div>`).join('')}</div>`
    : '';
  const body = page.blocks
    .map((block) => {
      if (block.kind === 'text') return `<p>${escapeHtml(fillPageText(block.text, values))}</p>`;
      if (block.kind === 'table') {
        const rows = block.rows
          .map((row) => `<tr><td class="rq-lbl">${escapeHtml(row.label)}</td>${row.cells
            .map((cell) => `<td>${escapeHtml((values[cell] ?? '').trim() || '................')}</td>`)
            .join('')}</tr>`)
          .join('');
        return `<table class="rq-table"><thead><tr>${block.head.map((cell) => `<th>${escapeHtml(cell)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
      }
      const rows = block.rows
        .map((row) => `<div class="rq-row"><div class="rq-lbl">${escapeHtml(row.label)}</div><div>${escapeHtml((values[row.field] ?? '').trim() || '................')}</div></div>`)
        .join('');
      return `<div>${rows}</div>`;
    })
    .join('');
  return `${head}${marginBox}<div class="rq-body">${page.title ? `<h3>${escapeHtml(page.title)}</h3>` : ''}${body}</div>`;
}

/** مستند الطباعة/المعاينة للقوالب المتعددة: صفحة A4 لكل صفحة + فصل صفحات. */
export function buildPagedDocument(pagesHtml: string[], title: string): string {
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"/>
  <title>${escapeHtml(title)}</title>
  <style>
    ${paperFontFaces()}
    @page { size: A4; margin: 0; }
    html, body { margin: 0; padding: 0; background: #0f172a; color: #000; }
    .page { width: 210mm; height: 297mm; padding: 10mm 14mm; box-sizing: border-box; background: #fff;
      color: #000; font-family: ${PAPER_FONT}; font-size: 11pt; line-height: 1.9; position: relative;
      overflow: hidden; margin: 0 auto 8mm; }
    .page .rq-head { text-align: center; margin-bottom: 6pt; }
    .page .rq-office { font-size: 11pt; font-weight: 700; }
    .page .rq-cap, .page .rq-addr, .page .rq-tel { font-size: 7.5pt; }
    .page .rq-rule { border-top: 1.2pt solid #000; margin: 6pt 0 10pt; }
    .page .rq-margin { position: absolute; left: 4mm; top: calc(9% + 10mm); bottom: 25%; width: 40pt;
      border: 1pt solid #000; border-radius: 8pt; padding: 6pt 2pt; text-align: center; font-size: 8.5pt; line-height: 1.9; overflow: hidden; }
    .page .rq-body { padding-left: 50pt; }
    .page p { margin: 0 0 8pt; text-align: justify; }
    .page h3 { font-size: 13pt; font-weight: 700; margin: 4pt 0 8pt; text-align: center; }
    .page table.rq-table { width: 100%; border-collapse: collapse; margin: 4pt 0 8pt; font-size: 10pt; }
    .page table.rq-table th, .page table.rq-table td { border: 0.8pt solid #000; padding: 3pt 4pt; text-align: right; vertical-align: top; }
    .page table.rq-table th { background: #eef2f7; font-weight: 700; }
    .page table.rq-table td.rq-lbl { width: 30%; font-weight: 700; }
    .page .rq-row { display: grid; grid-template-columns: 34% 66%; gap: 4pt; border-bottom: 0.5pt dotted #64748b; padding: 3pt 0; font-size: 10.5pt; }
    .page .rq-row .rq-lbl { font-weight: 700; }
    @media print {
      html, body { background: #fff; }
      .page { margin: 0; box-shadow: none; page-break-after: always; break-after: page; }
      .page:last-child { page-break-after: auto; break-after: auto; }
    }
  </style></head><body>${pagesHtml.map((inner) => `<div class="page">${inner}</div>`).join('')}</body></html>`;
}

/** ورقة الطباعة: نفس اللي على الشاشة — ترويسة المكتب، المتن، وخانة الهامش. */
export function buildPaperDocument(input: {
  header?: RequestHeader;
  margin: string;
  bodyHtml: string;
  title: string;
}): string {
  const { header, margin, bodyHtml, title } = input;
  const head = header
    ? `<div class="head">
         <div class="office">${escapeHtml(header.officeName ?? '')}</div>
         <div class="cap">${escapeHtml(header.capacity ?? '')}</div>
         <div class="addr">${escapeHtml(header.address ?? '')}</div>
         <div class="tel">${escapeHtml(header.phones ?? '')}</div>
       </div><div class="rule"></div>`
    : '';
  const marginBox = margin.trim()
    ? `<div class="margin">${margin
        .split('\n')
        .map((line) => `<div>${escapeHtml(line) || '&nbsp;'}</div>`)
        .join('')}</div>`
    : '';
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"/>
  <title>${escapeHtml(title)}</title>
  <style>
    ${paperFontFaces()}
    @page { size: A4; margin: 10mm 14mm; }
    html, body { margin: 0; padding: 0; background: white; color: black; }
    body { font-family: ${PAPER_FONT}; font-size: 11pt; line-height: 1.9; }
    .head { text-align: center; margin-bottom: 6pt; }
    .office { font-size: 11pt; font-weight: 700; }
    .cap, .addr, .tel { font-size: 7.5pt; }
    .rule { border-top: 1.2pt solid black; margin: 6pt 0 12pt; }
    .sheet { position: relative; padding-left: 54pt; }
    .sheet .margin { position: absolute; left: 0; top: calc(9% + 10mm); bottom: 25%; width: 46pt; }
    .body p { margin: 0 0 8pt; text-align: justify; }
    .body { min-width: 0; }
    .margin { border: 1pt solid black; border-radius: 8pt; padding: 6pt 2pt; text-align: center; font-size: 8.5pt; line-height: 1.9; }
    /* فاصل الصفحة اليدوي من المحرر: يتقسم في الطباعة ما يتقصّش. */
    [data-page-break] { height: 0; margin: 0; border: 0; page-break-after: always; break-after: page; }
  </style></head><body>${head}${
    marginBox ? `<div class="sheet"><div class="body">${bodyHtml}</div>${marginBox}</div>` : `<div class="body">${bodyHtml}</div>`
  }</body></html>`;
}
