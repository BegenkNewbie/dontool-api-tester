export const TRANSPORT_ERROR_CODES = [
  'CORS_OR_NETWORK',
  'POLICY_DENIED',
  'AGENT_UNPAIRED',
  'TIMEOUT',
  'CANCELLED',
  'RESPONSE_LIMIT',
  'INVALID_TEMPLATE',
  'TLS_ERROR',
] as const;

export type TransportErrorCode = (typeof TRANSPORT_ERROR_CODES)[number];

export class ApiSpaceError extends Error {
  public readonly code: TransportErrorCode | 'VALIDATION_ERROR' | 'UNRESOLVED_VARIABLES';
  public readonly details?: Record<string, unknown>;

  constructor(
    code: TransportErrorCode | 'VALIDATION_ERROR' | 'UNRESOLVED_VARIABLES',
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiSpaceError';
    this.code = code;
    this.details = details;
  }
}
