import { buildApp } from './app';
import { loadConfig } from './shared/config';
import { scheduleBackups } from './shared/schedule';

process.umask(0o077);

async function main() {
  const config = loadConfig();
  const { app, ctx } = await buildApp({ config });
  if (!(await ctx.sandbox.available())) {
    ctx.logger.warn('Parser sandbox unavailable: attachment text extraction is disabled');
  }
  const stopBackups = scheduleBackups(config, ctx.logger);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      const force = setTimeout(() => process.exit(1), 10_000);
      force.unref();
      stopBackups();
      void app.close().then(() => process.exit(0));
    });
  }
  await app.listen({ host: config.HOST, port: config.PORT });
}

main().catch((error: unknown) => {
  // Startup errors are produced by our own validation and carry no secret values.
  console.error(`Startup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exit(1);
});
