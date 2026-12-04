import { getEnv } from '../src/config/env.js';
import { getLogger } from '../src/core/logger/logger.js';
import { connectDatabase, disconnectDatabase } from '../src/infrastructure/database/mongodb.js';
import { SessionModel } from '../src/modules/session/session.model.js';
import { UserModel } from '../src/modules/user/user.model.js';

async function createIndexes(): Promise<void> {
  getEnv();
  const logger = getLogger();

  await connectDatabase();

  try {
    await Promise.all([UserModel.createIndexes(), SessionModel.createIndexes()]);
    const [userIndexes, sessionIndexes] = await Promise.all([
      UserModel.listIndexes() as Promise<Array<Record<string, unknown>>>,
      SessionModel.listIndexes() as Promise<Array<Record<string, unknown>>>,
    ]);

    const getIndexNames = (indexes: Array<Record<string, unknown>>) =>
      indexes.map((idx) => (typeof idx.name === 'string' ? idx.name : 'unnamed'));

    logger.info(
      {
        userIndexes: getIndexNames(userIndexes),
        sessionIndexes: getIndexNames(sessionIndexes),
      },
      'MongoDB indexes created and verified without dropping existing indexes',
    );
  } finally {
    await disconnectDatabase();
  }
}

createIndexes().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown error';
  console.error(`Failed to create MongoDB indexes: ${message}`);
  process.exit(1);
});
