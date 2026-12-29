/** خانة الهامش على ورقة الاستوديو — نفس صندوق الطباعة بالحرف.
 *
 * الهامش مش محتوى ثابت: بيحمل نوع العريضة/الإعلان/العقد وبيانات الوكيل،
 * وبيختلف من مستند للتاني. عشان كده في وضع التحرير الحر الصندوق نفسه بيتكتب
 * جواه على طول (نفس الخط والمقاس والمحاذاة)، من غير ما يتغيّر فيه أي مقاس:
 * الصندوق بيفضل بنفس العرض والارتفاع، والنص الزيادة بيتقص زي الطباعة،
 * والورقة ما بتتحركش سطر واحد.
 */

import React from 'react';

export interface MarginBoxProps {
  /** نص الهامش كامل — سطر لكل سطر. */
  text: string;
  /** وضع التحرير الحر: الصندوق نفسه بيتكتب جواه. */
  editable: boolean;
  onChange?: (next: string) => void;
  /** الصندوق مخفي (التصميم شايله أو المستخدم داس «إخفاء الهامش»). */
  hidden?: boolean;
  /** إطار الصندوق حسب تصميم العريضة. */
  border?: boolean;
  /** أقل ارتفاع للصندوق بالبكسل — من تصميم العريضة، زي الطباعة. */
  minHeightPx: number;
  /** مقاس خط الهامش بالنقط — أصغر من المتن بواحد زي الطباعة. */
  fontSizePt: number;
  /** خط الورقة نفسه (COURT_FONT_STYLE). */
  fontStyle?: React.CSSProperties;
}

export const MarginBox: React.FC<MarginBoxProps> = ({
  text,
  editable,
  onChange,
  hidden = false,
  border = true,
  minHeightPx,
  fontSizePt,
  fontStyle,
}) => (
  <div
    data-studio-margin-box="1"
    className={`flex-1 ${border ? 'border-[1.5px] border-black' : 'border-0'} rounded-[16px] px-2 py-8 flex flex-col items-center justify-between text-center font-bold leading-[1.65] text-black`}
    style={{
      ...fontStyle,
      minHeight: `${minHeightPx}px`,
      fontSize: `${fontSizePt}pt`,
      display: hidden ? 'none' : undefined,
    }}
  >
    {editable ? (
      // خانة الكتابة بنفس قياسات الصندوق: خلفية شفافة وإطار خارج التخطيط،
      // فمفيش أي فرق في المقاس بين القراءة والكتابة.
      <textarea
        data-studio-margin-inline="1"
        aria-label="نص الهامش الجانبي"
        title="نص الهامش الجانبي — اكتب هنا على طول، سطر لكل سطر"
        dir="rtl"
        spellCheck={false}
        value={text}
        onChange={(event) => onChange?.(event.target.value)}
        placeholder="اكتب نص الهامش…"
        className="mt-6 w-full flex-1 resize-none overflow-y-auto bg-transparent border-0 p-0 text-center font-bold text-black placeholder:text-slate-400 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{
          fontFamily: 'inherit',
          fontSize: 'inherit',
          fontWeight: 'inherit',
          color: 'inherit',
          lineHeight: 'calc(1.65em + 2px)',
          outline: '1px dashed #94a3b8', // color-gate-allow: خط إرشاد للهامش القابل للكتابة على الورق
          outlineOffset: '3px',
        }}
      />
    ) : (
      <div className="mt-6 space-y-0.5">
        {text.split('\n').map((line, index) => (
          <div key={index}>{line}</div>
        ))}
      </div>
    )}
  </div>
);

export default MarginBox;
