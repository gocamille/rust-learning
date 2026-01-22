/**
 * State Manager Service
 *
 * Handles loading, saving, and modifying the learning state.
 * Uses JSON format with Zod validation for type safety.
 * Implements file locking for concurrent access safety.
 *
 * IMPORTANT: Side effects (file writes) should be done OUTSIDE withState transactions.
 */

import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { parseLearningState } from '../schemas/index.js';
import type {
  Config,
  FileSystem,
  LearningState,
  Concept,
  Flashcard,
  CodebaseStudied,
  ConceptId,
  FlashcardId,
  DateString,
  MasteryLevel,
} from '../types/index.js';
import { conceptId, today, Mastery, FlashcardEase, slugify } from '../types/index.js';
import { stateParseError, stateWriteError } from '../types/errors.js';
import { FileLockService } from './file-system.js';

const CURRENT_STATE_VERSION = 1;

export class StateManager {
  constructor(
    private readonly fs: FileSystem,
    private readonly lockService: FileLockService,
    private readonly config: Config,
    private readonly logger: Logger
  ) {}

  /**
   * Load the current learning state
   */
  async loadState(): Promise<LearningState> {
    this.logger.debug('Loading state');

    const exists = await this.fs.exists(this.config.stateFile);
    if (!exists) {
      this.logger.info('State file not found, creating default state');
      const defaultState = this.createDefaultState();
      await this.saveState(defaultState);
      return defaultState;
    }

    try {
      const content = await this.fs.readFile(this.config.stateFile);
      const parsed = JSON.parse(content) as unknown;
      const validated = parseLearningState(parsed);

      this.logger.debug(
        { concepts: validated.concepts.length, flashcards: validated.flashcards.length },
        'State loaded'
      );

      return validated;
    } catch (error) {
      if (error instanceof ZodError) {
        this.logger.error({ errors: error.errors }, 'State validation failed');
        throw stateParseError(`Validation failed: ${error.errors.map((e) => e.message).join(', ')}`);
      }
      if (error instanceof SyntaxError) {
        this.logger.error({ error: error.message }, 'Invalid JSON in state file');
        throw stateParseError('Invalid JSON format', error);
      }
      throw error;
    }
  }

  /**
   * Save the learning state
   */
  async saveState(state: LearningState): Promise<void> {
    this.logger.debug('Saving state');

    const updatedState: LearningState = {
      ...state,
      lastUpdated: today(),
    };

    try {
      // Validate before saving
      parseLearningState(updatedState);
      const content = JSON.stringify(updatedState, null, 2);
      await this.fs.writeFile(this.config.stateFile, content);
      this.logger.debug('State saved');
    } catch (error) {
      if (error instanceof ZodError) {
        this.logger.error({ errors: error.errors }, 'State validation failed before save');
        throw stateWriteError(`Validation failed: ${error.errors.map((e) => e.message).join(', ')}`);
      }
      throw stateWriteError('Failed to save state', error instanceof Error ? error : undefined);
    }
  }

  /**
   * Execute a pure state transformation with file locking.
   * NO SIDE EFFECTS should be performed inside fn - only state transformations.
   */
  async withState<T>(
    fn: (state: LearningState) => { state: LearningState; result: T }
  ): Promise<T> {
    return this.lockService.withLock(this.config.stateFile, async () => {
      const state = await this.loadState();
      const { state: newState, result } = fn(state);
      await this.saveState(newState);
      return result;
    });
  }

  /**
   * Find a concept by ID
   */
  findConcept(state: LearningState, id: ConceptId): Concept | undefined {
    return state.concepts.find((c) => c.id === id);
  }

  /**
   * Find a flashcard by ID
   */
  findFlashcard(state: LearningState, id: FlashcardId): Flashcard | undefined {
    return state.flashcards.find((f) => f.id === id);
  }

  /**
   * Update a concept immutably
   */
  updateConcept(
    state: LearningState,
    id: ConceptId,
    updates: Partial<Omit<Concept, 'id'>>
  ): LearningState {
    return {
      ...state,
      concepts: state.concepts.map((c) => (c.id === id ? { ...c, ...updates } : c)),
    };
  }

  /**
   * Update a flashcard immutably
   */
  updateFlashcard(
    state: LearningState,
    id: FlashcardId,
    updates: Partial<Omit<Flashcard, 'id'>>
  ): LearningState {
    return {
      ...state,
      flashcards: state.flashcards.map((f) => (f.id === id ? { ...f, ...updates } : f)),
    };
  }

  /**
   * Add a flashcard immutably
   */
  addFlashcard(state: LearningState, flashcard: Flashcard): LearningState {
    return {
      ...state,
      flashcards: [...state.flashcards, flashcard],
    };
  }

  /**
   * Update or add a codebase studied entry
   */
  updateCodebaseStudied(
    state: LearningState,
    codebase: string,
    topic: string,
    sessionDate: DateString
  ): LearningState {
    const existing = state.codebasesStudied.find(
      (cb) => cb.name.toLowerCase() === codebase.toLowerCase()
    );

    if (existing) {
      const updated: CodebaseStudied = {
        ...existing,
        sessions: existing.sessions + 1,
        lastSession: sessionDate,
        focusAreas: existing.focusAreas.includes(topic)
          ? existing.focusAreas
          : existing.focusAreas
            ? `${existing.focusAreas}, ${topic}`
            : topic,
      };

      return {
        ...state,
        codebasesStudied: state.codebasesStudied.map((cb) =>
          cb.name.toLowerCase() === codebase.toLowerCase() ? updated : cb
        ),
      };
    }

    return {
      ...state,
      codebasesStudied: [
        ...state.codebasesStudied,
        { name: codebase, sessions: 1, lastSession: sessionDate, focusAreas: topic },
      ],
    };
  }

  /**
   * Add a session log entry
   */
  addSessionLog(state: LearningState, entry: string, maxEntries = 20): LearningState {
    return {
      ...state,
      sessionLog: [entry, ...state.sessionLog].slice(0, maxEntries),
    };
  }

  /**
   * Mark concepts as exposed (for batch operations)
   */
  markConceptsExposed(
    state: LearningState,
    ids: readonly string[],
    todayDate: DateString,
    initialReviewDue: DateString
  ): LearningState {
    let newState = state;
    for (const id of ids) {
      const concept = this.findConcept(newState, conceptId(id));
      if (concept && concept.mastery === Mastery.NOT_STARTED) {
        newState = this.updateConcept(newState, conceptId(id), {
          mastery: Mastery.EXPOSED as MasteryLevel,
          firstSeen: concept.firstSeen ?? todayDate,
          reviewDue: initialReviewDue,
        });
      }
    }
    return newState;
  }

  private createDefaultState(): LearningState {
    return {
      version: CURRENT_STATE_VERSION,
      lastUpdated: today(),
      concepts: this.getDefaultConcepts(),
      misconceptions: [],
      flashcards: [],
      codebasesStudied: [],
      sessionLog: [],
    };
  }

  private getDefaultConcepts(): readonly Concept[] {
    const concepts: Array<{ name: string; blockedBy?: string }> = [
      { name: 'Ownership & Borrowing' },
      { name: 'Lifetimes', blockedBy: 'ownership-borrowing' },
      { name: 'References & Borrowing Rules' },
      { name: 'Error Handling (Result, ?, thiserror, anyhow)' },
      { name: 'Traits (definition, impl, bounds, objects)' },
      { name: 'Generics' },
      { name: 'Iterators & Closures' },
      { name: 'Smart Pointers (Box, Rc, Arc, RefCell)' },
      { name: 'Concurrency (threads, channels, sync primitives)' },
      { name: 'Async/Await & Futures' },
      { name: 'Macros (declarative)' },
      { name: 'Macros (procedural)' },
      { name: 'Unsafe Rust' },
      { name: 'FFI' },
      { name: 'Serde Patterns' },
      { name: 'Type State Pattern' },
      { name: 'Builder Pattern' },
      { name: 'Newtype Pattern' },
    ];

    return concepts.map(({ name, blockedBy }) => ({
      id: conceptId(slugify(name)),
      name,
      mastery: Mastery.NOT_STARTED as MasteryLevel,
      blockedBy: blockedBy ? conceptId(blockedBy) : undefined,
      firstSeen: null,
      lastReviewed: null,
      timesReviewed: 0,
      reviewDue: null,
      notes: '',
    }));
  }
}
