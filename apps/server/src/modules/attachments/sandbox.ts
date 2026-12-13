import { spawn } from 'node:child_process';
import { AppError } from '../../shared/errors';
import { ConcurrencyGate } from '../../shared/limits';
import type { Extraction, ParserKind } from './extract';

const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const PARALLEL_PARSERS = 2;

export class ParserSandbox {
  private readonly gate = new ConcurrencyGate();
  private ready: Promise<boolean> | undefined;

  constructor(
    private readonly workerPath: string,
    private readonly timeoutMs: number,
  ) {}

  /** Parsers stay disabled unless the sandbox is proven to work on this runtime. */
  available(): Promise<boolean> {
    this.ready ??= this.execute({ kind: 'probe' }, Buffer.alloc(0)).then(
      (result) => (result as { sandboxed?: boolean }).sandboxed === true,
      () => false,
    );
    return this.ready;
  }

  async extract(
    kind: ParserKind,
    data: Buffer,
    charset: string | null,
    maxChars: number,
    signal: AbortSignal,
  ): Promise<Extraction> {
    if (!(await this.available())) {
      throw new AppError('UNSUPPORTED_FORMAT', 'Attachment text extraction is disabled: parser sandbox unavailable');
    }
    const release = this.gate.enter([['parser', PARALLEL_PARSERS]]);
    try {
      return (await this.execute({ kind, charset, maxChars }, data, signal)) as Extraction;
    } finally {
      release();
    }
  }

  private execute(job: object, data: Buffer, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--permission', `--allow-fs-read=${this.workerPath}`, '--max-old-space-size=192', this.workerPath],
        { env: {}, cwd: '/', stdio: ['pipe', 'pipe', 'ignore'] },
      );
      const chunks: Buffer[] = [];
      let size = 0;
      let failure: AppError | undefined;
      const stop = (error: AppError) => {
        failure ??= error;
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => stop(new AppError('UNSUPPORTED_FORMAT', 'The parser timed out')), this.timeoutMs);
      const abort = () => stop(new AppError('IMAP_TIMEOUT', 'The request was cancelled or timed out'));
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_OUTPUT_BYTES) stop(new AppError('ATTACHMENT_TOO_LARGE', 'Parser output is too large'));
        else chunks.push(chunk);
      });
      child.stdin.on('error', () => undefined);
      child.on('error', () => stop(new AppError('UNSUPPORTED_FORMAT', 'The parser could not start')));
      child.on('close', () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (failure) return reject(failure);
        try {
          const reply = JSON.parse(Buffer.concat(chunks).toString()) as { ok?: unknown; error?: 'UNSUPPORTED_FORMAT' | 'ATTACHMENT_TOO_LARGE' };
          if (reply.ok !== undefined) return resolve(reply.ok);
          reject(new AppError(reply.error ?? 'UNSUPPORTED_FORMAT', 'The attachment could not be parsed'));
        } catch {
          reject(new AppError('UNSUPPORTED_FORMAT', 'The attachment could not be parsed'));
        }
      });
      child.stdin.write(`${JSON.stringify(job)}\n`);
      child.stdin.end(data);
    });
  }
}
