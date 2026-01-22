/**
 * Core types for the Rust Learning MCP Server
 *
 * Follows Effective TypeScript principles:
 * - Branded types with unique symbols (not string literals)
 * - Const assertions for string literals
 * - Readonly modifiers for immutability
 * - Discriminated unions where appropriate
 */

import { randomUUID } from 'crypto';

// === Branded Types with Unique Symbols ===

declare const ConceptIdBrand: unique symbol;
declare const FlashcardIdBrand: unique symbol;
declare const DateStringBrand: unique symbol;

export type ConceptId = string & { readonly [ConceptIdBrand]: never };
export type FlashcardId = string & { readonly [FlashcardIdBrand]: never };
export type DateString = string & { readonly [DateStringBrand]: never };

// Brand constructors with validation
export function conceptId(raw: string): ConceptId {
  if (!raw || raw.length === 0) {
    throw new Error('ConceptId cannot be empty');
  }
  return raw as ConceptId;
}

export function flashcardId(raw: string): FlashcardId {
  if (!raw || raw.length === 0) {
    throw new Error('FlashcardId cannot be empty');
  }
  return raw as FlashcardId;
}

export function dateString(raw: string): DateString {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new Error(`Invalid date format: ${raw}. Expected YYYY-MM-DD`);
  }
  return raw as DateString;
}

export function today(): DateString {
  const isoDate = new Date().toISOString().split('T')[0];
  if (!isoDate) throw new Error('Failed to get today date');
  return dateString(isoDate);
}

// Generate unique flashcard ID using UUID (collision-safe)
export function generateFlashcardId(): FlashcardId {
  return flashcardId(randomUUID().slice(0, 8));
}

// === Const Enums ===

export const Mastery = {
  NOT_STARTED: 'not-started',
  EXPOSED: 'exposed',
  INTERNALIZED: 'internalized',
} as const;

export type MasteryLevel = (typeof Mastery)[keyof typeof Mastery];

export const ReviewResult = {
  PASS: 'pass',
  PARTIAL: 'partial',
  FAIL: 'fail',
} as const;

export type ReviewResultType = (typeof ReviewResult)[keyof typeof ReviewResult];

export const FlashcardEase = {
  EASY: 'easy',
  NORMAL: 'normal',
  HARD: 'hard',
} as const;

export type FlashcardEaseType = (typeof FlashcardEase)[keyof typeof FlashcardEase];

// === Domain Types ===

export interface Concept {
  readonly id: ConceptId;
  readonly name: string;
  readonly mastery: MasteryLevel;
  readonly blockedBy?: ConceptId;
  readonly firstSeen: DateString | null;
  readonly lastReviewed: DateString | null;
  readonly timesReviewed: number;
  readonly reviewDue: DateString | null;
  readonly notes: string;
}

export interface Flashcard {
  readonly id: FlashcardId;
  readonly question: string;
  readonly answer: string;
  readonly source: string;
  readonly lastReviewed: DateString | null;
  readonly interval: number;
  readonly ease: FlashcardEaseType;
  readonly reviewDue: DateString | null;
}

export interface CodebaseStudied {
  readonly name: string;
  readonly sessions: number;
  readonly lastSession: DateString;
  readonly focusAreas: string;
}

export interface LearningState {
  readonly version: number;
  readonly lastUpdated: DateString;
  readonly concepts: readonly Concept[];
  readonly misconceptions: readonly string[];
  readonly flashcards: readonly Flashcard[];
  readonly codebasesStudied: readonly CodebaseStudied[];
  readonly sessionLog: readonly string[];
}

// === Configuration Types ===

export interface Config {
  readonly rustLearningDir: string;
  readonly stateFile: string;
  readonly mentorFile: string;
  readonly referencesDir: string;
  readonly sessionsDir: string;
  readonly maxIntervalDays: number;
  readonly maxOutputTokens: number;
}

// === File System Abstraction ===

export interface FileSystem {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  readdir(path: string): Promise<string[]>;
  stat(path: string): Promise<{ size: number; isDirectory: boolean }>;
}

// === Discriminated Union for Tool Results ===

export interface ToolSuccess<T = unknown> {
  readonly kind: 'success';
  readonly data: T;
}

export interface ToolError {
  readonly kind: 'error';
  readonly code: string;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export type ToolResult<T = unknown> = ToolSuccess<T> | ToolError;

// === Review Types (Unified) ===

export type ReviewTarget =
  | { readonly type: 'concept'; readonly id: ConceptId; readonly result: ReviewResultType }
  | { readonly type: 'flashcard'; readonly id: FlashcardId; readonly ease: FlashcardEaseType };

// === Helper Functions ===

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .trim()
    .replace(/^-+|-+$/g, '');
}

// Estimate token count (rough: 1 token ≈ 4 chars for English)
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// Truncate text to fit within token budget
export function truncateToTokenBudget(
  text: string,
  maxTokens: number,
  suffix = '\n\n[Content truncated. Use pagination or request specific sections.]'
): string {
  const estimated = estimateTokens(text);
  if (estimated <= maxTokens) return text;

  const maxChars = maxTokens * 4 - suffix.length;
  return text.slice(0, maxChars) + suffix;
}
