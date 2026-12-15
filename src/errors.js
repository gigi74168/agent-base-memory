export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}
export const badRequest = (msg, code = 'bad_request') => new HttpError(400, code, msg);
export const notFound = (msg = 'Introuvable', code = 'not_found') => new HttpError(404, code, msg);
export const conflict = (msg, extra) => new HttpError(409, 'conflict', msg, extra);
