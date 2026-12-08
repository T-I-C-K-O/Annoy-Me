import { z } from "zod";
import { AppError, badRequest } from "./errors.js";

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");
}

/** Validates a request body (or query/params) against a shared zod schema; 400 ApiError on failure. */
export function parseInput<S extends z.ZodType>(schema: S, value: unknown, what = "request body"): z.output<S> {
  const result = schema.safeParse(value ?? {});
  if (!result.success) throw badRequest(`Invalid ${what}: ${describeIssues(result.error)}`);
  return result.data;
}

/** Validates a response against the shared contract before it leaves the API; 500 ApiError on failure. */
export function output<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(500, "invalid_response", `Response does not match the contract: ${describeIssues(result.error)}`);
  }
  return result.data;
}
