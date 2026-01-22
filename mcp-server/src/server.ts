/**
 * MCP Server with Resources and Prompts
 *
 * Following Block's MCP Playbook:
 * - 4 workflow-oriented tools
 * - References as MCP Resources (not tools!)
 * - Mentor prompt as MCP Prompt
 * - Token budget management
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { Logger } from 'pino';
import * as path from 'path';
import type { Config, FileSystem } from './types/index.js';
import { truncateToTokenBudget } from './types/index.js';
import { McpError, ErrorCode, fileTooLarge, referenceNotFound } from './types/errors.js';
import { NodeFileSystem, FileLockService } from './services/file-system.js';
import { StateManager } from './services/state-manager.js';
import { SpacedRepetitionService } from './services/spaced-repetition.js';
import { getTools, createToolHandlers, getToolHandler, type ToolContext } from './tools.js';

const SERVER_NAME = 'rust-learning-mcp';
const SERVER_VERSION = '3.0.0';
const MAX_RESOURCE_SIZE = 400 * 1024; // 400KB per Block's playbook

export interface ServerDependencies {
  readonly fs: FileSystem;
  readonly config: Config;
  readonly logger: Logger;
}

export interface RustLearningServer {
  readonly server: Server;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createServer(deps: ServerDependencies): RustLearningServer {
  const { fs, config, logger } = deps;

  const lockService = new FileLockService(logger);
  const stateManager = new StateManager(fs, lockService, config, logger);
  const spacedRep = new SpacedRepetitionService(config);

  const toolContext: ToolContext = {
    fs,
    config,
    logger,
    stateManager,
    spacedRep,
  };

  const toolHandlers = createToolHandlers(toolContext, logger);

  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    }
  );

  // === Tools ===

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    logger.debug('Listing tools');
    return { tools: [...getTools()] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    logger.info({ tool: name }, 'Tool called');

    const handler = getToolHandler(toolHandlers, name);
    const result = await handler(args);

    logger.debug({ tool: name, isError: result.isError }, 'Tool completed');
    return result;
  });

  // === Resources (References) ===

  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    logger.debug('Listing resources');

    const resources: Array<{
      uri: string;
      name: string;
      description: string;
      mimeType: string;
    }> = [];

    // Check if references directory exists
    if (!(await fs.exists(config.referencesDir))) {
      return { resources };
    }

    // List reference sources
    const sources = await fs.readdir(config.referencesDir);
    for (const source of sources) {
      const sourcePath = path.join(config.referencesDir, source);
      const stat = await fs.stat(sourcePath);
      if (!stat.isDirectory) continue;

      // List chapters in source
      const chapters = await fs.readdir(sourcePath);
      for (const chapter of chapters) {
        if (!chapter.endsWith('.md')) continue;

        resources.push({
          uri: `rust-learning://references/${source}/${chapter}`,
          name: `${source}/${chapter}`,
          description: `Reference: ${source} - ${chapter.replace('.md', '')}`,
          mimeType: 'text/markdown',
        });
      }
    }

    logger.debug({ count: resources.length }, 'Listed resources');
    return { resources };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;
    logger.info({ uri }, 'Reading resource');

    // Parse URI: rust-learning://references/{source}/{chapter}
    const match = uri.match(/^rust-learning:\/\/references\/([^/]+)\/(.+)$/);
    if (!match) {
      throw new McpError(
        ErrorCode.VALIDATION_ERROR,
        `Invalid resource URI: ${uri}. Expected: rust-learning://references/{source}/{chapter}`
      );
    }

    const [, source, chapter] = match;
    if (!source || !chapter) {
      throw referenceNotFound(source ?? 'unknown', chapter);
    }

    const filePath = path.join(config.referencesDir, source, chapter);

    // Check existence
    if (!(await fs.exists(filePath))) {
      throw referenceNotFound(source, chapter);
    }

    // Check size (Block's playbook: reject >400KB)
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_RESOURCE_SIZE) {
      throw fileTooLarge(filePath, stat.size, MAX_RESOURCE_SIZE);
    }

    const content = await fs.readFile(filePath);
    const truncated = truncateToTokenBudget(content, config.maxOutputTokens);

    logger.debug({ uri, size: content.length }, 'Resource read');

    return {
      contents: [
        {
          uri,
          mimeType: 'text/markdown',
          text: truncated,
        },
      ],
    };
  });

  // === Prompts (Mentor) ===

  server.setRequestHandler(ListPromptsRequestSchema, async () => {
    logger.debug('Listing prompts');

    return {
      prompts: [
        {
          name: 'mentor',
          description:
            'Rust learning mentor prompt. Defines how the AI should guide Rust learning sessions, including pedagogy, commands, and interaction patterns.',
          arguments: [],
        },
      ],
    };
  });

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const { name } = request.params;
    logger.info({ prompt: name }, 'Getting prompt');

    if (name !== 'mentor') {
      throw new McpError(ErrorCode.VALIDATION_ERROR, `Unknown prompt: ${name}`);
    }

    // Check if mentor file exists
    if (!(await fs.exists(config.mentorFile))) {
      return {
        description: 'Rust learning mentor prompt',
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: 'You are a Rust learning mentor. Help the user learn Rust concepts through real codebase analysis. Focus on ownership, borrowing, lifetimes, and idiomatic patterns.',
            },
          },
        ],
      };
    }

    const content = await fs.readFile(config.mentorFile);
    const truncated = truncateToTokenBudget(content, config.maxOutputTokens);

    return {
      description: 'Rust learning mentor prompt - defines session behavior',
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: truncated,
          },
        },
      ],
    };
  });

  return {
    server,

    async start(): Promise<void> {
      logger.info({ name: SERVER_NAME, version: SERVER_VERSION }, 'Starting server');

      const transport = new StdioServerTransport();
      await server.connect(transport);

      logger.info('Server started on stdio');
    },

    async stop(): Promise<void> {
      logger.info('Stopping server');
      await lockService.releaseAll();
      await server.close();
      logger.info('Server stopped');
    },
  };
}

export function createProductionDependencies(config: Config, logger: Logger): ServerDependencies {
  return {
    fs: new NodeFileSystem(logger),
    config,
    logger,
  };
}
