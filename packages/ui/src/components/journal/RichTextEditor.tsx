import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Bold, Heading2, Italic, List, ListOrdered, Underline } from 'lucide-react';
import { cn } from '../../lib/cn';

export type RichTextFormat = 'bold' | 'italic' | 'underline' | 'bullet' | 'numbered' | 'heading';

function wrapSelection(value: string, start: number, end: number, before: string, after: string, placeholder: string): { value: string; start: number; end: number } {
  const selected = value.slice(start, end);
  const inner = selected.length > 0 ? selected : placeholder;
  const next = `${value.slice(0, start)}${before}${inner}${after}${value.slice(end)}`;
  return { value: next, start: start + before.length, end: start + before.length + inner.length };
}

function prefixLines(value: string, start: number, end: number, prefix: (index: number) => string): { value: string; start: number; end: number } {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const lineEndIndex = value.indexOf('\n', end);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const prefixed = lines.map((line, index) => `${prefix(index)}${line}`).join('\n');
  const next = `${value.slice(0, lineStart)}${prefixed}${value.slice(lineEnd)}`;
  return { value: next, start: lineStart, end: lineStart + prefixed.length };
}

export function applyRichTextFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  format: RichTextFormat,
): { value: string; start: number; end: number } {
  switch (format) {
    case 'bold':
      return wrapSelection(value, selectionStart, selectionEnd, '**', '**', 'bold text');
    case 'italic':
      return wrapSelection(value, selectionStart, selectionEnd, '*', '*', 'italic text');
    case 'underline':
      return wrapSelection(value, selectionStart, selectionEnd, '__', '__', 'underlined text');
    case 'bullet':
      return prefixLines(value, selectionStart, selectionEnd, () => '- ');
    case 'numbered':
      return prefixLines(value, selectionStart, selectionEnd, (index) => `${index + 1}. `);
    case 'heading':
      return prefixLines(value, selectionStart, selectionEnd, () => '## ');
  }
}

const FORMAT_BUTTONS: readonly { format: RichTextFormat; label: string; icon: typeof Bold }[] = [
  { format: 'bold', label: 'Bold', icon: Bold },
  { format: 'italic', label: 'Italic', icon: Italic },
  { format: 'underline', label: 'Underline', icon: Underline },
  { format: 'bullet', label: 'Bullet list', icon: List },
  { format: 'numbered', label: 'Numbered list', icon: ListOrdered },
  { format: 'heading', label: 'Heading', icon: Heading2 },
];

export interface RichTextEditorProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
  autoFocus?: boolean;
  onSubmitShortcut?: () => void;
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
  className,
}: RichTextEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const apply = (format: RichTextFormat) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? value.length;
    const next = applyRichTextFormat(value, start, end, format);
    onChange(next.value);
    if (textarea) {
      requestAnimationFrame(() => {
        textarea.focus();
        textarea.setSelectionRange(next.start, next.end);
      });
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onSubmitShortcut) {
      event.preventDefault();
      onSubmitShortcut();
    }
  };

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5">
        {FORMAT_BUTTONS.map(({ format, label, icon: IconComponent }) => (
          <button
            key={format}
            type="button"
            aria-label={label}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => apply(format)}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            <IconComponent className="size-3.5" aria-hidden="true" />
          </button>
        ))}
        <span className="ml-1 text-caption text-muted-foreground">Markdown formatting</span>
      </div>
      <textarea
        ref={textareaRef}
        aria-label={label}
        value={value}
        rows={rows}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
      />
    </div>
  );
}
