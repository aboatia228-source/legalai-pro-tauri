/** ورقة المستند المشتركة (WordCanvas): صفحة A4 بالترويسة وخانة الهامش
 *  والمتن — أو صفحات جاهزة للقوالب متعددة الصفحات.
 *
 * نفس القواعد في كل شاشة: A4، ترويسة المكتب فوق الصفحة الأولى، خانة هامش
 * بارتفاع ثابت بينتهي عند 75٪ من الصفحة (زي الطباعة بالحرف) وبتختفي
 * بنصّها، وخطوط فواصل الصفحات على الشاشة بمقاس صفحة الطباعة.
 *
 * الاستوديو بيستخدمها بوضع `bare`: هو عنده مكتبه وتكبيره الخاص، فبياخد
 * الورقة لوحدها ويحط جواه ترويسته بالصورة والشعار والختم وخانته الغنية.
 */

import React from 'react';
import type { Editor } from '@tiptap/react';
import type { RequestHeader } from '../../lib/requests/types';
import type { RequestPage } from '../../lib/requests/pages';
import { PAGED_CSS, PAPER_FONT, pageInnerHtml } from './paper';
import { DocumentSurface } from './DocumentEditor';

export const PAGE_WIDTH = 794;
export const PAGE_HEIGHT = 1123;
/** هوامش صفحة الطباعة بالبكسل عند 96dpi (10مم فوق/تحت، 14مم يمين/شمال). */
export const PAGE_PADDING = '37.8px 52.9px';

export interface WordCanvasProps {
  editor?: Editor | null;
  /** ترويسة المكتب النصية — بتظهر في أول الصفحات بس. */
  header?: RequestHeader;
  /** ترويسة جاهزة (صورة/شعار/ختم) بدل الترويسة النصية — للاستوديو. */
  letterhead?: React.ReactNode;
  /** محتوى المتن بدل سطح Tiptap (لما الشاشة عندها محررها أو محتواها). */
  children?: React.ReactNode;
  /** نص خانة الهامش (سطر لكل div). */
  marginText?: string;
  /** محتوى خانة الهامش كـnode (لما الشاشة عندها خانة غنية مش نص). */
  marginNode?: React.ReactNode;
  /** عرض خانة الهامش أصلًا ولا لأ (قاعدة الجهة: النيابة من غير هامش). */
  showMarginBox?: boolean;
  /** قوالب متعددة الصفحات: صفحات جاهزة بدل محرر واحد. */
  pages?: RequestPage[] | null;
  values?: Record<string, string>;
  watermarkSrc?: string;
  /** ارتفاع مكتب الورقة (المساحة القابلة للتمرير). */
  deskHeight?: string;
  /** مرجع للمكتب — الشاشة بتستخدمه في التمرير. */
  deskRef?: React.RefObject<HTMLDivElement | null>;
  /** مرجع للورقة نفسها (الاستوديو بيطبعها). */
  sheetRef?: React.RefObject<HTMLDivElement | null>;
  /** ورقة لوحدها من غير مكتب ولا خلفية (الشاشة عندها مكتبها). */
  bare?: boolean;
  /** مقاس الورقة بالبكسل (الاستوديو بيحسبها من مقاس الورق في التصميم). */
  width?: number;
  height?: number;
  padding?: string;
  /** تكبير/تصغير الشاشة (الاستوديو بيحسبه من عرض المكتب). */
  scale?: number;
  /** كلاس الورقة (الاستوديو بيحتاج print-paper-sheet للطباعة). */
  sheetClassName?: string;
  /** إطار الصفحة: '1.5px solid #000' أو '3px double #000' … */
  frameBorder?: string;
  /** خطوط فواصل الصفحات على الشاشة. */
  pageRules?: boolean;
  /** ستايل الورقة الإضافي (خط/مقاس/تباعد الشاشة اللي بتحدده). */
  sheetStyle?: React.CSSProperties;
}

export function WordCanvas({
  editor = null,
  header,
  letterhead,
  children,
  marginText = '',
  marginNode,
  showMarginBox = false,
  pages = null,
  values = {},
  watermarkSrc,
  deskHeight = 'calc(100vh - 306px)',
  deskRef,
  sheetRef,
  bare = false,
  width = PAGE_WIDTH,
  height = PAGE_HEIGHT,
  padding = PAGE_PADDING,
  scale = 1,
  sheetClassName,
  frameBorder,
  pageRules = true,
  sheetStyle,
}: WordCanvasProps) {
  const sheet = (
    <div
      ref={sheetRef}
      data-rq-preview="1"
      data-doc-sheet="1"
      className={`relative select-text ${sheetClassName ?? 'shadow-2xl'}`}
      dir="rtl"
      style={{
        width,
        minHeight: height,
        transform: scale !== 1 ? `scale(${scale})` : undefined,
        transformOrigin: 'top right',
        // خطوط فواصل الصفحات: نفس ارتفاع صفحة A4 عند 96dpi
        backgroundImage: pageRules
          ? 'repeating-linear-gradient(to bottom, transparent 0, transparent 1117px, #94a3b8 1117px, #94a3b8 1118px, transparent 1118px, transparent 1123px)' // color-gate-allow: خطوط فواصل صفحات الورقة (رمادي ورق)
          : undefined,
        padding,
        boxSizing: 'border-box',
        background: 'white', // color-gate-allow: ورق الطباعة أبيض مقصود
        color: 'black', // color-gate-allow: ورق الطباعة أسود مقصود
        fontFamily: PAPER_FONT,
        fontSize: '14.7px',
        lineHeight: 1.75,
        border: frameBorder ?? '1.5px solid black', // color-gate-allow: إطار الورقة أسود مقصود
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        overflow: 'auto',
        ...sheetStyle,
      }}
    >
      {letterhead ??
        (header && (
          <div style={{ textAlign: 'center', marginBottom: '2px' }}>
            <div style={{ fontSize: '15px', fontWeight: 700 }}>{header.officeName}</div>
            {header.capacity && <div style={{ fontSize: '10.5px' }}>{header.capacity}</div>}
            {header.address && <div style={{ fontSize: '10px' }}>{header.address}</div>}
            {header.phones && <div style={{ fontSize: '10px' }}>{header.phones}</div>}
            <div style={{ borderTop: '1.2pt solid black', margin: '6px 0 8px' }} />
          </div>
        ))}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'auto' }}>
        {watermarkSrc && (
          <img
            src={watermarkSrc}
            alt=""
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              margin: 'auto',
              width: '72%',
              opacity: 0.07,
              pointerEvents: 'none',
            }}
          />
        )}
        <div style={{ position: 'relative', paddingLeft: showMarginBox ? '68px' : 0 }} data-rq-rich="1">
          {children ?? <DocumentSurface editor={editor} />}
        </div>
      </div>
      {showMarginBox && marginNode}
      {showMarginBox && !marginNode && (
        <div
          data-rq-margin-box="1"
          style={{
            position: 'absolute',
            left: '6px',
            // نفس صندوق الطباعة بالحرف: يبدأ تحت الترويسة وينتهي عند 75٪ من الصفحة.
            // النص الأطول من الصندوق بيتقصّ، والصندوق بيفضل ثابت.
            top: 'calc(9% + 10mm)',
            bottom: '25%',
            width: '58px',
            border: '1pt solid black', // color-gate-allow: إطار خانة الهامش أسود مقصود
            borderRadius: '8px',
            padding: '6px 2px',
            textAlign: 'center',
            fontSize: '8.5px',
            lineHeight: 1.9,
            overflow: 'hidden',
          }}
        >
          {marginText.split('\n').map((line, index) => (
            <div key={index}>{line || '\u00a0'}</div>
          ))}
        </div>
      )}
    </div>
  );

  // الاستوديو: هو عنده المكتب والتكبير، فبياخد الورقة لوحدها.
  if (bare) return <>{sheet}</>;

  return (
    <div
      ref={deskRef}
      data-doc-desk="1"
      className="liquid-glass liquid-glass-card rounded-2xl border border-[color:var(--app-border)] p-1 flex items-start justify-center overflow-auto"
      style={{ height: deskHeight, minHeight: '360px' }}
    >
      {pages ? (
        <div className="rq-pages" data-rq-pages="1">
          <style>{PAGED_CSS}</style>
          {pages.map((page, index) => (
            <div
              key={index}
              className="rq-page"
              data-rq-page={index + 1}
              dangerouslySetInnerHTML={{
                __html: pageInnerHtml(page, values, {
                  header,
                  margin: showMarginBox ? marginText : '',
                  first: index === 0,
                }),
              }}
            />
          ))}
        </div>
      ) : (
        <div className="relative shrink-0" style={{ width }}>
          {sheet}
        </div>
      )}
    </div>
  );
}

export default WordCanvas;
