/** المحرر المشترك لكل مستند في البرنامج: Tiptap (ProseMirror) بقواعد Word.
 *
 * قرار صاحب المكتب (28 ديسمبر 2026): محرر واحد يندمج في التطبيق كله — قسم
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
  Eraser,
  IndentDecrease,
  IndentIncrease,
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

/** لون النص وتظليفه: نفس أسلوب حجم الخط — صفات على mark الـTextStyle،
 *  فبتتحفظ في الـHTML وبتقراها الطباعة وملف Word زي ما هي. */
const TextStyleExtras = Extension.create({
  name: 'textStyleExtras',
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          color: {
            default: null,
            parseHTML: (element: HTMLElement) => element.style.color || null,
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.color ? { style: `color: ${String(attributes.color)}` } : {},
          },
          backgroundColor: {
            default: null,
            parseHTML: (element: HTMLElement) => element.style.backgroundColor || null,
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.backgroundColor ? { style: `background-color: ${String(attributes.backgroundColor)}` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setTextColor:
        (color: string) =>
        ({ chain }: { chain: () => any }) =>
          chain().setMark('textStyle', { color }).run(),
      setTextBackground:
        (color: string) =>
        ({ chain }: { chain: () => any }) =>
          chain().setMark('textStyle', { backgroundColor: color }).run(),
      unsetTextBackground:
        () =>
        ({ chain }: { chain: () => any }) =>
          chain().setMark('textStyle', { backgroundColor: null }).run(),
    } as any;
  },
});

/** المسافة البادئة وتباعد الأسطر: صفات على الفقرة/العنوان (بدل أوامر
 *  document.execCommand اللي كانت في المحرر القديم). */
const BlockStyle = Extension.create({
  name: 'blockStyle',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element: HTMLElement) => Number(element.getAttribute('data-indent') || 0) || 0,
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.indent ? { 'data-indent': attributes.indent, style: `margin-right: ${Number(attributes.indent) * 24}px` } : {},
          },
          lineHeight: {
            default: null,
            parseHTML: (element: HTMLElement) => element.style.lineHeight || null,
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.lineHeight ? { style: `line-height: ${String(attributes.lineHeight)}` } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setBlockIndent:
        (value: number) =>
        ({ commands }: { commands: any }) =>
          commands.updateAttributes('paragraph', { indent: Math.max(0, Math.min(8, value)) }),
      setBlockLineHeight:
        (value: string) =>
        ({ commands }: { commands: any }) =>
          commands.updateAttributes('paragraph', { lineHeight: value }),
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
      TextStyleExtras,
      BlockStyle,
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
        ? 'border-transparent bg-[color:var(--accent-bg-subtle)] text-[color:var(--accent-text)]'
        : 'border-[color:var(--app-border)] text-[color:var(--app-text)] hover:bg-[color:var(--app-surface)]'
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
    <div className="flex flex-wrap items-center gap-1 text-[color:var(--app-text)]" data-rq-toolbar="1">
      <Btn title="عريض" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="w-3.5 h-3.5" /></Btn>
      <Btn title="مائل" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="w-3.5 h-3.5" /></Btn>
      <Btn title="تحته خط" active={editor.isActive('underline')} onClick={() => (editor.chain().focus() as any).toggleUnderline().run()}><UnderlineIcon className="w-3.5 h-3.5" /></Btn>
      <Btn title="يتوسطه خط" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough className="w-3.5 h-3.5" /></Btn>
      <span className="mx-1 h-5 w-px bg-[color:var(--app-border)]" />
      <Btn title="محاذاة يمين" active={editor.isActive({ textAlign: 'right' })} onClick={() => editor.chain().focus().setTextAlign('right').run()}><AlignRight className="w-3.5 h-3.5" /></Btn>
      <Btn title="محاذاة وسط" active={editor.isActive({ textAlign: 'center' })} onClick={() => editor.chain().focus().setTextAlign('center').run()}><AlignCenter className="w-3.5 h-3.5" /></Btn>
      <Btn title="محاذاة شمال" active={editor.isActive({ textAlign: 'left' })} onClick={() => editor.chain().focus().setTextAlign('left').run()}><AlignLeft className="w-3.5 h-3.5" /></Btn>
      <Btn title="ضبط" active={editor.isActive({ textAlign: 'justify' })} onClick={() => editor.chain().focus().setTextAlign('justify').run()}><AlignJustify className="w-3.5 h-3.5" /></Btn>
      <span className="mx-1 h-5 w-px bg-[color:var(--app-border)]" />
      <select
        data-rq-fontsize="1"
        value={FONT_SIZES.includes(currentSize) ? currentSize : '15.5px'}
        onChange={(event) => setSize(event.target.value)}
        title="حجم الخط"
        className="rounded-md border border-[color:var(--app-border)] bg-[color:var(--app-surface)] px-1 py-1 text-[11px] text-[color:var(--app-text)]"
      >
        {FONT_SIZES.map((size) => (
          <option key={size} value={size}>{size.replace('px', '')}</option>
        ))}
      </select>
      <Btn title="قايمة نقط" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}><List className="w-3.5 h-3.5" /></Btn>
      <Btn title="قايمة أرقام" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered className="w-3.5 h-3.5" /></Btn>
      <Btn title="جدول" onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table2 className="w-3.5 h-3.5" /></Btn>
      <Btn title="فاصل صفحة" onClick={() => (editor.chain().focus() as any).setPageBreak().run()}><SeparatorHorizontal className="w-3.5 h-3.5" /></Btn>
      <label title="لون النص" className="flex items-center justify-center rounded-md border border-[color:var(--app-border)] px-1.5 py-1">
        <span className="me-1 text-[10px] text-[color:var(--app-muted)]">لون</span>
        <input
          type="color"
          data-rq-textcolor="1"
          defaultValue="#111111" // color-gate-allow: لون نص المستند الافتراضي (حبر أسود) — محتوى ورق مش واجهة
          onChange={(event) => (editor.chain().focus() as any).setTextColor(event.target.value).run()}
          className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
        />
      </label>
      <label title="تظليل النص" className="flex items-center justify-center rounded-md border border-[color:var(--app-border)] px-1.5 py-1">
        <span className="me-1 text-[10px] text-[color:var(--app-muted)]">تظليل</span>
        <input
          type="color"
          data-rq-highlight="1"
          defaultValue="#fff59d" // color-gate-allow: تظليل نص المستند الافتراضي (أصفر علامة) — محتوى ورق
          onChange={(event) => (editor.chain().focus() as any).setTextBackground(event.target.value).run()}
          className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
        />
      </label>
      <span className="mx-1 h-5 w-px bg-[color:var(--app-border)]" />
      <Btn title="زيادة المسافة البادئة" onClick={() => (editor.chain().focus() as any).setBlockIndent(Number(editor.getAttributes('paragraph').indent || 0) + 1).run()}>
        <IndentIncrease className="w-3.5 h-3.5" />
      </Btn>
      <Btn title="تقليل المسافة البادئة" onClick={() => (editor.chain().focus() as any).setBlockIndent(Math.max(0, Number(editor.getAttributes('paragraph').indent || 0) - 1)).run()}>
        <IndentDecrease className="w-3.5 h-3.5" />
      </Btn>
      <select
        data-rq-linespacing="1"
        defaultValue="1.75"
        onChange={(event) => (editor.chain().focus() as any).setBlockLineHeight(event.target.value).run()}
        title="تباعد الأسطر"
        className="rounded-md border border-[color:var(--app-border)] bg-[color:var(--app-surface)] px-1 py-1 text-[11px] text-[color:var(--app-text)]"
      >
        {['1', '1.15', '1.5', '1.75', '2'].map((value) => (
          <option key={value} value={value}>{value}</option>
        ))}
      </select>
      <Btn title="إزالة التنسيق" onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
        <Eraser className="w-3.5 h-3.5" />
      </Btn>
      <span className="mx-1 h-5 w-px bg-[color:var(--app-border)]" />
      <Btn title="تراجع" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()}><Undo2 className="w-3.5 h-3.5" /></Btn>
      <Btn title="تقدم" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()}><Redo2 className="w-3.5 h-3.5" /></Btn>
    </div>
  );
}

export function DocumentSurface({ editor }: { editor: Editor | null }) {
  return <EditorContent editor={editor} />;
}
