import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShieldBudgetData, ShieldCommand, ShieldLockData, ShieldWindowData } from '@superfocus/core';
import { ShieldWindow } from './components/windows/ShieldWindow';
import { createTestBridge } from './test/helpers';

const LOCK: ShieldLockData = {
  kind: 'lock',
  window: {
    id: 'protected:b1:2026-12-27:p1',
    kind: 'block',
    mode: 'block',
    presetName: 'Deep work',
    title: 'Deep work block',
    endMs: Date.now() + 25 * 60_000,
  },
  appName: 'Slack',
  appIcon: null,
  holdSeconds: 10,
  unlockState: 'idle',
  error: null,
  theme: 'light',
};

const FOCUS: ShieldLockData = {
  ...LOCK,
  window: { ...LOCK.window, id: 'focus:s1:p1', kind: 'focus', title: 'Deep work', endMs: null },
};

const TOP_THING: ShieldLockData = {
  ...LOCK,
  window: { ...LOCK.window, id: 'top-thing:2026-12-27:p1', kind: 'top-thing', title: 'Write the report', endMs: null },
};

const BUDGET: ShieldBudgetData = {
  kind: 'budget',
  budget: { id: 'limit-1' as ShieldBudgetData['budget']['id'], localDate: '2026-12-27' as ShieldBudgetData['budget']['localDate'], allowedSeconds: 600 },
  appName: 'Slack',
  appIcon: null,
  holdSeconds: 10,
  unlockState: 'idle',
  error: null,
  theme: 'light',
};

function createShieldBridge() {
  let dataCallback: ((data: ShieldWindowData) => void) | undefined;
  const shield = {
    ready: vi.fn(async () => undefined),
    resize: vi.fn(async () => undefined),
    sendCommand: vi.fn(async () => undefined),
    onData: vi.fn((callback: (data: ShieldWindowData) => void) => {
      dataCallback = callback;
      return () => undefined;
    }),
  };
  return { shield, emit: (data: ShieldWindowData) => dataCallback?.(data) };
}

function renderShield(data: ShieldWindowData | null, onCommand?: (command: ShieldCommand) => void) {
  const bridge = createShieldBridge();
  const view = render(
    <ShieldWindow
      bridge={createTestBridge({ shield: bridge.shield })}
      data={data}
      onCommand={onCommand}
    />,
  );
  return { ...view, ...bridge };
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ShieldWindow', () => {
  it('renders nothing until data arrives and subscribes to the bridge', () => {
    const { emit, shield } = renderShield(null);
    expect(screen.getByTestId('shield-window')).toHaveAttribute('data-kind', 'empty');
    expect(shield.ready).toHaveBeenCalled();
    act(() => emit(LOCK));
    expect(screen.getByTestId('shield-window')).toHaveAttribute('data-kind', 'lock');
    expect(screen.getByText('Deep work block')).toBeInTheDocument();
    expect(screen.getByText('Slack')).toBeInTheDocument();
    expect(shield.resize).toHaveBeenCalled();
  });

  it('requires a hold before showing the reason form and unlocks with the reason', () => {
    const onCommand = vi.fn();
    renderShield(LOCK, onCommand);
    const hold = screen.getByTestId('shield-hold-button');
    expect(hold).toHaveAccessibleName('Hold to unlock');
    expect(screen.queryByLabelText('What came up?')).not.toBeInTheDocument();

    fireEvent.pointerDown(hold);
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByTestId('shield-hold-button')).toHaveAccessibleName('Keep holding (6)');
    fireEvent.pointerUp(hold);
    expect(screen.getByTestId('shield-hold-button')).toHaveAccessibleName('Hold to unlock');
    expect(screen.queryByLabelText('What came up?')).not.toBeInTheDocument();

    fireEvent.pointerDown(hold);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    const textarea = screen.getByLabelText('What came up?');
    expect(textarea).toBeInTheDocument();
    const unlock = screen.getByRole('button', { name: /^Unlock$/ });
    expect(unlock).toBeDisabled();

    fireEvent.change(textarea, { target: { value: '  Waiting on a deploy  ' } });
    fireEvent.click(unlock);
    expect(onCommand).toHaveBeenCalledWith({ type: 'unlock', reason: 'Waiting on a deploy' });
  });

  it('offers a five minute unlock and keep locked from the reason form', () => {
    const onCommand = vi.fn();
    renderShield(LOCK, onCommand);
    fireEvent.pointerDown(screen.getByTestId('shield-hold-button'));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock for 5 minutes' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'unlockTimed' });

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep locked' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'dismiss' });
  });

  it('shows the reason form directly when hold-to-unlock is off', () => {
    const onCommand = vi.fn();
    renderShield({ ...LOCK, holdSeconds: null }, onCommand);
    expect(screen.queryByTestId('shield-hold-button')).not.toBeInTheDocument();
    expect(screen.getByLabelText('What came up?')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('What came up?'), { target: { value: 'Quick check' } });
    fireEvent.click(screen.getByRole('button', { name: /^Unlock$/ }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'unlock', reason: 'Quick check' });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock for 5 minutes' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'unlockTimed' });
    fireEvent.click(screen.getByRole('button', { name: 'Keep locked' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'dismiss' });
  });

  it('opens the budget reason form directly when hold-to-unlock is off', () => {
    const onCommand = vi.fn();
    renderShield({ ...BUDGET, holdSeconds: null }, onCommand);
    expect(screen.queryByTestId('shield-hold-button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open for the rest of today' }));
    fireEvent.change(screen.getByLabelText('What came up?'), { target: { value: 'Client call' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open for the rest of today' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'unlockBudgetToday', reason: 'Client call' });
  });

  it('shows the focus lock with pause session instead of hold to unlock', () => {
    const onCommand = vi.fn();
    renderShield(FOCUS, onCommand);
    expect(screen.getByText('Pause or end the session to unlock distractions.')).toBeInTheDocument();
    expect(screen.queryByTestId('shield-hold-button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause session' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'pauseSession' });
    fireEvent.click(screen.getByRole('button', { name: 'Keep locked' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'dismiss' });
  });

  it('shows the Top Thing lock copy', () => {
    renderShield(TOP_THING);
    expect(screen.getByText('Write the report first')).toBeInTheDocument();
    expect(screen.getByText('As agreed with your coach. Slack opens once it’s done.')).toBeInTheDocument();
  });

  it('shows the budget card with five more minutes and rest-of-today unlock', () => {
    const onCommand = vi.fn();
    renderShield(BUDGET, onCommand);
    expect(screen.getByText('You’ve used your 10 minutes on Slack today')).toBeInTheDocument();
    expect(screen.getByText('It opens again tomorrow.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '5 more minutes' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'extendBudget' });

    fireEvent.pointerDown(screen.getByTestId('shield-hold-button'));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    const textarea = screen.getByLabelText('What came up?');
    fireEvent.change(textarea, { target: { value: 'Client call' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open for the rest of today' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'unlockBudgetToday', reason: 'Client call' });

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(onCommand).toHaveBeenCalledWith({ type: 'dismiss' });
  });

  it('shows the offline state with retry, local unlock and keep blocking', () => {
    const onCommand = vi.fn();
    const { rerender, shield } = renderShield(LOCK, onCommand);
    fireEvent.pointerDown(screen.getByTestId('shield-hold-button'));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    fireEvent.change(screen.getByLabelText('What came up?'), { target: { value: 'Urgent' } });
    fireEvent.click(screen.getByRole('button', { name: /^Unlock$/ }));
    expect(onCommand).toHaveBeenLastCalledWith({ type: 'unlock', reason: 'Urgent' });

    rerender(
      <ShieldWindow
        bridge={createTestBridge({ shield })}
        data={{ ...LOCK, unlockState: 'offline' }}
        onCommand={onCommand}
      />,
    );
    expect(screen.getByText('Could not unlock')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onCommand).toHaveBeenLastCalledWith({ type: 'unlock', reason: 'Urgent' });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock anyway' }));
    expect(onCommand).toHaveBeenLastCalledWith({ type: 'unlockLocal' });
    fireEvent.click(screen.getByRole('button', { name: 'Keep blocking' }));
    expect(onCommand).toHaveBeenLastCalledWith({ type: 'dismiss' });
  });

  it('caps the unlock reason at 500 characters', () => {
    renderShield(LOCK, vi.fn());
    fireEvent.pointerDown(screen.getByTestId('shield-hold-button'));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByLabelText('What came up?')).toHaveAttribute('maxlength', '500');
  });

  it('starts at hold to unlock again when the same window is shown fresh', () => {
    const onCommand = vi.fn();
    const { emit } = renderShield(LOCK, onCommand);
    fireEvent.pointerDown(screen.getByTestId('shield-hold-button'));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    fireEvent.change(screen.getByLabelText('What came up?'), { target: { value: 'Urgent' } });
    expect(screen.getByLabelText('What came up?')).toBeInTheDocument();

    act(() => emit({ ...LOCK, unlockState: 'idle' }));
    expect(screen.queryByLabelText('What came up?')).not.toBeInTheDocument();
    expect(screen.getByTestId('shield-hold-button')).toHaveAccessibleName('Hold to unlock');
  });

  it('clears the offline state when the window is shown fresh again', () => {
    const { emit } = renderShield({ ...LOCK, unlockState: 'offline' }, vi.fn());
    expect(screen.getByText('Could not unlock')).toBeInTheDocument();
    act(() => emit({ ...LOCK, unlockState: 'idle' }));
    expect(screen.queryByText('Could not unlock')).not.toBeInTheDocument();
    expect(screen.getByTestId('shield-hold-button')).toBeInTheDocument();
  });

  it('sends commands through the bridge when no handler is given and applies the theme', () => {
    const { shield } = renderShield({ ...LOCK, theme: 'dark' });
    expect(document.documentElement).toHaveClass('dark');
    fireEvent.click(screen.getByRole('button', { name: 'Keep locked' }));
    expect(shield.sendCommand).toHaveBeenCalledWith({ type: 'dismiss' });
  });
});
