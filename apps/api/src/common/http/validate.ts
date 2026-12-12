import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { ProblemException } from './problem';

/**
 * Request-body validation with JSON Schema 2020-12 (same dialect as the OpenAPI 3.1 contract).
 * Invalid input → problem (400 by default; the ingest and video contracts use 422) with an
 * `errors` list (paths and messages, never the values).
 */
const ajv = new Ajv2020({ allErrors: true, strict: true, removeAdditional: false });
addFormats(ajv);

const cache = new WeakMap<object, ValidateFunction>();

export function validateBody<T>(schema: object, body: unknown, status = 400): T {
  let validate = cache.get(schema);
  if (!validate) {
    validate = ajv.compile(schema);
    cache.set(schema, validate);
  }
  if (!validate(body)) {
    throw new ProblemException(status, {
      code: 'validation_error',
      title: 'Invalid request body',
      errors: (validate.errors ?? []).map((e) => ({
        path: e.instancePath || '/',
        message: e.message ?? 'invalid',
        keyword: e.keyword,
      })),
    });
  }
  return body as T;
}
