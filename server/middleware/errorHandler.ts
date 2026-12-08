import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

export class AppError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} does not exist`,
  });
}

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const bodyParserError = err as Error & { status?: unknown; type?: unknown };
  const isMalformedJson =
    bodyParserError.type === 'entity.parse.failed' && bodyParserError.status === 400;
  const statusCode = err instanceof AppError ? err.statusCode : isMalformedJson ? 400 : 500;
  const message =
    isMalformedJson
      ? 'Malformed JSON request body'
      : statusCode >= 500 && config.isProduction
        ? 'Internal Server Error'
        : err.message;

  if (statusCode >= 500) {
    console.error('[Server Error]', err);
  }

  res.status(statusCode).json({
    error: statusCode >= 500 ? 'Internal Server Error' : 'Request Error',
    message,
  });
}
