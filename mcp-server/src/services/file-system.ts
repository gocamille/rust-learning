/**
 * File system abstraction for dependency injection and testability
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { lock } from 'proper-lockfile';
import type { FileSystem } from '../types/index.js';
import { ioError, stateLocked } from '../types/errors.js';
import type { Logger } from 'pino';

export class NodeFileSystem implements FileSystem {
  constructor(private readonly logger: Logger) {}

  async readFile(filePath: string): Promise<string> {
    try {
      return await fs.readFile(filePath, 'utf-8');
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      this.logger.error({ path: filePath, code: err.code }, 'Failed to read file');
      throw ioError(`Failed to read file: ${filePath}`, err);
    }
  }

  async writeFile(filePath: string, content: string): Promise<void> {
    try {
      await fs.writeFile(filePath, content, 'utf-8');
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      this.logger.error({ path: filePath, code: err.code }, 'Failed to write file');
      throw ioError(`Failed to write file: ${filePath}`, err);
    }
  }

  async exists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async mkdir(dirPath: string, options?: { recursive?: boolean }): Promise<void> {
    try {
      await fs.mkdir(dirPath, options);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'EEXIST') {
        this.logger.error({ path: dirPath, code: err.code }, 'Failed to create directory');
        throw ioError(`Failed to create directory: ${dirPath}`, err);
      }
    }
  }

  async readdir(dirPath: string): Promise<string[]> {
    try {
      return await fs.readdir(dirPath);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      this.logger.error({ path: dirPath, code: err.code }, 'Failed to read directory');
      throw ioError(`Failed to read directory: ${dirPath}`, err);
    }
  }

  async stat(filePath: string): Promise<{ size: number; isDirectory: boolean }> {
    try {
      const stats = await fs.stat(filePath);
      return { size: stats.size, isDirectory: stats.isDirectory() };
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      this.logger.error({ path: filePath, code: err.code }, 'Failed to stat file');
      throw ioError(`Failed to stat file: ${filePath}`, err);
    }
  }
}

/**
 * File locking service to prevent race conditions on state file
 */
export class FileLockService {
  private readonly locks = new Map<string, () => Promise<void>>();

  constructor(private readonly logger: Logger) {}

  async withLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
    const lockPath = `${filePath}.lock`;
    const dir = path.dirname(filePath);

    await fs.mkdir(dir, { recursive: true });

    try {
      await fs.writeFile(lockPath, '', { flag: 'wx' });
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'EEXIST') throw err;
    }

    let release: (() => Promise<void>) | undefined;

    try {
      this.logger.debug({ path: filePath }, 'Acquiring lock');
      release = await lock(lockPath, {
        retries: { retries: 5, factor: 2, minTimeout: 100, maxTimeout: 1000 },
        stale: 30000,
      });
      this.locks.set(filePath, release);
      this.logger.debug({ path: filePath }, 'Lock acquired');
      return await fn();
    } catch (error) {
      const err = error as Error;
      if (err.message.includes('ELOCKED')) {
        this.logger.warn({ path: filePath }, 'File locked by another process');
        throw stateLocked();
      }
      throw error;
    } finally {
      if (release) {
        try {
          await release();
          this.locks.delete(filePath);
          this.logger.debug({ path: filePath }, 'Lock released');
        } catch (error) {
          this.logger.error({ path: filePath, error }, 'Failed to release lock');
        }
      }
    }
  }

  async releaseAll(): Promise<void> {
    for (const [filePath, release] of this.locks) {
      try {
        await release();
        this.logger.debug({ path: filePath }, 'Released lock during shutdown');
      } catch (error) {
        this.logger.error({ path: filePath, error }, 'Failed to release lock during shutdown');
      }
    }
    this.locks.clear();
  }
}

/**
 * In-memory file system for testing
 */
export class InMemoryFileSystem implements FileSystem {
  private readonly files = new Map<string, string>();
  private readonly directories = new Set<string>();

  constructor(initialFiles?: Record<string, string>) {
    if (initialFiles) {
      for (const [filePath, content] of Object.entries(initialFiles)) {
        this.files.set(filePath, content);
      }
    }
  }

  async readFile(filePath: string): Promise<string> {
    const content = this.files.get(filePath);
    if (content === undefined) {
      throw ioError(`File not found: ${filePath}`);
    }
    return content;
  }

  async writeFile(filePath: string, content: string): Promise<void> {
    this.files.set(filePath, content);
  }

  async exists(filePath: string): Promise<boolean> {
    return this.files.has(filePath) || this.directories.has(filePath);
  }

  async mkdir(dirPath: string): Promise<void> {
    this.directories.add(dirPath);
  }

  async readdir(dirPath: string): Promise<string[]> {
    const results: string[] = [];
    const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;

    for (const filePath of this.files.keys()) {
      if (filePath.startsWith(prefix)) {
        const relative = filePath.slice(prefix.length);
        const firstSegment = relative.split('/')[0];
        if (firstSegment && !results.includes(firstSegment)) {
          results.push(firstSegment);
        }
      }
    }
    return results;
  }

  async stat(filePath: string): Promise<{ size: number; isDirectory: boolean }> {
    if (this.directories.has(filePath)) {
      return { size: 0, isDirectory: true };
    }
    const content = this.files.get(filePath);
    if (content === undefined) {
      throw ioError(`File not found: ${filePath}`);
    }
    return { size: content.length, isDirectory: false };
  }

  // Test helpers
  setFile(filePath: string, content: string): void {
    this.files.set(filePath, content);
  }

  clear(): void {
    this.files.clear();
    this.directories.clear();
  }
}
