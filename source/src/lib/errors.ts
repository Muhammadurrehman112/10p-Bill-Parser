export type ErrorCode =
  | "missing_api_key"
  | "bad_config"
  | "unreadable_image"
  | "not_a_bill"
  | "model_error"
  | "not_found"
  | "bad_request"
  | "cancelled";

const HTTP_STATUS: Record<ErrorCode, number> = {
  missing_api_key: 503,
  bad_config: 503,
  unreadable_image: 422,
  not_a_bill: 422,
  model_error: 502,
  not_found: 404,
  bad_request: 400,
  cancelled: 409,
};

/** An error whose message is safe and useful to show to helpdesk staff. */
export class AppError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = "AppError";
    this.status = HTTP_STATUS[code];
  }
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  console.error(error);
  return new AppError("model_error", "Something went wrong while processing this request. Please try again.");
}
