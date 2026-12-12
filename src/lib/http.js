// An error with an HTTP status, safe to show its message to the caller.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const notFound = (what = 'Not found') => new HttpError(404, what);
