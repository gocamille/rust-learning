/**
 * Spaced Repetition Service
 *
 * Pure functions for spaced repetition calculations.
 * Uses 2^n day intervals capped at maxIntervalDays.
 */

import type {
  Config,
  Concept,
  Flashcard,
  LearningState,
  DateString,
  MasteryLevel,
  ReviewResultType,
  FlashcardEaseType,
} from '../types/index.js';
import { today, dateString, Mastery, ReviewResult, FlashcardEase } from '../types/index.js';

export interface ConceptReviewResult {
  readonly lastReviewed: DateString;
  readonly timesReviewed: number;
  readonly reviewDue: DateString;
  readonly mastery: MasteryLevel;
  readonly nextReview: DateString;
}

export interface FlashcardReviewResult {
  readonly lastReviewed: DateString;
  readonly interval: number;
  readonly ease: FlashcardEaseType;
  readonly reviewDue: DateString;
  readonly nextReview: DateString;
}

export interface DueReviews {
  readonly concepts: readonly Concept[];
  readonly flashcards: readonly Flashcard[];
}

export class SpacedRepetitionService {
  private readonly maxInterval: number;

  constructor(config: Config) {
    this.maxInterval = config.maxIntervalDays;
  }

  /**
   * Calculate next review date using 2^n formula
   */
  calculateNextReview(timesReviewed: number): DateString {
    const days = Math.min(Math.pow(2, timesReviewed), this.maxInterval);
    return this.addDays(today(), days);
  }

  /**
   * Calculate flashcard interval based on ease
   */
  calculateFlashcardInterval(currentInterval: number, ease: FlashcardEaseType): number {
    const multipliers = {
      [FlashcardEase.EASY]: 2.5,
      [FlashcardEase.NORMAL]: 2,
      [FlashcardEase.HARD]: 1.5,
    };
    const newInterval = Math.round(currentInterval * multipliers[ease]);
    return Math.min(newInterval, this.maxInterval);
  }

  /**
   * Check if a review is due
   */
  isReviewDue(reviewDue: DateString | null): boolean {
    if (!reviewDue) return false;
    return reviewDue <= today();
  }

  /**
   * Get initial review date (tomorrow)
   */
  getInitialReviewDate(): DateString {
    return this.addDays(today(), 1);
  }

  /**
   * Get all due reviews from state
   */
  getDueReviews(state: LearningState): DueReviews {
    return {
      concepts: state.concepts.filter(
        (c) => c.mastery !== Mastery.NOT_STARTED && this.isReviewDue(c.reviewDue)
      ),
      flashcards: state.flashcards.filter((f) => this.isReviewDue(f.reviewDue)),
    };
  }

  /**
   * Process a concept review and return updated fields
   */
  processConceptReview(concept: Concept, result: ReviewResultType): ConceptReviewResult {
    const todayDate = today();

    switch (result) {
      case ReviewResult.PASS: {
        const newTimesReviewed = concept.timesReviewed + 1;
        const nextReview = this.calculateNextReview(newTimesReviewed);
        return {
          lastReviewed: todayDate,
          timesReviewed: newTimesReviewed,
          reviewDue: nextReview,
          mastery: concept.mastery,
          nextReview,
        };
      }

      case ReviewResult.PARTIAL: {
        // Keep same interval
        const nextReview = this.calculateNextReview(concept.timesReviewed);
        return {
          lastReviewed: todayDate,
          timesReviewed: concept.timesReviewed,
          reviewDue: nextReview,
          mastery: concept.mastery,
          nextReview,
        };
      }

      case ReviewResult.FAIL: {
        // Reset to beginning, demote if internalized
        const newMastery =
          concept.mastery === Mastery.INTERNALIZED ? Mastery.EXPOSED : concept.mastery;
        const nextReview = this.calculateNextReview(0);
        return {
          lastReviewed: todayDate,
          timesReviewed: 0,
          reviewDue: nextReview,
          mastery: newMastery,
          nextReview,
        };
      }
    }
  }

  /**
   * Process a flashcard review and return updated fields
   */
  processFlashcardReview(flashcard: Flashcard, ease: FlashcardEaseType): FlashcardReviewResult {
    const todayDate = today();
    const newInterval = this.calculateFlashcardInterval(flashcard.interval, ease);
    const nextReview = this.addDays(todayDate, newInterval);

    return {
      lastReviewed: todayDate,
      interval: newInterval,
      ease,
      reviewDue: nextReview,
      nextReview,
    };
  }

  private addDays(date: DateString, days: number): DateString {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    const iso = d.toISOString().split('T')[0];
    if (!iso) throw new Error('Failed to format date');
    return dateString(iso);
  }
}
