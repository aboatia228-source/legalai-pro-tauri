/** محرر العريضة في استوديو الصياغة — على نفس المحرر المشترك.
 *
 * كان contentEditable قديم بأوامر document.execCommand وشريط تنسيق خاص.
 * بقى غلاف رفيع حوالين DocumentEditor المشترك (Tiptap): نفس سطح التحرير،
 * نفس شريط التنسيق، ونفس قواعد الورقة في كل البرنامج. الأوامر القديمة
 * (لون، تظليل، مسافة بادئة، تباعد أسطر، جدول، إزالة تنسيق) ليها مقابل
 * مباشر في الشريط المشترك، والـHTML الناتج هو اللي بيقراه مصدّر Word.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DocumentSurface, DocumentToolbar, useDocumentEditor } from './document/DocumentEditor';

const sanitizeEditorHtml = (html: string): string => {
  if (!html) return '';
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, iframe, object, embed, link, meta, base').forEach((node) => node.remove());
    doc.querySelectorAll('*').forEach((node) => {
      for (const attr of Array.from(node.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value.replace(/\s+/g, '').toLowerCase();
        if (name.startsWith('on')) {
          node.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && value.startsWith('javascript:')) {
          node.removeAttribute(attr.name);
        }
      }
    });
    return doc.body.innerHTML;
  } catch {
    return '';
  }
};


/** الـid بتاع خانة الشريط فوق الورقة — الشاشة اللي فيها المحرر بتحجزها. */
export const WORD_TOOLBAR_SLOT_ID = 'pleading-word-toolbar-slot';

export interface PleadingWordEditorProps {
  /** المتن كـHTML — هو اللي بيتحفظ وبيتصدّر Word. */
  html: string;
  onChange: (html: string) => void;
  /** خط الورقة (نفس خط العريضة على الشاشة والطباعة). */
  fontStyle?: React.CSSProperties;
  placeholder?: string;
  className?: string;
}

export const PleadingWordEditor: React.FC<PleadingWordEditorProps> = ({
  html,
  onChange,
  fontStyle,
  className,
  placeholder,
}) => {
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null);
  /** آخر HTML طلع من المحرر نفسه — عشان ما نعيدش تحميل المحتوى عليه. */
  const lastEmitted = useRef<string>('');
  const [resetKey, setResetKey] = useState(0);

  // الشريط بيطلع فوق الورقة لو الشاشة حجزتله خانة.
  useEffect(() => {
    setToolbarHost(document.getElementById(WORD_TOOLBAR_SLOT_ID));
  }, []);

  const handleChange = useCallback(
    (next: string) => {
      lastEmitted.current = next;
      onChange(next);
    },
    [onChange],
  );

  const editor = useDocumentEditor(sanitizeEditorHtml(html), handleChange, String(resetKey));

  // مسودة جديدة جاية من بره (تبديل مستند، استرجاع، لصق): نعيد تحميل المحتوى.
  useEffect(() => {
    const incoming = sanitizeEditorHtml(html);
    if (!editor) return;
    if (incoming === lastEmitted.current) return;
    if (incoming === editor.getHTML()) return;
    setResetKey((value) => value + 1);
  }, [html, editor]);

  const toolbar = <DocumentToolbar editor={editor} />;

  return (
    <div className={className} dir="rtl" data-pleading-editor="1">
      {toolbarHost ? createPortal(toolbar, toolbarHost) : <div className="mb-2">{toolbar}</div>}
      <div style={fontStyle} data-pleading-surface="1" title={placeholder || undefined}>
        <DocumentSurface editor={editor} />
      </div>
    </div>
  );
};

export default PleadingWordEditor;
