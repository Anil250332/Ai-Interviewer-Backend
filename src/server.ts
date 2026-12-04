import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { TIMEOUTS } from './config/constants.js';
import { getEnv } from './config/env.js';
import { getLogger } from './core/logger/logger.js';
import { connectDatabase, disconnectDatabase } from './infrastructure/database/mongodb.js';

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const logger = getLogger();

  await connectDatabase();

  const app = createApp();

  const server = serve(
    {
      fetch: app.fetch,
      hostname: '0.0.0.0',
      port: env.PORT,
    },
    (info) => {
      logger.info(
        {
          host: info.address,
          port: info.port,
          env: env.NODE_ENV,
          docsEnabled: env.API_DOCS_ENABLED,
        },
        'HTTP server listening',
      );
    },
  );

  let isShuttingDown = false;

  const shutdown = (signal: string) => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    logger.info({ signal }, 'Shutdown signal received, closing server');

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing process exit');
      process.exit(1);
    }, TIMEOUTS.SHUTDOWN_MS);
    forceExitTimer.unref();

    server.close((serverErr) => {
      void (async () => {
        if (serverErr) {
          logger.error(
            { err: { name: serverErr.name, message: serverErr.message } },
            'Error closing HTTP server',
          );
        }

        try {
          await disconnectDatabase();
          logger.info('Graceful shutdown completed');
          clearTimeout(forceExitTimer);
          process.exit(serverErr ? 1 : 0);
        } catch (dbErr) {
          logger.error(
            {
              err:
                dbErr instanceof Error
                  ? { name: dbErr.name, message: dbErr.message }
                  : { message: 'Unknown disconnect error' },
            },
            'Error disconnecting MongoDB during shutdown',
          );
          clearTimeout(forceExitTimer);
          process.exit(1);
        }
      })();
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error(
      {
        err:
          reason instanceof Error
            ? { name: reason.name, message: reason.message }
            : { message: 'Unhandled promise rejection' },
      },
      'Unhandled promise rejection',
    );
  });

  process.on('uncaughtException', (error) => {
    logger.fatal(
      { err: { name: error.name, message: error.message } },
      'Uncaught exception; shutting down',
    );
    shutdown('uncaughtException');
  });
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Fatal startup error';
  console.error(`Backend startup failed: ${message}`);
  process.exit(1);
});
