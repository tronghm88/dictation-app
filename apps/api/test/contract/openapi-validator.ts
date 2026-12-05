import fs from 'node:fs';
import path from 'node:path';
import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

/**
 * Contract-test helper: validates a response body against the schema declared in
 * packages/contracts/openapi.yaml for (method, path template, status, content type).
 * OpenAPI 3.1 schemas are JSON Schema 2020-12, so Ajv's 2020 build is used.
 */

export const OPENAPI_PATH = path.resolve(__dirname, '../../../../packages/contracts/openapi.yaml');
const DOC_ID = 'urn:dictation:openapi';

type Json = Record<string, unknown>;

let cached: { doc: Json; ajv: Ajv2020; validators: Map<string, ValidateFunction> } | undefined;

function load(): NonNullable<typeof cached> {
  if (cached) return cached;
  const doc = parse(fs.readFileSync(OPENAPI_PATH, 'utf8')) as Json;
  // strict: false because the document has OpenAPI keywords (paths, responses, ...) around the schemas.
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false });
  addFormats(ajv);
  ajv.addSchema({ ...doc, $id: DOC_ID });
  cached = { doc, ajv, validators: new Map() };
  return cached;
}

const escapePointer = (s: string): string => s.replace(/~/g, '~0').replace(/\//g, '~1');

function getAt(doc: Json, pointer: string): unknown {
  return pointer
    .split('/')
    .slice(1)
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Json)[key] : undefined), doc);
}

export interface ContractResult {
  valid: boolean;
  errors: ErrorObject[];
}

export interface ResponseLike {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

/**
 * Validates `body` for an operation. `pathTemplate` is the OpenAPI path without the `/api`
 * server prefix, for example `/auth/login` or `/devices/{id}/revoke`.
 */
export function validateResponse(
  method: string,
  pathTemplate: string,
  status: number,
  body: unknown,
  contentType = 'application/json',
): ContractResult {
  const { doc, ajv, validators } = load();
  const opPointer = `/paths/${escapePointer(pathTemplate)}/${method.toLowerCase()}`;
  if (!getAt(doc, opPointer)) throw new Error(`OpenAPI has no operation ${method.toUpperCase()} ${pathTemplate}`);

  let responsePointer = `${opPointer}/responses/${status}`;
  let response = getAt(doc, responsePointer) as Json | undefined;
  if (!response) throw new Error(`OpenAPI ${method.toUpperCase()} ${pathTemplate} does not declare status ${status}`);
  if (typeof response.$ref === 'string') {
    responsePointer = response.$ref.replace(/^#/, '');
    response = getAt(doc, responsePointer) as Json | undefined;
    if (!response) throw new Error(`Unresolved response $ref in ${opPointer}`);
  }

  const content = response.content as Json | undefined;
  if (!content) {
    const empty = body === undefined || body === '' || (typeof body === 'object' && body !== null && Object.keys(body).length === 0);
    return empty
      ? { valid: true, errors: [] }
      : { valid: false, errors: [{ message: `status ${status} declares no body` } as ErrorObject] };
  }
  const mediaType = contentType.split(';')[0]!.trim();
  if (!content[mediaType]) {
    throw new Error(`${method.toUpperCase()} ${pathTemplate} ${status} has no content type ${mediaType}`);
  }

  const schemaPointer = `${responsePointer}/content/${escapePointer(mediaType)}/schema`;
  let validate = validators.get(schemaPointer);
  if (!validate) {
    validate = ajv.compile({ $ref: `${DOC_ID}#${schemaPointer}` });
    validators.set(schemaPointer, validate);
  }
  const valid = validate(body) as boolean;
  return { valid, errors: valid ? [] : [...(validate.errors ?? [])] };
}

/** Throws a readable error when a supertest response does not match the contract. */
export function expectMatchesContract(res: ResponseLike, method: string, pathTemplate: string): void {
  const header = res.headers['content-type'];
  const contentType = (Array.isArray(header) ? header[0] : header) ?? 'application/json';
  const result = validateResponse(method, pathTemplate, res.status, res.body, contentType);
  if (!result.valid) {
    const details = result.errors.map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`).join('; ');
    throw new Error(`Response ${method.toUpperCase()} ${pathTemplate} ${res.status} breaks the contract: ${details}`);
  }
}
