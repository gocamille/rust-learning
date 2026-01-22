/**
 * Spaced Repetition Service Tests
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SpacedRepetitionService } from './spaced-repetition.js';
import {
  conceptId,
  flashcardId,
  dateString,
  today,
  Mastery,
  ReviewResult,
  FlashcardEase,
  type Concept,
  type Flashcard,
  type Config,
  type MasteryLevel,
  type FlashcardEaseType,
} from '../types/index.js';

const testConfig: Config = {
  rustLearningDir: '/test',
  stateFile: '/test/state.json',
  mentorFile: '/test/MENTOR.md',
  referencesDir: '/test/references',
  sessionsDir: '/test/sessions',
  maxIntervalDays: 30,
  maxOutputTokens: 8000,
};

describe('SpacedRepetitionService', () => {
  let service: SpacedRepetitionService;

  beforeEach(() => {
    service = new SpacedRepetitionService(testConfig);
  });

  describe('calculateNextReview', () => {
    it('returns 1 day for first review (timesReviewed = 0)', () => {
      const result = service.calculateNextReview(0);
      const expectedDate = addDays(today(), 1);
      expect(result).toBe(expectedDate);
    });

    it('returns 2 days for second review (timesReviewed = 1)', () => {
      const result = service.calculateNextReview(1);
      const expectedDate = addDays(today(), 2);
      expect(result).toBe(expectedDate);
    });

    it('returns 4 days for third review (timesReviewed = 2)', () => {
      const result = service.calculateNextReview(2);
      const expectedDate = addDays(today(), 4);
      expect(result).toBe(expectedDate);
    });

    it('caps at maxIntervalDays (30)', () => {
      const result = service.calculateNextReview(10);
      const expectedDate = addDays(today(), 30);
      expect(result).toBe(expectedDate);
    });
  });

  describe('calculateFlashcardInterval', () => {
    it('multiplies by 2.5 for easy', () => {
      const result = service.calculateFlashcardInterval(4, FlashcardEase.EASY);
      expect(result).toBe(10);
    });

    it('multiplies by 2 for normal', () => {
      const result = service.calculateFlashcardInterval(4, FlashcardEase.NORMAL);
      expect(result).toBe(8);
    });

    it('multiplies by 1.5 for hard', () => {
      const result = service.calculateFlashcardInterval(4, FlashcardEase.HARD);
      expect(result).toBe(6);
    });

    it('rounds to nearest integer', () => {
      const result = service.calculateFlashcardInterval(3, FlashcardEase.HARD);
      expect(result).toBe(5);
    });

    it('caps at maxIntervalDays', () => {
      const result = service.calculateFlashcardInterval(20, FlashcardEase.EASY);
      expect(result).toBe(30);
    });
  });

  describe('isReviewDue', () => {
    it('returns false for null reviewDue', () => {
      expect(service.isReviewDue(null)).toBe(false);
    });

    it('returns true when reviewDue is today', () => {
      expect(service.isReviewDue(today())).toBe(true);
    });

    it('returns true when reviewDue is in the past', () => {
      const pastDate = addDays(today(), -5);
      expect(service.isReviewDue(pastDate)).toBe(true);
    });

    it('returns false when reviewDue is in the future', () => {
      const futureDate = addDays(today(), 5);
      expect(service.isReviewDue(futureDate)).toBe(false);
    });
  });

  describe('processConceptReview', () => {
    const baseConcept: Concept = {
      id: conceptId('test-concept'),
      name: 'Test Concept',
      mastery: Mastery.EXPOSED as MasteryLevel,
      firstSeen: dateString('2024-01-01'),
      lastReviewed: dateString('2024-01-10'),
      timesReviewed: 2,
      reviewDue: today(),
      notes: '',
    };

    it('increments timesReviewed on pass', () => {
      const result = service.processConceptReview(baseConcept, ReviewResult.PASS);
      expect(result.timesReviewed).toBe(3);
    });

    it('keeps mastery on pass', () => {
      const result = service.processConceptReview(baseConcept, ReviewResult.PASS);
      expect(result.mastery).toBe(Mastery.EXPOSED);
    });

    it('keeps same timesReviewed on partial', () => {
      const result = service.processConceptReview(baseConcept, ReviewResult.PARTIAL);
      expect(result.timesReviewed).toBe(2);
    });

    it('resets timesReviewed to 0 on fail', () => {
      const result = service.processConceptReview(baseConcept, ReviewResult.FAIL);
      expect(result.timesReviewed).toBe(0);
    });

    it('demotes from internalized to exposed on fail', () => {
      const internalized: Concept = {
        ...baseConcept,
        mastery: Mastery.INTERNALIZED as MasteryLevel,
      };
      const result = service.processConceptReview(internalized, ReviewResult.FAIL);
      expect(result.mastery).toBe(Mastery.EXPOSED);
    });

    it('keeps exposed as exposed on fail', () => {
      const result = service.processConceptReview(baseConcept, ReviewResult.FAIL);
      expect(result.mastery).toBe(Mastery.EXPOSED);
    });
  });

  describe('processFlashcardReview', () => {
    const baseFlashcard: Flashcard = {
      id: flashcardId('test-flashcard'),
      question: 'What is ownership?',
      answer: 'Memory management without GC',
      source: 'test',
      lastReviewed: dateString('2024-01-10'),
      interval: 4,
      ease: FlashcardEase.NORMAL as FlashcardEaseType,
      reviewDue: today(),
    };

    it('increases interval for easy', () => {
      const result = service.processFlashcardReview(baseFlashcard, FlashcardEase.EASY);
      expect(result.interval).toBe(10);
    });

    it('doubles interval for normal', () => {
      const result = service.processFlashcardReview(baseFlashcard, FlashcardEase.NORMAL);
      expect(result.interval).toBe(8);
    });

    it('increases interval less for hard', () => {
      const result = service.processFlashcardReview(baseFlashcard, FlashcardEase.HARD);
      expect(result.interval).toBe(6);
    });

    it('sets next review based on new interval', () => {
      const result = service.processFlashcardReview(baseFlashcard, FlashcardEase.NORMAL);
      const expectedDate = addDays(today(), 8);
      expect(result.nextReview).toBe(expectedDate);
    });
  });
});

function addDays(date: string, days: number): string {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  const iso = d.toISOString().split('T')[0];
  if (!iso) throw new Error('Failed to format date');
  return dateString(iso);
}
