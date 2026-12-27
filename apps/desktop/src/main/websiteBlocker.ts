import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  buildExtensionFiles,
  buildExtensionRules,
  buildShieldPageHtml,
  budgetClosedWebsites,
  budgetStatusForDay,
  getAttentionBudgetDay,
  getAttentionBudgetSettings,
  getBlockingSettings,
  getToolkitSettings,
  hostsHasBlock,
  listBlockingPresets,
  loadBlockingState,
  mergeHostsFile,
  saveBlockingSettings,
  stripHostsBlock,
  toDateKey,
  uniqueWebsites,
  type CollectionName,
  type ExtensionGenerateResult,
  type HostsApplyResult,
  type HostsRemoveResult,
  type LocalStore,
  type WebsiteBlockerStatus,
} from '@superfocus/core';

const execFileAsync = promisify(execFile);

export const WEBSITE_BLOCKER_PORT = 47821;
const EXTENSION_DIR_NAME = 'website-blocker-extension';

export interface WebsiteBlockerDeps {
  store: LocalStore;
  userDataDir: string;
  platform: string;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  hostsFilePath?: string;
  runAdmin?: (command: string, args: string[]) => Promise<void>;
  onStoreChanged?: (collections: CollectionName[]) => void;
}

export class WebsiteBlocker {
  readonly #deps: WebsiteBlockerDeps;
  #server: Server | null = null;
  #port: number | null = null;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(deps: WebsiteBlockerDeps) {
    this.#deps = deps;
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  get extensionDir(): string {
    return join(this.#deps.userDataDir, EXTENSION_DIR_NAME);
  }

  get hostsFilePath(): string {
    if (this.#deps.hostsFilePath) return this.#deps.hostsFilePath;
    const override = this.#deps.env?.SUPERFOCUS_HOSTS_FILE;
    if (override) return override;
    if (this.#deps.platform === 'win32') {
      const root = (this.#deps.env?.SystemRoot ?? 'C:\\Windows').replace(/[\\/]+$/, '');
      return `${root}\\System32\\drivers\\etc\\hosts`;
    }
    return '/etc/hosts';
  }

  #run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(task, task);
    this.#chain = next.catch(() => undefined);
    return next;
  }

  get baseUrl(): string | null {
    return this.#port === null ? null : `http://127.0.0.1:${this.#port}`;
  }

  get port(): number | null {
    return this.#port;
  }

  async start(): Promise<void> {
    if (this.#server) return;
    const server = createServer((request, response) => {
      void this.#handleRequest(request, response);
    });
    this.#server = server;
    try {
      await this.#listen(server, WEBSITE_BLOCKER_PORT);
    } catch {
      try {
        await this.#listen(server, 0);
      } catch (error) {
        this.#server = null;
        server.close();
        throw error;
      }
    }
    const address = server.address();
    this.#port = typeof address === 'object' && address ? address.port : null;
    try {
      await this.generateExtension();
    } catch (error) {
      console.error('[website-blocker] extension generation failed', error);
    }
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    this.#port = null;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  async #listen(server: Server, port: number): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = (): void => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  }

  async #handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        this.#send(response, 405, 'text/plain; charset=utf-8', 'Method not allowed');
        return;
      }
      if (url.pathname === '/blocked-sites.json') {
        const websites = await this.blockedWebsites();
        const base = this.baseUrl ?? 'http://127.0.0.1';
        const payload = {
          websites,
          rules: buildExtensionRules(websites, `${base}/shield`),
          updatedAt: this.#now().toISOString(),
        };
        this.#send(response, 200, 'application/json; charset=utf-8', JSON.stringify(payload));
        return;
      }
      if (url.pathname === '/shield') {
        this.#send(response, 200, 'text/html; charset=utf-8', buildShieldPageHtml(url.searchParams.get('site')));
        return;
      }
      if (url.pathname === '/health') {
        this.#send(response, 200, 'application/json; charset=utf-8', JSON.stringify({ ok: true }));
        return;
      }
      this.#send(response, 404, 'text/plain; charset=utf-8', 'Not found');
    } catch (error) {
      console.error('[website-blocker] request failed', error);
      this.#send(response, 500, 'text/plain; charset=utf-8', 'Internal error');
    }
  }

  #send(response: ServerResponse, status: number, contentType: string, body: string): void {
    response.writeHead(status, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    response.end(body);
  }

  async blockedWebsites(): Promise<string[]> {
    const store = this.#deps.store;
    const now = this.#now();
    const dateKey = toDateKey(now);
    const state = await loadBlockingState(store, now);
    const websites: string[] = [];
    for (const window of state.activeWindows) {
      if (window.mode !== 'block') continue;
      websites.push(...window.websites);
    }
    const toolkit = await getToolkitSettings(store);
    if (toolkit.extensions.attentionBudget) {
      const budgetSettings = await getAttentionBudgetSettings(store);
      const day = await getAttentionBudgetDay(store, dateKey);
      const statuses = budgetStatusForDay(budgetSettings, day, dateKey);
      websites.push(...budgetClosedWebsites(statuses));
    }
    return uniqueWebsites(websites);
  }

  async managedWebsites(): Promise<string[]> {
    const store = this.#deps.store;
    const [presets, budgetSettings, toolkit] = await Promise.all([
      listBlockingPresets(store),
      getAttentionBudgetSettings(store),
      getToolkitSettings(store),
    ]);
    const websites: string[] = [];
    if (toolkit.extensions.distractionBlocking) {
      for (const preset of presets) {
        if (preset.mode !== 'block') continue;
        websites.push(...preset.websites);
      }
    }
    if (toolkit.extensions.attentionBudget) {
      for (const limit of budgetSettings.limits) {
        if (!limit.enabled) continue;
        for (const item of limit.items) {
          if (item.kind === 'website') websites.push(item.urlPattern);
        }
      }
    }
    return uniqueWebsites(websites);
  }

  applyHosts(): Promise<HostsApplyResult> {
    return this.#run(async () => {
      const websites = await this.managedWebsites();
      if (websites.length === 0) {
        await this.#removeHostsOnce();
        return { applied: false, websites, hostsFilePath: this.hostsFilePath };
      }
      const existing = await this.#readHosts();
      const next = mergeHostsFile(existing, websites);
      await this.#writeHosts(next);
      const now = this.#now();
      const current = await getBlockingSettings(this.#deps.store);
      await saveBlockingSettings(this.#deps.store, {
        websiteBlocking: {
          ...current.websiteBlocking,
          hostsApplied: true,
          lastAppliedAt: now.toISOString(),
        },
      });
      this.#deps.onStoreChanged?.(['blockingSettings']);
      return { applied: true, websites, hostsFilePath: this.hostsFilePath };
    });
  }

  removeHosts(): Promise<HostsRemoveResult> {
    return this.#run(() => this.#removeHostsOnce());
  }

  async #removeHostsOnce(): Promise<HostsRemoveResult> {
    const existing = await this.#readHosts();
    const next = stripHostsBlock(existing);
    if (next !== existing) await this.#writeHosts(next);
    const current = await getBlockingSettings(this.#deps.store);
    if (current.websiteBlocking.hostsApplied || current.websiteBlocking.lastAppliedAt !== null) {
      await saveBlockingSettings(this.#deps.store, {
        websiteBlocking: { ...current.websiteBlocking, hostsApplied: false, lastAppliedAt: null },
      });
      this.#deps.onStoreChanged?.(['blockingSettings']);
    }
    return { applied: false, hostsFilePath: this.hostsFilePath };
  }

  async #readHosts(): Promise<string> {
    try {
      return await readFile(this.hostsFilePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
  }

  async #writeHosts(contents: string): Promise<void> {
    const target = this.hostsFilePath;
    const isDefaultHosts = target === '/etc/hosts';
    if (!isDefaultHosts) {
      await writeFile(target, contents, 'utf8');
      return;
    }
    if (this.#deps.platform !== 'darwin') {
      await writeFile(target, contents, 'utf8');
      return;
    }
    const tempPath = join(this.#deps.userDataDir, 'hosts.tmp');
    await mkdir(this.#deps.userDataDir, { recursive: true });
    await writeFile(tempPath, contents, 'utf8');
    const script = `do shell script "cp " & quoted form of ${JSON.stringify(tempPath)} & " " & quoted form of ${JSON.stringify(target)} with administrator privileges`;
    const runAdmin = this.#deps.runAdmin ?? ((command, args) => execFileAsync(command, args).then(() => undefined));
    await runAdmin('osascript', ['-e', script]);
  }

  generateExtension(): Promise<ExtensionGenerateResult> {
    return this.#run(async () => {
      const base = this.baseUrl;
      if (!base) throw new Error('Website blocker server is not running');
      const websites = await this.managedWebsites();
      const files = buildExtensionFiles(websites, `${base}/blocked-sites.json`, `${base}/shield`);
      const dir = this.extensionDir;
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'manifest.json'), files['manifest.json'], 'utf8');
      await writeFile(join(dir, 'background.js'), files['background.js'], 'utf8');
      return { dir, websites };
    });
  }

  async status(): Promise<WebsiteBlockerStatus> {
    await this.#chain;
    const settings = await getBlockingSettings(this.#deps.store);
    let hostsApplied = settings.websiteBlocking.hostsApplied;
    try {
      hostsApplied = hostsHasBlock(await readFile(this.hostsFilePath, 'utf8'));
    } catch {
      // Keep the stored flag when the hosts file cannot be read.
    }
    let extensionGeneratedAt = settings.websiteBlocking.extensionGeneratedAt;
    try {
      const info = await stat(join(this.extensionDir, 'manifest.json'));
      extensionGeneratedAt = info.mtime.toISOString();
    } catch {
      // No generated extension yet.
    }
    return {
      running: this.#server !== null,
      port: this.#port,
      baseUrl: this.baseUrl,
      extensionDir: this.extensionDir,
      hostsFilePath: this.hostsFilePath,
      hostsApplied,
      extensionGeneratedAt,
    };
  }
}
