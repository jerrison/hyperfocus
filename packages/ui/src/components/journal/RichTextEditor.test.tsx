import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RichTextEditor } from './RichTextEditor';

function Harness({
  initial = '',
  onSubmitShortcut,
  onAddPhotos,
}: {
  initial?: string;
  onSubmitShortcut?: () => void;
  onAddPhotos?: (files: File[]) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <div>
      <RichTextEditor
        value={value}
        onChange={setValue}
        label="Journal entry"
        placeholder="What happened?"
        onSubmitShortcut={onSubmitShortcut}
        onAddPhotos={onAddPhotos}
      />
      <output data-testid="value">{value}</output>
    </div>
  );
}

function pasteText(element: Element, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? text : ''),
      files: [],
      items: [],
      types: ['text/plain'],
    },
  });
  element.dispatchEvent(event);
}

function pasteFiles(element: Element, files: File[], text = '') {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? text : ''),
      files,
      items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
      types: text ? ['text/plain', 'Files'] : ['Files'],
    },
  });
  element.dispatchEvent(event);
}

function selectText(element: HTMLElement, text: string) {
  element.focus();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = node.textContent?.indexOf(text) ?? -1;
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + text.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return;
  }
  throw new Error(`Text not found in editor: ${text}`);
}

describe('RichTextEditor', () => {
  it('renders initial markdown as rich text and emits markdown', async () => {
    render(<Harness initial={'**Today** I shipped the journal.'} />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    await waitFor(() => expect(editor.querySelector('strong')?.textContent).toBe('Today'));
    expect(screen.getByTestId('value').textContent).toBe('**Today** I shipped the journal.');
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
    expect(screen.getByText('Type / for blocks')).toBeInTheDocument();
    pasteText(editor, ' More text.');
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('More text.'));
  });

  it('toggles bold and italic on a selection with the toolbar', async () => {
    render(<Harness initial={'Today I shipped the journal.'} />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    await waitFor(() => expect(editor.textContent).toContain('Today'));
    selectText(editor, 'Today');
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('**Today**'));
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    await waitFor(() => expect(screen.getByTestId('value').textContent).toBe('Today I shipped the journal.'));
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'false');

    selectText(editor, 'shipped');
    fireEvent.click(screen.getByRole('button', { name: 'Italic' }));
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('*shipped*'));
  });

  it('applies heading levels and lists from the toolbar', async () => {
    render(<Harness initial={'A heading'} />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    await waitFor(() => expect(editor.textContent).toContain('A heading'));
    editor.focus();

    fireEvent.click(screen.getByRole('button', { name: 'Heading 2' }));
    await waitFor(() => expect(editor.querySelector('h2')?.textContent).toBe('A heading'));
    expect(screen.getByRole('button', { name: 'Heading 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('value').textContent).toBe('## A heading');

    fireEvent.click(screen.getByRole('button', { name: 'Heading 3' }));
    await waitFor(() => expect(editor.querySelector('h3')?.textContent).toBe('A heading'));
    expect(screen.getByTestId('value').textContent).toBe('### A heading');

    fireEvent.click(screen.getByRole('button', { name: 'Heading 1' }));
    await waitFor(() => expect(editor.querySelector('h1')?.textContent).toBe('A heading'));
    expect(screen.getByTestId('value').textContent).toBe('# A heading');

    fireEvent.click(screen.getByRole('button', { name: 'Heading 1' }));
    await waitFor(() => expect(editor.querySelector('p')?.textContent).toBe('A heading'));

    fireEvent.click(screen.getByRole('button', { name: 'Bulleted list' }));
    await waitFor(() => expect(editor.querySelector('ul li')?.textContent).toBe('A heading'));
    expect(screen.getByRole('button', { name: 'Bulleted list' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('value').textContent).toContain('- A heading');

    fireEvent.click(screen.getByRole('button', { name: 'Numbered list' }));
    await waitFor(() => expect(editor.querySelector('ol li')?.textContent).toBe('A heading'));
    expect(screen.getByTestId('value').textContent).toContain('1. A heading');

    fireEvent.click(screen.getByRole('button', { name: 'Task list' }));
    await waitFor(() => expect(editor.querySelector('ul[data-type="taskList"] li')?.textContent).toContain('A heading'));
    expect(screen.getByRole('button', { name: 'Task list' })).toHaveAttribute('aria-pressed', 'true');
    expect(editor.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(screen.getByTestId('value').textContent).toContain('- [ ] A heading');
  });

  it('opens the slash menu and inserts a block from the keyboard', async () => {
    render(<Harness />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    editor.focus();
    pasteText(editor, 'Plan for today /');
    await waitFor(() => expect(screen.getByRole('menu', { name: 'Insert block' })).toBeInTheDocument());
    expect(screen.getByRole('menuitem', { name: 'Heading 1' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Task list' })).toBeInTheDocument();

    fireEvent.keyDown(editor, { key: 'ArrowDown' });
    fireEvent.keyDown(editor, { key: 'Enter' });
    await waitFor(() => expect(editor.querySelector('h2')?.textContent).toBe('Plan for today'));
    expect(screen.queryByRole('menu', { name: 'Insert block' })).not.toBeInTheDocument();
    expect(screen.getByTestId('value').textContent).toBe('## Plan for today');
  });

  it('filters slash menu items by query and inserts with a click', async () => {
    render(<Harness />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    editor.focus();
    pasteText(editor, '/task');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Task list' })).toBeInTheDocument());
    expect(screen.queryByRole('menuitem', { name: 'Heading 1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Task list' }));
    await waitFor(() => expect(editor.querySelector('ul[data-type="taskList"]')).not.toBeNull());
    expect(screen.queryByRole('menu', { name: 'Insert block' })).not.toBeInTheDocument();
  });

  it('escapes markdown punctuation in emitted markdown without HTML-escaping angle brackets', async () => {
    render(<Harness initial={'2 * 3 and [note] and a < b & c'} />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    await waitFor(() => expect(editor.textContent).toContain('2 * 3'));
    pasteText(editor, '!');
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('!'));
    const value = screen.getByTestId('value').textContent ?? '';
    expect(value).toContain('2 \\* 3');
    expect(value).toContain('\\[note\\]');
    expect(value).toContain('a < b');
    expect(value).toContain('&amp; c');
  });

  it('leaves Enter and arrows alone when the slash filter has no matches', async () => {
    render(<Harness />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    editor.focus();
    pasteText(editor, 'Plan /zzz');
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('/zzz'));
    expect(screen.queryByRole('menu', { name: 'Insert block' })).not.toBeInTheDocument();
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    editor.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    fireEvent.keyDown(editor, { key: 'Enter' });
    await waitFor(() => expect(editor.querySelectorAll('p')).toHaveLength(2));
    expect(editor.textContent).toContain('Plan /zzz');
  });

  it('sends pasted and dropped images to the photo handler instead of inserting them inline', async () => {
    const onAddPhotos = vi.fn();
    render(<Harness onAddPhotos={onAddPhotos} />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    await waitFor(() => expect(editor).toBeInTheDocument());
    editor.focus();
    const pasted = new File([new Uint8Array([137, 80, 78, 71])], 'pasted.png', { type: 'image/png' });
    pasteFiles(editor, [pasted]);
    expect(onAddPhotos).toHaveBeenCalledWith([pasted]);

    const mixed = new File([new Uint8Array([137, 80, 78, 71])], 'mixed.png', { type: 'image/png' });
    pasteFiles(editor, [mixed], 'Caption text');
    expect(onAddPhotos).toHaveBeenCalledWith([mixed]);
    await waitFor(() => expect(screen.getByTestId('value').textContent).toContain('Caption text'));

    const dropped = new File([new Uint8Array([137, 80, 78, 71])], 'dropped.png', { type: 'image/png' });
    const originalElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = () => editor;
    try {
      fireEvent.drop(editor, { dataTransfer: { files: [dropped], getData: () => '' } });
    } finally {
      document.elementFromPoint = originalElementFromPoint;
    }
    expect(onAddPhotos).toHaveBeenCalledWith([dropped]);
    expect(screen.getByTestId('value').textContent).toBe('Caption text');
  });

  it('submits with Cmd/Ctrl+Enter', async () => {
    const onSubmitShortcut = vi.fn();
    render(<Harness initial={'Finish the note'} onSubmitShortcut={onSubmitShortcut} />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    await waitFor(() => expect(editor.textContent).toContain('Finish the note'));
    editor.focus();
    fireEvent.keyDown(editor, { key: 'Enter', metaKey: true });
    expect(onSubmitShortcut).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true });
    expect(onSubmitShortcut).toHaveBeenCalledTimes(2);
  });

  it('syncs external value changes into the editor', async () => {
    function SyncHarness() {
      const [value, setValue] = useState('First version');
      return (
        <div>
          <RichTextEditor value={value} onChange={setValue} label="Journal entry" />
          <button type="button" onClick={() => setValue('**Second** version')}>
            Replace
          </button>
          <output data-testid="value">{value}</output>
        </div>
      );
    }
    render(<SyncHarness />);
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    await waitFor(() => expect(editor.textContent).toContain('First version'));
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(editor.querySelector('strong')?.textContent).toBe('Second'));
    expect(screen.getByTestId('value').textContent).toBe('**Second** version');
  });
});
