#!/usr/bin/env node

/**
 * Rust Learning MCP Server v3.0.0
 *
 * Architecture following Block's MCP Playbook:
 * - 4 workflow-oriented tools (not CRUD)
 * - References as MCP Resources
 * - Mentor prompt as MCP Prompt
 * - Token budget management on all outputs
 */

import * as path from 'path';
import * as os from 'os';
import pino from 'pino';
import type { Config } from './types/index.js';
import { createServer, createProductionDependencies } from './server.js';

function loadConfig(): Config {
  const rustLearningDir = process.env['RUST_LEARNING_DIR'] ?? path.join(os.homedir(), 'rust-learning');

  return {
    rustLearningDir,
    stateFile: path.join(rustLearningDir, 'state.json'),
    mentorFile: path.join(rustLearningDir, 'MENTOR.md'),
    referencesDir: path.join(rustLearningDir, 'references'),
    sessionsDir: path.join(rustLearningDir, 'sessions'),
    maxIntervalDays: parseInt(process.env['MAX_INTERVAL_DAYS'] ?? '30', 10),
    maxOutputTokens: parseInt(process.env['MAX_OUTPUT_TOKENS'] ?? '8000', 10),
  };
}

function createLogger(): pino.Logger {
  const level = process.env['LOG_LEVEL'] ?? 'info';

  return pino(
    {
      level,
      transport:
        process.env['NODE_ENV'] === 'development'
          ? { target: 'pino-pretty', options: { destination: 2, colorize: true } }
          : undefined,
    },
    pino.destination(2)
  );
}

async function main(): Promise<void> {
  const logger = createLogger();
  const config = loadConfig();

  logger.info({ config }, 'Loaded configuration');

  const deps = createProductionDependencies(config, logger);
  const server = createServer(deps);

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'Received shutdown signal');
    await server.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('uncaughtException', (error) => {
    logger.fatal({ error }, 'Uncaught exception');
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    logger.fatal({ reason }, 'Unhandled rejection');
    process.exit(1);
  });

  try {
    await server.start();
  } catch (error) {
    logger.fatal({ error }, 'Failed to start server');
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
