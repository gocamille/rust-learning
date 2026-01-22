/**
 * Schema validation tests
 */

import { describe, it, expect } from 'vitest';
import {
  RecordReviewInputSchema,
  LogLearningInputSchema,
  QueryInputSchema,
  parseLearningState,
} from './index.js';

describe('RecordReviewInputSchema', () => {
  it('accepts valid concept review', () => {
    const input = { type: 'concept', id: 'ownership-borrowing', result: 'pass' };
    const result = RecordReviewInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('accepts valid flashcard review', () => {
    const input = { type: 'flashcard', id: 'abc123', ease: 'normal' };
    const result = RecordReviewInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('rejects empty id', () => {
    const input = { type: 'concept', id: '', result: 'pass' };
    const result = RecordReviewInputSchema.safeParse(input);
    expect(result.success).toBe(false);
  });

  it('rejects invalid result', () => {
    const input = { type: 'concept', id: 'test', result: 'invalid' };
    const result = RecordReviewInputSchema.safeParse(input);
    expect(result.success).toBe(false);
  });

  it('rejects invalid type', () => {
    const input = { type: 'invalid', id: 'test', result: 'pass' };
    const result = RecordReviewInputSchema.safeParse(input);
    expect(result.success).toBe(false);
  });
});

describe('LogLearningInputSchema', () => {
  it('accepts valid input', () => {
    const input = {
      codebase: 'tokio',
      topic: 'async runtime',
      summary: 'Learned about async',
    };
    const result = LogLearningInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('accepts input with concepts_covered', () => {
    const input = {
      codebase: 'tokio',
      topic: 'async runtime',
      summary: 'Learned about async',
      conceptsCovered: ['async-await', 'futures'],
    };
    const result = LogLearningInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('accepts input with new flashcards', () => {
    const input = {
      codebase: 'tokio',
      topic: 'async runtime',
      summary: 'Learned about async',
      newFlashcards: [
        { question: 'What is async?', answer: 'Asynchronous execution' },
      ],
    };
    const result = LogLearningInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('rejects empty codebase', () => {
    const input = {
      codebase: '',
      topic: 'topic',
      summary: 'summary',
    };
    const result = LogLearningInputSchema.safeParse(input);
    expect(result.success).toBe(false);
  });
});

describe('QueryInputSchema', () => {
  it('accepts concepts query', () => {
    const input = { target: 'concepts' };
    const result = QueryInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('accepts query with filter', () => {
    const input = {
      target: 'concepts',
      filter: { mastery: 'exposed' },
    };
    const result = QueryInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('accepts query with pagination', () => {
    const input = {
      target: 'flashcards',
      pagination: { offset: 10, limit: 20 },
    };
    const result = QueryInputSchema.safeParse(input);
    expect(result.success).toBe(true);
  });

  it('rejects invalid target', () => {
    const input = { target: 'invalid' };
    const result = QueryInputSchema.safeParse(input);
    expect(result.success).toBe(false);
  });

  it('rejects limit > 50', () => {
    const input = {
      target: 'concepts',
      pagination: { limit: 100 },
    };
    const result = QueryInputSchema.safeParse(input);
    expect(result.success).toBe(false);
  });
});

describe('parseLearningState', () => {
  it('accepts valid state', () => {
    const state = {
      version: 1,
      lastUpdated: '2024-01-15',
      concepts: [
        {
          id: 'ownership',
          name: 'Ownership',
          mastery: 'not-started',
          firstSeen: null,
          lastReviewed: null,
          timesReviewed: 0,
          reviewDue: null,
          notes: '',
        },
      ],
      misconceptions: [],
      flashcards: [],
      codebasesStudied: [],
      sessionLog: [],
    };

    const result = parseLearningState(state);
    expect(result.version).toBe(1);
    expect(result.concepts.length).toBe(1);
  });

  it('rejects invalid date format', () => {
    const state = {
      version: 1,
      lastUpdated: 'invalid-date',
      concepts: [],
      misconceptions: [],
      flashcards: [],
      codebasesStudied: [],
      sessionLog: [],
    };

    expect(() => parseLearningState(state)).toThrow();
  });
});
