/**
 * Type utility tests
 */

import { describe, it, expect } from 'vitest';
import {
  slugify,
  dateString,
  today,
  conceptId,
  flashcardId,
  generateFlashcardId,
  estimateTokens,
  truncateToTokenBudget,
} from './index.js';

describe('slugify', () => {
  it('converts to lowercase', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });

  it('replaces spaces with hyphens', () => {
    expect(slugify('hello world')).toBe('hello-world');
  });

  it('removes special characters', () => {
    expect(slugify('hello, world!')).toBe('hello-world');
  });

  it('handles multiple spaces', () => {
    expect(slugify('hello   world')).toBe('hello-world');
  });

  it('handles underscores', () => {
    expect(slugify('hello_world')).toBe('hello-world');
  });

  it('removes leading and trailing hyphens', () => {
    expect(slugify('--hello--')).toBe('hello');
  });

  it('handles complex concept names', () => {
    expect(slugify('Ownership & Borrowing')).toBe('ownership-borrowing');
  });

  it('handles parentheses', () => {
    expect(slugify('Error Handling (Result, ?, thiserror)')).toBe(
      'error-handling-result-thiserror'
    );
  });
});

describe('dateString', () => {
  it('accepts valid YYYY-MM-DD format', () => {
    const result = dateString('2024-01-15');
    expect(result).toBe('2024-01-15');
  });

  it('throws for invalid format', () => {
    expect(() => dateString('01-15-2024')).toThrow('Invalid date format');
    expect(() => dateString('2024/01/15')).toThrow('Invalid date format');
    expect(() => dateString('not-a-date')).toThrow('Invalid date format');
  });
});

describe('today', () => {
  it('returns current date in YYYY-MM-DD format', () => {
    const result = today();
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('matches JavaScript Date', () => {
    const result = today();
    const expected = new Date().toISOString().split('T')[0];
    expect(result).toBe(expected);
  });
});

describe('conceptId', () => {
  it('creates a branded type', () => {
    const id = conceptId('test');
    expect(id).toBe('test');
  });

  it('throws for empty string', () => {
    expect(() => conceptId('')).toThrow('ConceptId cannot be empty');
  });
});

describe('flashcardId', () => {
  it('creates a branded type', () => {
    const id = flashcardId('test');
    expect(id).toBe('test');
  });

  it('throws for empty string', () => {
    expect(() => flashcardId('')).toThrow('FlashcardId cannot be empty');
  });
});

describe('generateFlashcardId', () => {
  it('returns a unique ID', () => {
    const id1 = generateFlashcardId();
    const id2 = generateFlashcardId();
    expect(id1).not.toBe(id2);
  });

  it('returns 8 character ID', () => {
    const id = generateFlashcardId();
    expect(id.length).toBe(8);
  });
});

describe('estimateTokens', () => {
  it('estimates tokens as chars/4', () => {
    expect(estimateTokens('1234')).toBe(1);
    expect(estimateTokens('12345678')).toBe(2);
    expect(estimateTokens('123')).toBe(1); // Rounds up
  });
});

describe('truncateToTokenBudget', () => {
  it('returns unchanged if within budget', () => {
    const text = 'short text';
    expect(truncateToTokenBudget(text, 100)).toBe(text);
  });

  it('truncates if over budget', () => {
    const text = 'a'.repeat(10000);
    const result = truncateToTokenBudget(text, 100); // 400 chars max
    expect(result.length).toBeLessThan(text.length);
    expect(result).toContain('[Content truncated');
  });
});
