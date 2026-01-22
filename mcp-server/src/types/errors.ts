/**
 * Structured error types for the MCP server
 */

export const ErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  CONCEPT_NOT_FOUND: 'CONCEPT_NOT_FOUND',
  FLASHCARD_NOT_FOUND: 'FLASHCARD_NOT_FOUND',
  REFERENCE_NOT_FOUND: 'REFERENCE_NOT_FOUND',
  FILE_NOT_FOUND: 'FILE_NOT_FOUND',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  STATE_PARSE_ERROR: 'STATE_PARSE_ERROR',
  STATE_WRITE_ERROR: 'STATE_WRITE_ERROR',
  STATE_LOCKED: 'STATE_LOCKED',
  IO_ERROR: 'IO_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  UNKNOWN_TOOL: 'UNKNOWN_TOOL',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class McpError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
    public readonly cause?: Error
  ) {
    super(message);
    this.name = 'McpError';
    Error.captureStackTrace(this, McpError);
  }

  toJSON(): Record<string, unknown> {
    return {
      code: this.code,
      message: this.message,
      details: this.details,
    };
  }
}

// Factory functions
export const validationError = (message: string, details?: Record<string, unknown>) =>
  new McpError(ErrorCode.VALIDATION_ERROR, message, details);

export const conceptNotFound = (id: string) =>
  new McpError(ErrorCode.CONCEPT_NOT_FOUND, `Concept not found: ${id}`, { id });

export const flashcardNotFound = (id: string) =>
  new McpError(ErrorCode.FLASHCARD_NOT_FOUND, `Flashcard not found: ${id}`, { id });

export const referenceNotFound = (source: string, chapter?: string) =>
  new McpError(
    ErrorCode.REFERENCE_NOT_FOUND,
    chapter ? `Reference not found: ${source}/${chapter}` : `Reference source not found: ${source}`,
    { source, chapter }
  );

export const fileTooLarge = (path: string, size: number, maxSize: number) =>
  new McpError(
    ErrorCode.FILE_TOO_LARGE,
    `File exceeds size limit: ${path} (${size} bytes > ${maxSize} bytes). Use pagination or request a specific section.`,
    { path, size, maxSize }
  );

export const stateParseError = (message: string, cause?: Error) =>
  new McpError(ErrorCode.STATE_PARSE_ERROR, `Failed to parse state: ${message}`, undefined, cause);

export const stateWriteError = (message: string, cause?: Error) =>
  new McpError(ErrorCode.STATE_WRITE_ERROR, `Failed to write state: ${message}`, undefined, cause);

export const stateLocked = () =>
  new McpError(ErrorCode.STATE_LOCKED, 'State file is locked. Try again later.');

export const ioError = (message: string, cause?: Error) =>
  new McpError(ErrorCode.IO_ERROR, message, undefined, cause);

export const unknownTool = (name: string) =>
  new McpError(ErrorCode.UNKNOWN_TOOL, `Unknown tool: ${name}`, { name });

export const internalError = (message: string, cause?: Error) =>
  new McpError(ErrorCode.INTERNAL_ERROR, message, undefined, cause);

// Type guards with proper type predicates
export function isMcpError(error: unknown): error is McpError {
  return error instanceof McpError;
}

type NotFoundCode =
  | typeof ErrorCode.CONCEPT_NOT_FOUND
  | typeof ErrorCode.FLASHCARD_NOT_FOUND
  | typeof ErrorCode.REFERENCE_NOT_FOUND
  | typeof ErrorCode.FILE_NOT_FOUND;

export function isNotFoundError(error: unknown): error is McpError & { code: NotFoundCode } {
  return isMcpError(error) && (
    error.code === ErrorCode.CONCEPT_NOT_FOUND ||
    error.code === ErrorCode.FLASHCARD_NOT_FOUND ||
    error.code === ErrorCode.REFERENCE_NOT_FOUND ||
    error.code === ErrorCode.FILE_NOT_FOUND
  );
}
