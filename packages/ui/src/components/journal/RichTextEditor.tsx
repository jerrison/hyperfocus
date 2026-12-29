import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Text from '@tiptap/extension-text';
import { Markdown } from 'tiptap-markdown';
import { Bold, Heading1, Heading2, Heading3, Italic, List, ListOrdered, ListTodo } from 'lucide-react';
import { cn } from '../../lib/cn';

interface SlashItem {
  id: string;
  label: string;
  description: string;
  icon: typeof Bold;
  run: (editor: Editor) => void;
}

const MarkdownText = Text.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: { text: (text: string, escape?: boolean) => void }, node: { text?: string }) {
          state.text((node.text ?? '').replace(/&/g, '&amp;'));
        },
      },
    };
  },
});

const SLASH_ITEMS: readonly SlashItem[] = [
  {
    id: 'heading1',
    label: 'Heading 1',
    description: 'Large heading',
    icon: Heading1,
    run: (editor) => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  },
  {
    id: 'heading2',
    label: 'Heading 2',
    description: 'Medium heading',
    icon: Heading2,
    run: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    id: 'heading3',
    label: 'Heading 3',
    description: 'Small heading',
    icon: Heading3,
    run: (editor) => editor.chain().focus().toggleHeading({ level: 3 }).run(),
  },
  {
    id: 'bulletList',
    label: 'Bullet list',
    description: 'Unordered list',
    icon: List,
    run: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    id: 'orderedList',
    label: 'Numbered list',
    description: 'Ordered list',
    icon: ListOrdered,
    run: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    id: 'taskList',
    label: 'Task list',
    description: 'Checkbox items',
    icon: ListTodo,
    run: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
];

interface SlashState {
  query: string;
  from: number;
  to: number;
}

function markdownOf(editor: Editor): string {
  const storage = editor.storage as unknown as { markdown?: { getMarkdown?: () => string } };
  return storage.markdown?.getMarkdown?.() ?? '';
}

function slashStateFor(editor: Editor): SlashState | null {
  const { from, empty } = editor.state.selection;
  if (!empty) return null;
  const $from = editor.state.doc.resolve(from);
  if ($from.parent.type.name !== 'paragraph') return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
  const match = /(?:^|\s)\/([\w-]*)$/.exec(before);
  if (!match) return null;
  const query = match[1] ?? '';
  return { query, from: from - query.length - 1, to: from };
}

function imageFilesFrom(list: FileList | null | undefined): File[] {
  if (!list) return [];
  return [...list].filter((file) => file.type.startsWith('image/'));
}

export interface RichTextEditorProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
  autoFocus?: boolean;
  onSubmitShortcut?: () => void;
  onAddPhotos?: (files: File[]) => void;
  className?: string;
}

export function RichTextEditor({
  value,
  onChange,
  label,
  placeholder,
  rows = 4,
  autoFocus = false,
  onSubmitShortcut,
  onAddPhotos,
  className,
}: RichTextEditorProps) {
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashRef = useRef<SlashState | null>(null);
  slashRef.current = slash;
  const slashIndexRef = useRef(slashIndex);
  slashIndexRef.current = slashIndex;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSubmitRef = useRef(onSubmitShortcut);
  onSubmitRef.current = onSubmitShortcut;
  const onAddPhotosRef = useRef(onAddPhotos);
  onAddPhotosRef.current = onAddPhotos;
  const editorRef = useRef<Editor | null>(null);

  const filteredSlashItems = useMemo(() => {
    if (!slash) return [];
    const query = slash.query.toLowerCase();
    if (!query) return [...SLASH_ITEMS];
    return SLASH_ITEMS.filter((item) => item.label.toLowerCase().includes(query) || item.id.toLowerCase().includes(query));
  }, [slash]);
  const filteredSlashRef = useRef(filteredSlashItems);
  filteredSlashRef.current = filteredSlashItems;

  const applySlash = useCallback((item: SlashItem) => {
    const editor = editorRef.current;
    const current = slashRef.current;
    if (!editor || !current) return;
    const docSize = editor.state.doc.content.size;
    const from = Math.max(1, Math.min(current.from, docSize));
    const to = Math.max(from, Math.min(current.to, docSize));
    let start = from;
    if (from > 1) {
      const $from = editor.state.doc.resolve(from);
      if ($from.parentOffset > 0) {
        const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
        if (/\s$/.test(before)) start = from - 1;
      }
    }
    editor.chain().focus().deleteRange({ from: start, to }).run();
    item.run(editor);
    setSlash(null);
    setSlashIndex(0);
  }, []);
  const applySlashRef = useRef(applySlash);
  applySlashRef.current = applySlash;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        blockquote: false,
        text: false,
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: { rel: 'noopener noreferrer' },
        },
      }),
      MarkdownText,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
      Markdown.configure({
        html: false,
        linkify: true,
        breaks: true,
        transformPastedText: true,
        transformCopiedText: true,
      }),
    ],
    content: value,
    editable: true,
    editorProps: {
      attributes: {
        class: 'journal-editor-surface',
        role: 'textbox',
        'aria-label': label,
        'aria-multiline': 'true',
        'data-placeholder': placeholder ?? '',
      },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          onSubmitRef.current?.();
          return true;
        }
        const current = slashRef.current;
        if (!current) return false;
        const items = filteredSlashRef.current;
        if (event.key === 'ArrowDown') {
          if (items.length === 0) return false;
          event.preventDefault();
          setSlashIndex((index) => (index + 1) % items.length);
          return true;
        }
        if (event.key === 'ArrowUp') {
          if (items.length === 0) return false;
          event.preventDefault();
          setSlashIndex((index) => (index - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === 'Enter') {
          if (items.length === 0) return false;
          event.preventDefault();
          const item = items[slashIndexRef.current];
          if (item) applySlashRef.current(item);
          return true;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setSlash(null);
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const text = clipboard.getData('text/plain');
        const files = imageFilesFrom(clipboard.files);
        if (files.length === 0) return false;
        onAddPhotosRef.current?.(files);
        if (text.trim().length > 0) return false;
        event.preventDefault();
        return true;
      },
      handleDrop: (_view, event) => {
        const files = imageFilesFrom(event.dataTransfer?.files);
        if (files.length === 0) return false;
        event.preventDefault();
        onAddPhotosRef.current?.(files);
        return true;
      },
    },
    onUpdate: ({ editor: instance }) => {
      onChangeRef.current(markdownOf(instance));
      const next = slashStateFor(instance);
      setSlash(next);
      if (!next) setSlashIndex(0);
    },
    onSelectionUpdate: ({ editor: instance }) => {
      const next = slashStateFor(instance);
      setSlash((current) => {
        if (next?.query !== current?.query || next?.from !== current?.from) setSlashIndex(0);
        return next;
      });
    },
    onBlur: () => {
      window.setTimeout(() => setSlash(null), 0);
    },
  });
  editorRef.current = editor;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.view.composing) return;
    const current = markdownOf(editor);
    if (typeof value === 'string' && current !== value) {
      editor.commands.setContent(value, { emitUpdate: false });
    }
    // Only sync external value changes; local edits already match the editor state.
  }, [editor, value]);

  useEffect(() => {
    if (!autoFocus || !editor) return;
    const frame = window.requestAnimationFrame(() => {
      if (!editor.isDestroyed) editor.commands.focus('end');
    });
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus, editor]);

  const state = useEditorState({
    editor,
    selector: ({ editor: instance }) => ({
      bold: instance?.isActive('bold') ?? false,
      italic: instance?.isActive('italic') ?? false,
      heading1: instance?.isActive('heading', { level: 1 }) ?? false,
      heading2: instance?.isActive('heading', { level: 2 }) ?? false,
      heading3: instance?.isActive('heading', { level: 3 }) ?? false,
      bulletList: instance?.isActive('bulletList') ?? false,
      orderedList: instance?.isActive('orderedList') ?? false,
      taskList: instance?.isActive('taskList') ?? false,
    }),
  });
  const active = state ?? {
    bold: false,
    italic: false,
    heading1: false,
    heading2: false,
    heading3: false,
    bulletList: false,
    orderedList: false,
    taskList: false,
  };

  const toolbarButtons: {
    key: string;
    label: string;
    icon: typeof Bold;
    isActive: boolean;
    run: (instance: Editor) => void;
    separatorBefore?: boolean;
  }[] = [
    { key: 'bold', label: 'Bold', icon: Bold, isActive: active.bold, run: (instance) => instance.chain().focus().toggleBold().run() },
    { key: 'italic', label: 'Italic', icon: Italic, isActive: active.italic, run: (instance) => instance.chain().focus().toggleItalic().run() },
    {
      key: 'heading1',
      label: 'Heading 1',
      icon: Heading1,
      isActive: active.heading1,
      run: (instance) => instance.chain().focus().toggleHeading({ level: 1 }).run(),
      separatorBefore: true,
    },
    { key: 'heading2', label: 'Heading 2', icon: Heading2, isActive: active.heading2, run: (instance) => instance.chain().focus().toggleHeading({ level: 2 }).run() },
    { key: 'heading3', label: 'Heading 3', icon: Heading3, isActive: active.heading3, run: (instance) => instance.chain().focus().toggleHeading({ level: 3 }).run() },
    {
      key: 'bulletList',
      label: 'Bulleted list',
      icon: List,
      isActive: active.bulletList,
      run: (instance) => instance.chain().focus().toggleBulletList().run(),
      separatorBefore: true,
    },
    { key: 'orderedList', label: 'Numbered list', icon: ListOrdered, isActive: active.orderedList, run: (instance) => instance.chain().focus().toggleOrderedList().run() },
    { key: 'taskList', label: 'Task list', icon: ListTodo, isActive: active.taskList, run: (instance) => instance.chain().focus().toggleTaskList().run() },
  ];

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-surface-1 px-1 py-1"
      >
        {toolbarButtons.map(({ key, label: buttonLabel, icon: IconComponent, isActive, run, separatorBefore }) => (
          <span key={key} className="inline-flex items-center">
            {separatorBefore ? <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" /> : null}
            <button
              type="button"
              aria-label={buttonLabel}
              aria-pressed={isActive}
              title={buttonLabel}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => editor && run(editor)}
              className={cn(
                'flex size-7 items-center justify-center rounded-md transition-colors hover:bg-hover hover:text-foreground',
                isActive ? 'bg-selected text-foreground' : 'text-muted-foreground',
              )}
            >
              <IconComponent className="size-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        <span className="ml-1 text-caption text-muted-foreground">Type / for blocks</span>
      </div>
      <div className="relative">
        <EditorContent
          editor={editor}
          className={cn(
            'journal-editor rounded-lg border border-border bg-card text-body text-foreground',
            'focus-within:border-focus',
          )}
          style={{ ['--journal-editor-min-height' as string]: `${Math.max(rows, 2) * 1.6}rem` }}
        />
        {slash && filteredSlashItems.length > 0 ? (
          <div
            role="menu"
            aria-label="Insert block"
            className="absolute left-2 top-2 z-30 flex w-56 flex-col gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-lg"
          >
            {filteredSlashItems.map((item, index) => {
              const IconComponent = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  aria-label={item.label}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setSlashIndex(index)}
                  onClick={() => applySlash(item)}
                  className={cn(
                    'flex items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors',
                    index === slashIndex ? 'bg-hover' : 'hover:bg-hover',
                  )}
                >
                  <IconComponent className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body text-foreground">{item.label}</span>
                    <span className="text-caption text-muted-foreground">{item.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
