/**
 * @fileoverview The one error type the CLI reports to the user as-is.
 *
 * @module cli/errors
 */

/** A failure with a message meant for the terminal. Exits with status 2. */
export class CliError extends Error {
  override name = "CliError";
}

/** The message of whatever was thrown, without a stack. */
export function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return String(error);
}
