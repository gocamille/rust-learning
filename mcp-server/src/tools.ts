/**
 * Workflow-Oriented Tools
 *
 * Following Block's MCP Playbook:
 * - 4 workflow tools (not 12 CRUD operations)
 * - Clear read vs write separation
 * - Token budget management
 * - Tool annotations for permissions
 *
 * Tools:
 * 1. start_session (read-only) - Get context to begin learning
 * 2. record_review (write) - Record any type of review
 * 3. log_learning (write) - End session, optionally create flashcards
 * 4. query (read-only) - Paginated state queries
 */

import type { Logger } from 'pino';
import { ZodError } from 'zod';
import * as path from 'path';
import {
  RecordReviewInputSchema,
  LogLearningInputSchema,
  QueryInputSchema,
  type RecordReviewInput,
  type LogLearningInput,
  type QueryInput,
} from './schemas/index.js';
import type {
  Config,
  FileSystem,
  LearningState,
  Concept,
  Flashcard,
  FlashcardEaseType,
} from './types/index.js';
import {
  conceptId,
  flashcardId,
  generateFlashcardId,
  today,
  slugify,
  Mastery,
  FlashcardEase,
  truncateToTokenBudget,
  estimateTokens,
} from './types/index.js';
import {
  McpError,
  ErrorCode,
  validationError,
  conceptNotFound,
  flashcardNotFound,
  fileTooLarge,
} from './types/errors.js';
import { StateManager } from './services/state-manager.js';
import { SpacedRepetitionService } from './services/spaced-repetition.js';

// === Tool Context ===

export interface ToolContext {
  readonly fs: FileSystem;
  readonly config: Config;
  readonly logger: Logger;
  readonly stateManager: StateManager;
  readonly spacedRep: SpacedRepetitionService;
}

// === MCP Types ===

interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

interface McpTool {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  annotations?: ToolAnnotations;
}

interface McpToolResponse {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
  [key: string]: unknown;
}

type ToolHandler = (args: unknown, ctx: ToolContext) => Promise<McpToolResponse>;

export interface ToolDefinition {
  tool: McpTool;
  handler: ToolHandler;
}

// === Response Helpers ===

function success<T>(data: T, ctx: ToolContext): McpToolResponse {
  const json = JSON.stringify(data, null, 2);
  const truncated = truncateToTokenBudget(json, ctx.config.maxOutputTokens);
  return { content: [{ type: 'text', text: truncated }] };
}

function error(err: McpError): McpToolResponse {
  return {
    content: [{ type: 'text', text: JSON.stringify(err.toJSON(), null, 2) }],
    isError: true,
  };
}

function validate<T>(schema: { parse: (v: unknown) => T }, input: unknown, logger: Logger): T {
  try {
    return schema.parse(input);
  } catch (err) {
    if (err instanceof ZodError) {
      const messages = err.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ');
      logger.warn({ errors: err.errors }, 'Validation failed');
      throw validationError(`Invalid input: ${messages}`, { errors: err.errors });
    }
    throw err;
  }
}

// === Tool 1: start_session (read-only) ===

const startSessionTool: McpTool = {
  name: 'start_session',
  description: `Initialize a Rust learning session. Returns:
- Summary of progress (concepts by mastery level, total flashcards)
- Due reviews (concepts and flashcards needing review today)
- Recent session log (last 5 entries)

Use this at the start of any learning conversation to understand current state.
For detailed data, use the 'query' tool with pagination.`,
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
  annotations: {
    title: 'Start Learning Session',
    readOnlyHint: true,
    idempotentHint: true,
  },
};

async function handleStartSession(_args: unknown, ctx: ToolContext): Promise<McpToolResponse> {
  const { stateManager, spacedRep, logger } = ctx;

  logger.info('Starting session');
  const state = await stateManager.loadState();
  const dueReviews = spacedRep.getDueReviews(state);

  // Return focused summary, not full state
  const response = {
    summary: {
      totalConcepts: state.concepts.length,
      conceptsByMastery: {
        notStarted: state.concepts.filter((c) => c.mastery === Mastery.NOT_STARTED).length,
        exposed: state.concepts.filter((c) => c.mastery === Mastery.EXPOSED).length,
        internalized: state.concepts.filter((c) => c.mastery === Mastery.INTERNALIZED).length,
      },
      totalFlashcards: state.flashcards.length,
      totalCodebases: state.codebasesStudied.length,
    },
    dueReviews: {
      count: dueReviews.concepts.length + dueReviews.flashcards.length,
      concepts: dueReviews.concepts.slice(0, 10).map((c) => ({
        id: c.id,
        name: c.name,
        mastery: c.mastery,
      })),
      flashcards: dueReviews.flashcards.slice(0, 10).map((f) => ({
        id: f.id,
        question: f.question.slice(0, 100),
      })),
    },
    recentSessions: state.sessionLog.slice(0, 5),
    hint:
      dueReviews.concepts.length + dueReviews.flashcards.length > 0
        ? 'You have reviews due. Consider reviewing before learning new material.'
        : 'No reviews due. Ready to learn something new!',
  };

  logger.info({ reviewsDue: response.dueReviews.count }, 'Session started');
  return success(response, ctx);
}

// === Tool 2: record_review (write) ===

const recordReviewTool: McpTool = {
  name: 'record_review',
  description: `Record a review result for a concept or flashcard.

For concepts, provide:
- type: "concept"
- id: concept ID (e.g., "ownership-borrowing")
- result: "pass" | "partial" | "fail"

For flashcards, provide:
- type: "flashcard"
- id: flashcard ID
- ease: "easy" | "normal" | "hard"

Returns the next review date and updated mastery/interval.`,
  inputSchema: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['concept', 'flashcard'],
        description: 'Type of item being reviewed',
      },
      id: { type: 'string', description: 'ID of the concept or flashcard' },
      result: {
        type: 'string',
        enum: ['pass', 'partial', 'fail'],
        description: 'Review result (for concepts)',
      },
      ease: {
        type: 'string',
        enum: ['easy', 'normal', 'hard'],
        description: 'Ease rating (for flashcards)',
      },
    },
    required: ['type', 'id'],
  },
  annotations: {
    title: 'Record Review',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
  },
};

async function handleRecordReview(args: unknown, ctx: ToolContext): Promise<McpToolResponse> {
  const { stateManager, spacedRep, logger } = ctx;
  const input = validate(RecordReviewInputSchema, args, logger);

  logger.info({ type: input.type, id: input.id }, 'Recording review');

  if (input.type === 'concept') {
    const result = stateManager.withState((state) => {
      const concept = stateManager.findConcept(state, conceptId(input.id));
      if (!concept) throw conceptNotFound(input.id);

      const reviewResult = spacedRep.processConceptReview(concept, input.result);
      const newState = stateManager.updateConcept(state, conceptId(input.id), {
        lastReviewed: reviewResult.lastReviewed,
        timesReviewed: reviewResult.timesReviewed,
        reviewDue: reviewResult.reviewDue,
        mastery: reviewResult.mastery,
      });

      return {
        state: newState,
        result: {
          type: 'concept' as const,
          id: input.id,
          nextReview: reviewResult.nextReview,
          mastery: reviewResult.mastery,
          timesReviewed: reviewResult.timesReviewed,
        },
      };
    });

    return success(await result, ctx);
  } else {
    const result = stateManager.withState((state) => {
      const flashcard = stateManager.findFlashcard(state, flashcardId(input.id));
      if (!flashcard) throw flashcardNotFound(input.id);

      const reviewResult = spacedRep.processFlashcardReview(flashcard, input.ease);
      const newState = stateManager.updateFlashcard(state, flashcardId(input.id), {
        lastReviewed: reviewResult.lastReviewed,
        interval: reviewResult.interval,
        ease: reviewResult.ease,
        reviewDue: reviewResult.reviewDue,
      });

      return {
        state: newState,
        result: {
          type: 'flashcard' as const,
          id: input.id,
          nextReview: reviewResult.nextReview,
          interval: reviewResult.interval,
        },
      };
    });

    return success(await result, ctx);
  }
}

// === Tool 3: log_learning (write) ===

const logLearningTool: McpTool = {
  name: 'log_learning',
  description: `Log a completed learning session. Call this at the end of a session.

Required:
- codebase: Name of codebase studied (e.g., "tokio", "axum")
- topic: Main topic covered
- summary: Brief summary of what was learned

Optional:
- conceptsCovered: Array of concept IDs to mark as "exposed"
- newFlashcards: Array of {question, answer} to create

This will:
1. Update the codebase study history
2. Add session to the log
3. Mark specified concepts as exposed (if not already)
4. Create any new flashcards`,
  inputSchema: {
    type: 'object',
    properties: {
      codebase: { type: 'string', description: 'Codebase studied' },
      topic: { type: 'string', description: 'Topic covered' },
      summary: { type: 'string', description: 'Summary of learning' },
      conceptsCovered: {
        type: 'array',
        items: { type: 'string' },
        description: 'Concept IDs covered',
      },
      newFlashcards: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            question: { type: 'string' },
            answer: { type: 'string' },
          },
          required: ['question', 'answer'],
        },
        description: 'New flashcards to create',
      },
    },
    required: ['codebase', 'topic', 'summary'],
  },
  annotations: {
    title: 'Log Learning Session',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
  },
};

async function handleLogLearning(args: unknown, ctx: ToolContext): Promise<McpToolResponse> {
  const { fs, config, stateManager, spacedRep, logger } = ctx;
  const input = validate(LogLearningInputSchema, args, logger);

  logger.info({ codebase: input.codebase, topic: input.topic }, 'Logging learning');

  const todayDate = today();
  const initialReviewDue = spacedRep.getInitialReviewDate();

  // Pure state transformation
  const result = stateManager.withState((state) => {
    let newState = state;

    // Update codebase studied
    newState = stateManager.updateCodebaseStudied(newState, input.codebase, input.topic, todayDate);

    // Add session log
    newState = stateManager.addSessionLog(newState, `${todayDate}: ${input.codebase} - ${input.topic}`);

    // Mark concepts as exposed
    if (input.conceptsCovered?.length) {
      newState = stateManager.markConceptsExposed(
        newState,
        input.conceptsCovered,
        todayDate,
        initialReviewDue
      );
    }

    // Create flashcards
    const createdFlashcards: string[] = [];
    if (input.newFlashcards?.length) {
      for (const fc of input.newFlashcards) {
        const id = generateFlashcardId();
        newState = stateManager.addFlashcard(newState, {
          id,
          question: fc.question,
          answer: fc.answer,
          source: input.codebase,
          lastReviewed: null,
          interval: 1,
          ease: FlashcardEase.NORMAL as FlashcardEaseType,
          reviewDue: todayDate,
        });
        createdFlashcards.push(id);
      }
    }

    return {
      state: newState,
      result: {
        logged: true,
        codebase: input.codebase,
        topic: input.topic,
        conceptsUpdated: input.conceptsCovered?.length ?? 0,
        flashcardsCreated: createdFlashcards.length,
        flashcardIds: createdFlashcards,
      },
    };
  });

  const stateResult = await result;

  // Side effect: write session file (OUTSIDE transaction)
  const sessionsDir = path.join(config.sessionsDir, slugify(input.codebase));
  await fs.mkdir(sessionsDir, { recursive: true });

  const sessionFileName = `${todayDate}-${slugify(input.topic)}.md`;
  const sessionFilePath = path.join(sessionsDir, sessionFileName);
  const sessionContent = `# ${input.topic} - ${todayDate}

## Source
${input.codebase}

## Summary
${input.summary}

## Concepts Covered
${input.conceptsCovered?.map((c) => `- ${c}`).join('\n') || '- (none specified)'}
`;

  await fs.writeFile(sessionFilePath, sessionContent);

  logger.info({ result: stateResult }, 'Learning logged');
  return success({ ...stateResult, sessionFile: sessionFilePath }, ctx);
}

// === Tool 4: query (read-only) ===

const queryTool: McpTool = {
  name: 'query',
  description: `Query learning state with pagination and filtering.

Targets:
- "concepts": List concepts (filterable by mastery)
- "flashcards": List flashcards
- "due": Get items due for review
- "summary": Get progress summary

Options:
- filter.mastery: "not-started" | "exposed" | "internalized"
- filter.dueOnly: true to show only due items
- pagination.offset: Start index (default 0)
- pagination.limit: Max items (default 20, max 50)`,
  inputSchema: {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        enum: ['concepts', 'flashcards', 'due', 'summary'],
        description: 'What to query',
      },
      filter: {
        type: 'object',
        properties: {
          mastery: { type: 'string', enum: ['not-started', 'exposed', 'internalized'] },
          dueOnly: { type: 'boolean' },
        },
      },
      pagination: {
        type: 'object',
        properties: {
          offset: { type: 'number' },
          limit: { type: 'number' },
        },
      },
    },
    required: ['target'],
  },
  annotations: {
    title: 'Query State',
    readOnlyHint: true,
    idempotentHint: true,
  },
};

async function handleQuery(args: unknown, ctx: ToolContext): Promise<McpToolResponse> {
  const { stateManager, spacedRep, logger } = ctx;
  const input = validate(QueryInputSchema, args, logger);

  logger.debug({ target: input.target }, 'Querying state');

  const state = await stateManager.loadState();
  const offset = input.pagination?.offset ?? 0;
  const limit = input.pagination?.limit ?? 20;

  switch (input.target) {
    case 'concepts': {
      let concepts = [...state.concepts];
      if (input.filter?.mastery) {
        concepts = concepts.filter((c) => c.mastery === input.filter!.mastery);
      }
      if (input.filter?.dueOnly) {
        concepts = concepts.filter((c) => spacedRep.isReviewDue(c.reviewDue));
      }
      const page = concepts.slice(offset, offset + limit);
      return success(
        {
          total: concepts.length,
          offset,
          limit,
          items: page.map((c) => ({
            id: c.id,
            name: c.name,
            mastery: c.mastery,
            timesReviewed: c.timesReviewed,
            reviewDue: c.reviewDue,
          })),
        },
        ctx
      );
    }

    case 'flashcards': {
      let flashcards = [...state.flashcards];
      if (input.filter?.dueOnly) {
        flashcards = flashcards.filter((f) => spacedRep.isReviewDue(f.reviewDue));
      }
      const page = flashcards.slice(offset, offset + limit);
      return success(
        {
          total: flashcards.length,
          offset,
          limit,
          items: page.map((f) => ({
            id: f.id,
            question: f.question,
            answer: f.answer,
            interval: f.interval,
            reviewDue: f.reviewDue,
          })),
        },
        ctx
      );
    }

    case 'due': {
      const due = spacedRep.getDueReviews(state);
      return success(
        {
          concepts: due.concepts.slice(offset, offset + limit).map((c) => ({
            id: c.id,
            name: c.name,
            mastery: c.mastery,
          })),
          flashcards: due.flashcards.slice(offset, offset + limit).map((f) => ({
            id: f.id,
            question: f.question,
            answer: f.answer,
          })),
          totalDue: due.concepts.length + due.flashcards.length,
        },
        ctx
      );
    }

    case 'summary': {
      const due = spacedRep.getDueReviews(state);
      return success(
        {
          concepts: {
            total: state.concepts.length,
            notStarted: state.concepts.filter((c) => c.mastery === Mastery.NOT_STARTED).length,
            exposed: state.concepts.filter((c) => c.mastery === Mastery.EXPOSED).length,
            internalized: state.concepts.filter((c) => c.mastery === Mastery.INTERNALIZED).length,
          },
          flashcards: {
            total: state.flashcards.length,
            due: due.flashcards.length,
          },
          codebases: state.codebasesStudied.map((cb) => ({
            name: cb.name,
            sessions: cb.sessions,
            lastSession: cb.lastSession,
          })),
          recentSessions: state.sessionLog.slice(0, 10),
        },
        ctx
      );
    }
  }
}

// === Tool Registry ===

export const tools: readonly ToolDefinition[] = [
  { tool: startSessionTool, handler: handleStartSession },
  { tool: recordReviewTool, handler: handleRecordReview },
  { tool: logLearningTool, handler: handleLogLearning },
  { tool: queryTool, handler: handleQuery },
];

export function getTools(): readonly McpTool[] {
  return tools.map((t) => t.tool);
}

export function createToolHandlers(
  ctx: ToolContext,
  logger: Logger
): Map<string, (args: unknown) => Promise<McpToolResponse>> {
  const handlers = new Map<string, (args: unknown) => Promise<McpToolResponse>>();

  for (const { tool, handler } of tools) {
    handlers.set(tool.name, async (args) => {
      try {
        return await handler(args, ctx);
      } catch (err) {
        if (err instanceof McpError) {
          logger.error({ code: err.code, message: err.message }, 'Tool error');
          return error(err);
        }
        const message = err instanceof Error ? err.message : String(err);
        logger.error({ error: err }, 'Unexpected error');
        return error(new McpError(ErrorCode.INTERNAL_ERROR, `Internal error: ${message}`));
      }
    });
  }

  return handlers;
}

export function getToolHandler(
  handlers: Map<string, (args: unknown) => Promise<McpToolResponse>>,
  name: string
): (args: unknown) => Promise<McpToolResponse> {
  const handler = handlers.get(name);
  if (!handler) {
    throw new McpError(ErrorCode.UNKNOWN_TOOL, `Unknown tool: ${name}`);
  }
  return handler;
}
