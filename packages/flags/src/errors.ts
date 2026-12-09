/**
 * Thrown when a flag can not be evaluated and has no `defaultValue`.
 */
export class FlagEvaluationError extends Error {
  readonly flagKey: string;
  /**
   * An OpenFeature error code, e.g. `FLAG_NOT_FOUND`.
   */
  readonly code: string;

  constructor(
    flagKey: string,
    code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`flags: Could not evaluate flag "${flagKey}": ${message}`, options);
    this.name = 'FlagEvaluationError';
    this.flagKey = flagKey;
    this.code = code;
  }
}
