/** المحرر المشترك لكل مستند في البرنامج: Tiptap (ProseMirror) بقواعد Word.
 *
 * قرار صاحب المكتب (٢٨ ديسمبر ٢٠٢٦): محرر واحد يندمج في التطبيق كله — قسم
 * الطلبات، استوديو الصياغة، وأي شاشة فيها مستند بيتكتب أو بيتطبع. مش نسخة
 * لكل شاشة: نفس الإضافات، نفس شريط التنسيق، نفس سطح التحرير.
 *
 * الحزمة: Tiptap MIT (headless) — التصميم بتاعنا، والطباعة بتقرا نفس HTML.
 */

import React, { useCallback, useEffect } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle } from '@tiptap/extension-text-style';
import { Table } from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import { Extension, Node, mergeAttributes } from '@tiptap/core';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  List,
  ListOrdered,
  Redo2,
  SeparatorHorizontal,
  Strikethrough,
  Table2,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';

/** حجم الخط لكل جزء: بيستخدم mark الـTextStyle (مفيش حزمة font-size رسمية). */
const FontSize = Extension.create({
  name: 'fontSize',
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element: HTMLElement) => element.style.fontSize || null,
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.fontSize ? { style: `font-size: ${String(attributes.fontSize)}` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setFontSize:
        (size: string) =>
        ({ chain }: { chain: () => any }) =>
          chain().setMark('textStyle', { fontSize: size }).run(),
    } as any;
  },
});

/** فاصل صفحة: عنصر ذرّي بيترجم في الطباعة لـpage-break-after. */
const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: 'div[data-page-break]' }];
  },
  renderHTML({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-page-break': 'true', class: 'rq-pagebreak' }), 'فاصل صفحة'];
  },
  addCommands() {
    return {
      setPageBreak:
        () =>
        ({ commands }: { commands: any }) =>
          commands.insertContent({ type: this.name }),
    } as any;
  },
});

const FONT_SIZES = ['12px', '13px', '14px', '15.5px', '17px', '19px', '22px'];

export function useDocumentEditor(initialHtml: string, onChange: (html: string) => void, resetKey?: string) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      TextStyle,
      FontSize,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      PageBreak,
    ],
    content: initialHtml,
    editorProps: {
      attributes: { dir: 'rtl', class: 'rq-prose', spellcheck: 'true' },
    },
    onUpdate: ({ editor: instance }) => onChange(instance.getHTML()),
  });

  // تبديل القالب بيعيد تحميل المتن بتاعه (المحرر نفسه بيفضل واحد).
  useEffect(() => {
    if (!editor) return;
    editor.commands.setContent(initialHtml || '<p></p>', { emitUpdate: false } as any);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, resetKey]);

  return editor;
}

const Btn = ({
  onClick,
  active,
  title,
  children,
  disabled,
}: {
  onClick: () => void;
  active?: boolean;
  title: string;
  children: React.ReactNode;
  disabled?: boolean;
}) => (
  <button
    type="button"
    title={title}
    aria-label={title}
    data-rq-tool={title}
    onMouseDown={(event) => event.preventDefault()}
    onClick={onClick}
    disabled={disabled}
    className={`flex items-center justify-center rounded-md border px-1.5 py-1 text-[11px] transition ${
      active
        ? 'border-transparent bg-white/15 text-white'
        : 'border-[color:var(--app-border)] text-slate-200 hover:bg-white/5'
    } ${disabled ? 'opacity-40' : ''}`}
  >
    {children}
  </button>
);

/** شريط التنسيق — نفس مكان الشريط القديم فوق الورقة. */
export function DocumentToolbar({ editor }: { editor: Editor | null }) {
  const setSize = useCallback(
    (size: string) => {
      if (!editor) return;
      (editor.chain().focus() as any).setFontSize(size).run();
    },
    [editor],
  );
  if (!editor) return <div className="h-8" />;
  const currentSize = (editor.getAttributes('textStyle').fontSize as string) || '';
  return (
    <div className="flex flex-wrap items-center gap-1" data-rq-toolbar="1">
      <Btn title="عريض" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="w-3.5 h-3.5" /></Btn>
      <Btn title="مائل" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="w-3.5 h-3.5" /></Btn>
      <Btn title="تحته خط" active={editor.isActive('underline')} onClick={() => (editor.chain().focus() as any).toggleUnderline().run()}><UnderlineIcon className="w-3.5 h-3.5" /></Btn>
      <Btn title="يتوسطه خط" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough className="w-3.5 h-3.5" /></Btn>
      <span className="mx-1 h-5 w-px bg-white/15" />
      <Btn title="محاذاة يمين" active={editor.isActive({ textAlign: 'right' })} onClick={() => editor.chain().focus().setTextAlign('right').run()}><AlignRight className="w-3.5 h-3.5" /></Btn>
      <Btn title="محاذاة وسط" active={editor.isActive({ textAlign: 'center' })} onClick={() => editor.chain().focus().setTextAlign('center').run()}><AlignCenter className="w-3.5 h-3.5" /></Btn>
      <Btn title="محاذاة شمال" active={editor.isActive({ textAlign: 'left' })} onClick={() => editor.chain().focus().setTextAlign('left').run()}><AlignLeft className="w-3.5 h-3.5" /></Btn>
      <Btn title="ضبط" active={editor.isActive({ textAlign: 'justify' })} onClick={() => editor.chain().focus().setTextAlign('justify').run()}><AlignJustify className="w-3.5 h-3.5" /></Btn>
      <span className="mx-1 h-5 w-px bg-white/15" />
      <select
        data-rq-fontsize="1"
        value={FONT_SIZES.includes(currentSize) ? currentSize : '15.5px'}
        onChange={(event) => setSize(event.target.value)}
        title="حجم الخط"
        className="rounded-md border border-[color:var(--app-border)] bg-slate-900/70 px-1 py-1 text-[11px] text-slate-100"
      >
        {FONT_SIZES.map((size) => (
          <option key={size} value={size}>{size.replace('px', '')}</option>
        ))}
      </select>
      <Btn title="قايمة نقط" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List className="w-3.5 h-3.5" /></Btn>
      <Btn title="قايمة أرقام" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered className="w-3.5 h-3.5" /></Btn>
      <Btn title="جدول" onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table2 className="w-3.5 h-3.5" /></Btn>
      <Btn title="فاصل صفحة" onClick={() => (editor.chain().focus() as any).setPageBreak().run()}><SeparatorHorizontal className="w-3.5 h-3.5" /></Btn>
      <span className="mx-1 h-5 w-px bg-white/15" />
      <Btn title="تراجع" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()}><Undo2 className="w-3.5 h-3.5" /></Btn>
      <Btn title="تقدم" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()}><Redo2 className="w-3.5 h-3.5" /></Btn>
    </div>
  );
}

export function DocumentSurface({ editor }: { editor: Editor | null }) {
  return <EditorContent editor={editor} />;
}
