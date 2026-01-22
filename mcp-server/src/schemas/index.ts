/**
 * Zod schemas for runtime validation
 *
 * All external input must be validated through these schemas.
 * Schema output types flow directly to handlers - NO type assertions needed.
 */

import { z } from 'zod';
import {
  Mastery,
  ReviewResult,
  FlashcardEase,
  conceptId,
  flashcardId,
  dateString,
} from '../types/index.js';

// === Primitive Schemas ===

export const DateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format. Expected YYYY-MM-DD')
  .transform((val) => dateString(val));

export const ConceptIdSchema = z
  .string()
  .min(1, 'Concept ID cannot be empty')
  .transform((val) => conceptId(val));

export const FlashcardIdSchema = z
  .string()
  .min(1, 'Flashcard ID cannot be empty')
  .transform((val) => flashcardId(val));

export const MasterySchema = z.enum([
  Mastery.NOT_STARTED,
  Mastery.EXPOSED,
  Mastery.INTERNALIZED,
]);

export const ReviewResultSchema = z.enum([
  ReviewResult.PASS,
  ReviewResult.PARTIAL,
  ReviewResult.FAIL,
]);

export const FlashcardEaseSchema = z.enum([
  FlashcardEase.EASY,
  FlashcardEase.NORMAL,
  FlashcardEase.HARD,
]);

// === Domain Schemas (for state validation) ===

const ConceptSchema = z.object({
  id: ConceptIdSchema,
  name: z.string().min(1),
  mastery: MasterySchema,
  blockedBy: ConceptIdSchema.optional(),
  firstSeen: DateStringSchema.nullable(),
  lastReviewed: DateStringSchema.nullable(),
  timesReviewed: z.number().int().nonnegative(),
  reviewDue: DateStringSchema.nullable(),
  notes: z.string(),
});

const FlashcardSchema = z.object({
  id: FlashcardIdSchema,
  question: z.string().min(1),
  answer: z.string().min(1),
  source: z.string(),
  lastReviewed: DateStringSchema.nullable(),
  interval: z.number().int().positive(),
  ease: FlashcardEaseSchema,
  reviewDue: DateStringSchema.nullable(),
});

const CodebaseStudiedSchema = z.object({
  name: z.string().min(1),
  sessions: z.number().int().positive(),
  lastSession: DateStringSchema,
  focusAreas: z.string(),
});

// Learning state schema - internal to avoid branded type export issues
const LearningStateSchemaInternal = z.object({
  version: z.number().int().positive(),
  lastUpdated: DateStringSchema,
  concepts: z.array(ConceptSchema),
  misconceptions: z.array(z.string()),
  flashcards: z.array(FlashcardSchema),
  codebasesStudied: z.array(CodebaseStudiedSchema),
  sessionLog: z.array(z.string()),
});

// Export parse function instead of schema to avoid branded type export issues
import type { LearningState } from '../types/index.js';

export function parseLearningState(data: unknown): LearningState {
  return LearningStateSchemaInternal.parse(data) as LearningState;
}

// === Tool Input Schemas ===

// Unified review schema - discriminated union
export const RecordReviewInputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('concept'),
    id: z.string().min(1, 'Concept ID required'),
    result: ReviewResultSchema,
  }),
  z.object({
    type: z.literal('flashcard'),
    id: z.string().min(1, 'Flashcard ID required'),
    ease: FlashcardEaseSchema,
  }),
]);

// Log learning input - combines session logging and optional flashcard creation
export const LogLearningInputSchema = z.object({
  codebase: z.string().min(1, 'Codebase name required'),
  topic: z.string().min(1, 'Topic required'),
  summary: z.string().min(1, 'Summary required'),
  conceptsCovered: z.array(z.string()).optional(),
  newFlashcards: z
    .array(
      z.object({
        question: z.string().min(1),
        answer: z.string().min(1),
      })
    )
    .optional(),
});

// Query input - paginated, filtered state queries
export const QueryInputSchema = z.object({
  target: z.enum(['concepts', 'flashcards', 'due', 'summary']),
  filter: z
    .object({
      mastery: MasterySchema.optional(),
      dueOnly: z.boolean().optional(),
    })
    .optional(),
  pagination: z
    .object({
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().positive().max(50).default(20),
    })
    .optional(),
});

// === Inferred Types (use these in handlers - NO type assertions!) ===

export type RecordReviewInput = z.infer<typeof RecordReviewInputSchema>;
export type LogLearningInput = z.infer<typeof LogLearningInputSchema>;
export type QueryInput = z.infer<typeof QueryInputSchema>;
