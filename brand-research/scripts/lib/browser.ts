/** A thin wrapper over the `agent-browser` CLI: one named session per page, closed by whoever opened it. */

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

export async function exec(
  cmd: string[],
  opts: { stdin?: string; timeout?: number; env?: Record<string, string> } = {},
) {
  const proc = Bun.spawn(cmd, {
    stdin: opts.stdin === undefined ? 'ignore' : new Blob([opts.stdin]),
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, ...opts.env },
  });
  const timer = opts.timeout ? setTimeout(() => proc.kill(), opts.timeout) : undefined;
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (timer) clearTimeout(timer);
  return { ok: code === 0, stdout, stderr } satisfies RunResult;
}

const open = new Set<Session>();

export class Session {
  constructor(
    readonly name: string,
    private readonly timeout = 20_000,
  ) {
    open.add(this);
  }

  run(args: string[], opts: { stdin?: string; timeout?: number } = {}): Promise<RunResult> {
    return exec(['agent-browser', '--session', this.name, ...args], {
      stdin: opts.stdin,
      timeout: opts.timeout ?? this.timeout + 5_000,
      env: { AGENT_BROWSER_DEFAULT_TIMEOUT: String(this.timeout) },
    });
  }

  /** Runs a script in the page and returns its JSON result. Promises are awaited. */
  async eval<T>(script: string): Promise<T> {
    const result = await this.run(['eval', '--stdin', '--json'], { stdin: script });
    let parsed: { success?: boolean; data?: { result?: T }; error?: unknown };
    try {
      parsed = JSON.parse(result.stdout);
    } catch {
      throw new Error(`eval failed: ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
    }
    if (!parsed.success) throw new Error(`eval failed: ${JSON.stringify(parsed.error).slice(0, 300)}`);
    return parsed.data?.result as T;
  }

  async json<T>(args: string[]): Promise<T | undefined> {
    const result = await this.run([...args, '--json']);
    try {
      return (JSON.parse(result.stdout) as { data?: T }).data;
    } catch {
      return undefined;
    }
  }

  async close(): Promise<void> {
    if (!open.delete(this)) return;
    await this.run(['close'], { timeout: 10_000 });
  }
}

/** Closes the sessions this process opened, and only those. */
export async function closeAll(): Promise<void> {
  await Promise.all([...open].map((s) => s.close()));
}

let hooked = false;
export function closeOnExit(): void {
  if (hooked) return;
  hooked = true;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      closeAll().finally(() => process.exit(130));
    });
  }
}

export function runId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
