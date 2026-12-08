import type { ApiError } from "@kairo/shared";

/** An error that maps to an HTTP status and the shared ApiError body. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }

  toBody(): ApiError {
    return { error: { code: this.code, message: this.message } };
  }
}

export const badRequest = (message: string, code = "invalid_request") => new AppError(400, code, message);
export const notFound = (message: string, code = "not_found") => new AppError(404, code, message);
export const conflict = (message: string, code = "conflict") => new AppError(409, code, message);

/** Error thrown by a connector when the remote service rejects a call. */
export class ConnectorError extends Error {
  constructor(
    public readonly source: string,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "ConnectorError";
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
