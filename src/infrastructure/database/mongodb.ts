import mongoose from 'mongoose';
import { getEnv } from '../../config/env.js';
import { getLogger } from '../../core/logger/logger.js';

let listenersRegistered = false;
let connectionPromise: Promise<typeof mongoose> | null = null;

function registerConnectionListeners(): void {
  if (listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  const logger = getLogger();

  mongoose.connection.on('connected', () => {
    logger.info({ dbState: mongoose.connection.readyState }, 'MongoDB connected');
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn({ dbState: mongoose.connection.readyState }, 'MongoDB disconnected');
  });

  mongoose.connection.on('reconnected', () => {
    logger.info({ dbState: mongoose.connection.readyState }, 'MongoDB reconnected');
  });

  mongoose.connection.on('error', (error: unknown) => {
    logger.error(
      { err: error instanceof Error ? { name: error.name, message: error.message } : error },
      'MongoDB connection error',
    );
  });
}

export function applyMongooseGlobalSettings(): void {
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);
  mongoose.set('bufferCommands', false);
}

export async function connectDatabase(maxAttempts = 3): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) {
    return mongoose;
  }
  if (connectionPromise) {
    return connectionPromise;
  }

  const env = getEnv();
  const logger = getLogger();
  applyMongooseGlobalSettings();
  registerConnectionListeners();

  const isProd = env.NODE_ENV === 'production';

  connectionPromise = (async () => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await mongoose.connect(env.MONGODB_URI, {
          maxPoolSize: 10,
          minPoolSize: 0,
          serverSelectionTimeoutMS: 5000,
          connectTimeoutMS: 10000,
          socketTimeoutMS: 30000,
          autoIndex: !isProd,
          autoCreate: !isProd,
        });
      } catch (error) {
        lastError = error;
        logger.warn(
          {
            attempt,
            maxAttempts,
            err: error instanceof Error ? { name: error.name, message: error.message } : error,
          },
          'MongoDB connection attempt failed',
        );
        if (attempt < maxAttempts) {
          const delayMs = Math.min(1000 * 2 ** (attempt - 1), 4000);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
    throw lastError;
  })();

  try {
    return await connectionPromise;
  } finally {
    connectionPromise = null;
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === mongoose.ConnectionStates.disconnected) {
    return;
  }
  await mongoose.disconnect();
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

export async function checkDatabaseReadiness(): Promise<boolean> {
  if (!isDatabaseConnected() || !mongoose.connection.db) {
    return false;
  }
  try {
    await mongoose.connection.db.admin().command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
