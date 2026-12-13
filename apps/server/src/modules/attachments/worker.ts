import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { extract, ParseFailure, type ParserKind } from './extract';

interface Job {
  kind: ParserKind | 'probe';
  charset: string | null;
  maxChars: number;
}

/** Reports whether the permission model really denies network and file access. */
async function probe() {
  const network = await new Promise<boolean>((resolve) => {
    try {
      const socket = connect({ host: '127.0.0.1', port: 9 });
      socket.on('connect', () => resolve(false));
      socket.on('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'ERR_ACCESS_DENIED'));
    } catch (error) {
      resolve((error as NodeJS.ErrnoException).code === 'ERR_ACCESS_DENIED');
    }
  });
  let files = false;
  try {
    readFileSync('/etc/hostname');
  } catch (error) {
    files = (error as NodeJS.ErrnoException).code === 'ERR_ACCESS_DENIED';
  }
  return { sandboxed: network && files && Object.keys(process.env).length === 0 };
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const input = Buffer.concat(chunks);
  const split = input.indexOf(10);
  const job = JSON.parse(input.subarray(0, split).toString()) as Job;
  if (job.kind === 'probe') return probe();
  return extract(job.kind, input.subarray(split + 1), job.charset, job.maxChars);
}

// Library warnings must not corrupt the single JSON document on stdout.
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;
console.log = console.warn = console.info = () => undefined;

main().then(
  (result) => write(JSON.stringify({ ok: result }), () => process.exit(0)),
  (error) => write(JSON.stringify({ error: error instanceof ParseFailure ? error.code : 'UNSUPPORTED_FORMAT' }), () => process.exit(0)),
);
