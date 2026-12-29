(async () => {
  const E = window.__sfE2E;
  const results = { passed: 0, failed: 0, errors: [], logs: [] };
  const dateKeyOf = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let reminderBlockId = '';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const q = (selector, root = document) => root.querySelector(selector);
  const qa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const textOf = (el) => (el ? (el.textContent || '').trim() : '');
  const byText = (selector, text, root = document) =>
    qa(selector, root).find((el) => textOf(el) === text) || null;
  const byTextIncludes = (selector, text, root = document) =>
    qa(selector, root).find((el) => textOf(el).includes(text)) || null;
  const byLabel = (label, root = document) =>
    qa('button, [role="button"], input, select, textarea, [role="switch"], [role="checkbox"]', root).find(
      (el) => el.getAttribute('aria-label') === label,
    ) || null;
  const click = (el, label) => {
    if (!el) throw new Error(`Element not found: ${label || ''}`);
    el.click();
  };
  const setInput = (el, value, label) => {
    if (!el) throw new Error(`Input not found: ${label || ''}`);
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const waitFor = async (label, fn, timeout = 15000, interval = 100) => {
    const started = Date.now();
    let lastError;
    while (Date.now() - started < timeout) {
      try {
        const value = await fn();
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(interval);
    }
    throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
  };
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const debugState = async () => {
    const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SuperfocusNative;
    if (!plugin || !plugin.getDebugState) throw new Error('SuperfocusNative.getDebugState is unavailable');
    return plugin.getDebugState();
  };
  const openTab = async (name) => {
    const nav = await waitFor('primary nav', () => q('nav[aria-label="Primary"]'));
    const button = qa('button', nav).find((el) => textOf(el) === name);
    click(button, `tab ${name}`);
  };
  const waitRegion = (name) => waitFor(`region ${name}`, () => q(`section[aria-label="${name}"]`));
  const waitOverlay = (kind) => waitFor(`overlay ${kind}`, () => q(`[data-testid="overlay-${kind}"]`));
  const waitHidden = (selector, label) => waitFor(`${label} hidden`, () => !q(selector));
  const waitToastGone = () => waitFor('toasts cleared', () => !q('[data-sonner-toast]'), 10000, 150).catch(() => {});
  const step = async (name, fn) => {
    try {
      await fn();
      results.passed += 1;
      await E.log(`PASS ${name}`);
    } catch (error) {
      results.failed += 1;
      const message = `${name}: ${error && error.message ? error.message : String(error)}`;
      results.errors.push(message);
      await E.log(`FAIL ${message}`);
    }
  };

  await step('onboarding shows and enters the companion shell with sample data', async () => {
    await waitFor('onboarding heading', () => byText('h1', 'Make the most of your time.'));
    await E.hostScreenshot('ios-00-onboarding');
    click(byTextIncludes('button', 'Continue with sample data'), 'sample data');
    const nameInput = await waitFor('name input', () => byLabel('Your name'));
    setInput(nameInput, 'iOS Tester', 'name');
    click(byText('button', 'Continue'), 'continue');
    await waitFor('primary nav', () => q('nav[aria-label="Primary"]'));
    await waitRegion('Calendar');
    await E.hostScreenshot('ios-01-calendar');
  });

  await step('dynamic type scale is injected into the web view', async () => {
    const value = await waitFor('text size adjust', () => {
      const raw = document.documentElement.style.webkitTextSizeAdjust;
      return raw && /^\d+%$/.test(raw) ? raw : '';
    });
    assert(Number.parseInt(value, 10) >= 82 && Number.parseInt(value, 10) <= 200, `Unexpected text scale ${value}`);
    await E.log(`text size adjust: ${value}`);
  });

  await step('calendar switches between Day, 3 Days, Week and Month', async () => {
    for (const view of ['3 Days', 'Week', 'Month', 'Day']) {
      click(byLabel('Calendar view'), 'calendar view');
      const option = await waitFor(`view option ${view}`, () => byText('[role="menuitemradio"]', view));
      click(option, view);
      await waitFor(`view label ${view}`, () => {
        const button = byLabel('Calendar view');
        return button && textOf(button).includes(view);
      });
    }
    await waitRegion('Calendar');
    await E.hostScreenshot('ios-02-calendar-day');
  });

  await step('tasks tab lists tasks and opens task detail', async () => {
    await openTab('Tasks');
    await waitRegion('My tasks');
    await E.hostScreenshot('ios-03-tasks');
    const taskButton = await waitFor('task row', () => {
      const lists = qa('ul[aria-label^="Tasks for"]');
      for (const list of lists) {
        const button = qa('button', list).find((el) => !el.getAttribute('aria-label'));
        if (button) return button;
      }
      return null;
    });
    click(taskButton, 'task row');
    const sheet = await waitFor('task detail', () => q('[data-testid="task-detail-sheet"]'));
    assert(q('[aria-label="Task title"]', sheet), 'Task title input missing');
    click(byLabel('Close', sheet), 'close task detail');
    await waitHidden('[data-testid="task-detail-sheet"]', 'task detail');
  });

  await step('coach chat answers locally', async () => {
    await openTab('Coach');
    await waitRegion('Coach');
    await waitToastGone();
    await E.hostScreenshot('ios-04-coach');
    click(byText('button', "How's my week going?"), 'coach suggestion');
    const conversation = await waitFor('conversation', () => q('ul[aria-label="Conversation"]'));
    await waitFor('coach reply', () => textOf(conversation).includes('this week'));
    await E.hostScreenshot('ios-05-coach-chat');
  });

  await step('journal saves a new entry', async () => {
    await openTab('Journal');
    await waitRegion('Journal');
    await E.hostScreenshot('ios-06-journal');
    click(byLabel('New journal entry'), 'new journal entry');
    const composer = await waitFor('journal composer', () => q('[data-testid="journal-composer"]'));
    setInput(byLabel('Journal entry body', composer), 'iOS E2E journal note', 'journal body');
    click(byText('button', 'Save entry', composer), 'save entry');
    await waitHidden('[data-testid="journal-composer"]', 'journal composer');
    await waitFor('journal entry visible', () => byTextIncludes('*', 'iOS E2E journal note'));
  });

  await step('stats shows metrics and switches periods', async () => {
    await openTab('Stats');
    await waitRegion('Stats');
    await waitToastGone();
    await E.hostScreenshot('ios-07-stats');
    for (const period of ['Week', 'Month', 'Season', 'Today']) {
      const button = await waitFor(`stats period ${period}`, () => byText('button', period));
      click(button, `stats ${period}`);
      await sleep(120);
    }
  });

  await step('settings: appearance, quiet hours, privacy, widgets and export', async () => {
    click(byLabel('Open settings'), 'open settings');
    const settings = await waitOverlay('settings');
    assert(textOf(settings).includes('iPhone or iPad home screen'), 'iOS widget copy missing');
    assert(textOf(settings).includes('local-first iPhone and iPad companion'), 'iOS about copy missing');
    click(byText('button', 'Dark', settings), 'dark');
    await waitFor('dark class', () => document.documentElement.classList.contains('dark'));
    await E.hostScreenshot('ios-08-settings-dark');
    click(byText('button', 'Light', settings), 'light');
    await waitFor('light class', () => !document.documentElement.classList.contains('dark'));
    click(byText('button', 'System', settings), 'system');
    await E.hostAppearance(true);
    await waitFor('system dark follows OS', () => document.documentElement.classList.contains('dark'));
    await E.hostAppearance(false);
    await waitFor('system light follows OS', () => !document.documentElement.classList.contains('dark'));

    click(byLabel('Quiet hours', settings), 'quiet hours');
    const start = await waitFor('quiet start', () => byLabel('Quiet hours start', settings));
    const end = byLabel('Quiet hours end', settings);
    assert(start && end, 'quiet hours inputs missing');
    setInput(start, '08:00', 'quiet start');
    setInput(end, '10:00', 'quiet end');
    await waitFor('quiet hours saved', () => {
      const raw = localStorage.getItem('superfocus-clone:store:v1');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      const notifications = parsed.collections.mobileSettings.mobile.notifications;
      return (
        notifications.quietHours.enabled === true &&
        notifications.quietHours.startMinutes === 480 &&
        notifications.quietHours.endMinutes === 600 &&
        notifications.hideDetails === true
      );
    });
    await waitFor('reminders hide details', async () => {
      const state = await debugState();
      return state.hideDetails === true;
    });

    click(byLabel('Home-screen widgets', settings), 'widgets off');
    await waitFor('widgets disabled', async () => (await debugState()).widgetEnabled === false);
    click(byLabel('Home-screen widgets', settings), 'widgets on');
    await waitFor('widgets enabled', async () => (await debugState()).widgetEnabled === true);

    click(byText('button', 'Export JSON', settings), 'export');
    await waitFor('export file written', async () => {
      const state = await debugState();
      return (state.exportFiles || []).some((name) => name.startsWith('superfocus-data-'));
    });
    await waitToastGone();
    await E.hostScreenshot('ios-09-settings');
  });

  await step('app blocking uses the iOS Screen Time flow', async () => {
    const settings = await waitOverlay('settings');
    click(byTextIncludes('button', 'App blocking', settings), 'app blocking');
    const blocking = await waitOverlay('blocking');
    assert(textOf(blocking).includes('Screen Time access'), 'Screen Time access row missing');
    assert(qa('[role="checkbox"]', blocking).length === 0, 'iOS blocking must not list Android packages');
    const state = await debugState();
    await E.log(`screen time available=${state.screenTimeAvailable} authorized=${state.screenTimeAuthorized}`);
    if (state.screenTimeAvailable) {
      click(byLabel('Allow Screen Time access', blocking), 'allow screen time');
      const disclosure = await waitFor('screen time disclosure', () => q('[data-testid="screen-time-disclosure"]'));
      assert(textOf(disclosure).includes('Family Controls'), 'Family Controls disclosure copy missing');
      click(byText('button', 'Not now', disclosure), 'not now');
      await waitHidden('[data-testid="screen-time-disclosure"]', 'screen time disclosure');
    } else {
      assert(textOf(blocking).includes('Family Controls entitlement'), 'entitlement explanation missing');
      assert(byText('button', 'Choose apps with Screen Time', blocking).disabled, 'picker button should be disabled');
    }
    click(byLabel('Block distracting apps during focus', blocking), 'blocking toggle');
    await waitFor('blocking config synced', async () => {
      const current = await debugState();
      return current.blockingConfig && current.blockingConfig.enabled === true;
    });
    click(byText('button', 'Allow only selected apps', blocking), 'allow mode');
    await waitFor('blocking mode allow synced', async () => {
      const current = await debugState();
      return current.blockingConfig && current.blockingConfig.mode === 'allow';
    });
    click(byText('button', 'Block selected apps', blocking), 'block mode');
    await waitFor('blocking mode block synced', async () => {
      const current = await debugState();
      return current.blockingConfig && current.blockingConfig.mode === 'block';
    });
    await E.hostScreenshot('ios-10-blocking');
    click(byLabel('Back', blocking), 'blocking back');
    const settingsAgain = await waitOverlay('settings');
    click(byLabel('Close settings', settingsAgain), 'close settings');
    await waitHidden('[data-testid="overlay-settings"]', 'settings');
  });

  await step('quick add parses plain language and adds a task', async () => {
    await openTab('Calendar');
    await waitRegion('Calendar');
    click(byLabel('Quick add'), 'quick add');
    const sheet = await waitFor('quick add sheet', () => q('[data-testid="quick-add-sheet"]'));
    setInput(byLabel('Task title', sheet), 'iOS E2E task today 2pm for 1h #Inbox', 'task title');
    const chips = await waitFor('parsed chips', () => q('[data-testid="parsed-task-chips"]', sheet));
    const chipText = textOf(chips);
    assert(chipText.includes('iOS E2E task'), `Parsed title missing: ${chipText}`);
    assert(chipText.includes('1h'), `Parsed duration missing: ${chipText}`);
    assert(chipText.includes('Inbox'), `Parsed goal missing: ${chipText}`);
    await E.hostScreenshot('ios-11-quick-add');
    click(byText('button', 'Add task', sheet), 'add task');
    await waitHidden('[data-testid="quick-add-sheet"]', 'quick add');
    await waitFor('new task visible', () => byText('button', 'iOS E2E task'));

    click(byLabel('Quick add'), 'quick add block');
    const blockSheet = await waitFor('quick add sheet', () => q('[data-testid="quick-add-sheet"]'));
    click(byText('button', 'Block', blockSheet), 'block mode');
    const blockTitle = await waitFor('block title input', () => byLabel('Block title', blockSheet));
    setInput(blockTitle, 'Reminder E2E', 'block title');
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    setInput(byLabel('Block date', blockSheet), dateKeyOf(tomorrow), 'block date');
    setInput(byLabel('Block start', blockSheet), '09:00', 'block start');
    await E.hostScreenshot('ios-11b-quick-add-block');
    click(byText('button', 'Add block', blockSheet), 'add block');
    await waitHidden('[data-testid="quick-add-sheet"]', 'quick add');
    reminderBlockId = await waitFor('reminder block saved', () => {
      const raw = localStorage.getItem('superfocus-clone:store:v1');
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      const blocks = Object.values(parsed.collections.blocks || {});
      const match = blocks.find((block) => block.title === 'Reminder E2E');
      return match ? match.id : '';
    });
  });

  await step('quiet hours skip the reminder until they are turned off', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowKey = dateKeyOf(tomorrow);
    const expectedReminderId = `sf-reminder-${reminderBlockId}:${tomorrowKey}`;
    await waitFor('quiet hours skip the 09:00 reminder', async () => {
      const state = await debugState();
      const list = state.pendingReminders || [];
      return Array.isArray(list) && !list.some((item) => item.id === expectedReminderId);
    });
    click(byLabel('Open settings'), 'open settings for quiet hours');
    const settings = await waitOverlay('settings');
    click(byLabel('Quiet hours', settings), 'quiet hours off');
    await waitFor('quiet hours disabled', () => {
      const raw = localStorage.getItem('superfocus-clone:store:v1');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return parsed.collections.mobileSettings.mobile.notifications.quietHours.enabled === false;
    });
    await waitFor('reminder scheduled outside quiet hours', async () => {
      const state = await debugState();
      const match = (state.pendingReminders || []).find((item) => item.id === expectedReminderId);
      return (
        match &&
        match.title === 'Superfocus' &&
        match.body === 'Starts in 2 minutes. Tap to focus.' &&
        match.level === 'active'
      );
    });
    click(byLabel('Close settings', settings), 'close settings');
    await waitHidden('[data-testid="overlay-settings"]', 'settings');
  });

  await step('swipe-back handler closes quick add', async () => {
    click(byLabel('Quick add'), 'quick add');
    await waitFor('quick add sheet', () => q('[data-testid="quick-add-sheet"]'));
    await window.Capacitor.Plugins.SuperfocusNative.debugBack();
    await waitHidden('[data-testid="quick-add-sheet"]', 'quick add');
  });

  await step('focus session starts, pauses, resumes, completes and drives the Live Activity', async () => {
    const blockButton = await waitFor('lunch block', () => {
      const buttons = qa('button').filter((el) => /^lunch,/i.test(el.getAttribute('aria-label') || ''));
      return buttons[0] || null;
    });
    click(blockButton, 'lunch block');
    const detail = await waitFor('block detail', () => q('[data-testid="block-detail-sheet"]'));
    click(byText('button', 'Start focus', detail), 'start focus');
    const focus = await waitOverlay('focus');
    await waitFor('focus session region', () => q('[aria-label="Focus session"]', focus));
    await waitFor('live activity running', async () => {
      const state = await debugState();
      if (!state.blockingConfig || state.blockingConfig.focusActive !== true) return false;
      if (state.liveActivityStatus !== 'running') return false;
      if (state.liveActivitiesEnabled && state.liveActivityActive !== true) return false;
      return true;
    });
    await waitToastGone();
    await E.hostScreenshot('ios-12-focus');
    click(byText('button', 'Pause', focus), 'pause');
    await waitFor('resume button', () => byText('button', 'Resume', focus));
    await waitFor('live activity paused', async () => {
      const state = await debugState();
      return (
        state.blockingConfig &&
        state.blockingConfig.paused === true &&
        state.liveActivityStatus === 'paused' &&
        state.liveActivityPaused === true
      );
    });
    click(byText('button', 'Resume', focus), 'resume');
    await waitFor('pause button', () => byText('button', 'Pause', focus));
    click(byText('button', 'Complete', focus), 'complete');
    const summary = await waitFor('focus summary', () => q('[role="dialog"][aria-label="Focus session complete"]'));
    await waitToastGone();
    await E.hostScreenshot('ios-13-focus-summary');
    click(byLabel('Close', summary), 'close summary');
    await waitHidden('[role="dialog"][aria-label="Focus session complete"]', 'focus summary');
    await waitFor('live activity ended', async () => {
      const state = await debugState();
      return (
        state.liveActivityActive === false &&
        state.liveActivityStatus === 'idle' &&
        state.blockingConfig &&
        state.blockingConfig.focusActive === false
      );
    });
    click(byLabel('Back', focus), 'focus back');
    await waitHidden('[data-testid="overlay-focus"]', 'focus overlay');
  });

  await step('deep links open stats, quick add and a block; external focus control links are ignored', async () => {
    const openUrl = (url) => window.Capacitor.Plugins.SuperfocusNative.debugOpenUrl({ url });
    await openUrl('superfocus://stats');
    await waitRegion('Stats');
    await openUrl('superfocus://quick-add');
    await waitFor('quick add from deep link', () => q('[data-testid="quick-add-sheet"]'));
    await window.Capacitor.Plugins.SuperfocusNative.debugBack();
    await waitHidden('[data-testid="quick-add-sheet"]', 'quick add');
    await openUrl('superfocus://focus/end');
    await sleep(600);
    const state = await debugState();
    assert(!state.blockingConfig || state.blockingConfig.focusActive === false, 'External focus/end link must be ignored');
    const blockId = await waitFor('seeded block id', () => {
      const raw = localStorage.getItem('superfocus-clone:store:v1');
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      const blocks = Object.values(parsed.collections.blocks || {});
      return blocks.length > 0 ? blocks[0].id : '';
    });
    const today = new Date();
    const dateKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    await openUrl(`superfocus://block/${encodeURIComponent(blockId)}?date=${dateKey}`);
    await waitFor('block detail from deep link', () => q('[data-testid="block-detail-sheet"]'));
    click(byLabel('Close', q('[data-testid="block-detail-sheet"]')), 'close block detail');
    await waitHidden('[data-testid="block-detail-sheet"]', 'block detail');
  });

  await step('shared text and image open brain dump with drafts', async () => {
    await E.hostShare({
      text: 'Shared from iOS\nCall Mom on Sunday\nBrand guidelines tomorrow 2h',
      image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    });
    const braindump = await waitOverlay('braindump');
    await waitFor('shared text', () => {
      const input = byLabel('Brain dump text', braindump);
      return input && input.value.includes('Shared from iOS');
    });
    await waitFor('shared image preview', () => q('img[alt="Shared image"]', braindump));
    await waitFor('no-text image note', () => textOf(braindump).includes('saved with your Journal entry'), 15000);
    const drafts = await waitFor('brain dump drafts', () => q('ul[aria-label="Brain dump drafts"]', braindump));
    await waitFor('three drafts', () => qa('li', drafts).length === 3);
    await waitFor('highlighted date span', () => q('[data-highlight-kind="date"]', braindump));
    assert(byLabel('Draft estimate: None', braindump) || qa('button', drafts).some((el) => (el.getAttribute('aria-label') || '').startsWith('Draft estimate:')), 'Draft chips missing');
    await E.hostScreenshot('ios-14-braindump');
    click(byLabel('Close brain dump', braindump), 'close braindump');
    await waitHidden('[data-testid="overlay-braindump"]', 'braindump');
  });

  await step('OCR reads text from a shared screenshot and drafts stay editable', async () => {
    const image = await new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = 900;
      canvas.height = 260;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 64px -apple-system, Helvetica, Arial, sans-serif';
      ctx.fillText('Call the plumber tomorrow', 30, 100);
      ctx.fillText('for 30m', 30, 200);
      resolve(canvas.toDataURL('image/png'));
    });
    await E.hostShare({ text: '', image });
    const braindump = await waitOverlay('braindump');
    await waitFor('OCR text in brain dump', () => {
      const input = byLabel('Brain dump text', braindump);
      return input && /call the plumber/i.test(input.value) && /tomorrow/i.test(input.value);
    }, 30000);
    const drafts = await waitFor('OCR drafts', () => q('ul[aria-label="Brain dump drafts"]', braindump));
    await waitFor('one OCR draft', () => qa('li', drafts).length === 1);
    await waitFor('OCR highlight date', () => q('[data-highlight-kind="date"]', braindump));
    const estimateChip = await waitFor('OCR estimate chip', () => byLabel('Draft estimate: 30m', braindump) || byLabel('Draft estimate: None', braindump));
    click(estimateChip, 'estimate chip');
    const estimateGroup = await waitFor('estimate editor', () => q('[role="group"][aria-label="Edit draft estimate"]', braindump));
    click(byText('button', '1h', estimateGroup), '1h estimate');
    await waitFor('estimate chip updated', () => byLabel('Draft estimate: 1h', braindump));
    const deadlineChip = await waitFor('OCR deadline chip', () => byLabel('Draft deadline: Tomorrow', braindump) || byLabel('Draft deadline: None', braindump));
    click(deadlineChip, 'deadline chip');
    const deadlineGroup = await waitFor('deadline editor', () => q('[role="group"][aria-label="Edit draft deadline"]', braindump));
    click(byText('button', 'Today', deadlineGroup), 'today deadline');
    await waitFor('deadline chip updated', () => byLabel('Draft deadline: Today', braindump));
    await E.hostScreenshot('ios-15-braindump-ocr');
    click(byLabel('Close brain dump', braindump), 'close braindump');
    await waitHidden('[data-testid="overlay-braindump"]', 'braindump');
  });

  await step('widgets snapshot and private reminders are synced', async () => {
    const state = await debugState();
    await E.log(`pending reminders: ${state.pendingNotifications} titles=${JSON.stringify(state.pendingReminderTitles)}`);
    assert(state.pendingNotifications > 0, 'Expected pending reminder notifications');
    assert(
      state.pendingReminderTitles.every((title) => title === 'Superfocus'),
      `hideDetails should hide block titles: ${JSON.stringify(state.pendingReminderTitles)}`,
    );
    assert(
      state.pendingReminderBodies.every((body) => /Tap to focus\.$/.test(body)),
      `hideDetails body should be generic: ${JSON.stringify(state.pendingReminderBodies)}`,
    );
    assert(state.widgetSnapshot === true, 'Widget snapshot missing');
    assert(state.widgetEnabled === true, 'Widget snapshot should be enabled');
    assert(state.widgetHabitCount >= 1, 'Widget habits missing');
    assert(state.widgetHabitGridDays === 7, 'Widget habit grid should cover 7 days');
  });

  await step('dark appearance screenshot', async () => {
    await openTab('Calendar');
    await waitRegion('Calendar');
    await E.hostAppearance(true);
    await waitFor('dark appearance', () => document.documentElement.classList.contains('dark'));
    await sleep(300);
    await E.hostScreenshot('ios-15-calendar-dark');
    await E.hostAppearance(false);
    await waitFor('light appearance', () => !document.documentElement.classList.contains('dark'));
  });

  await E.log(`RESULT passed=${results.passed} failed=${results.failed}`);
  await E.done(results);
})().catch(async (error) => {
  try {
    await window.__sfE2E.log(`FATAL ${error && error.message ? error.message : String(error)}`);
    await window.__sfE2E.done({
      passed: 0,
      failed: 1,
      errors: [String(error && error.message ? error.message : error)],
      logs: [],
    });
  } catch {
    // Ignore reporting failures.
  }
});
