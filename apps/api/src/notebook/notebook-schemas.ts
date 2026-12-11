/**
 * Request bodies of the notebook routes (contracts/public-api.openapi.yaml), as JSON Schema
 * 2020-12 for `validateBody`. No unknown properties.
 */
const uuid = { type: 'string', format: 'uuid' } as const;
const note = { type: 'string', maxLength: 500 } as const;

export const SAVE_ENTRY_SCHEMA = {
  oneOf: [
    {
      type: 'object',
      required: ['vocabItemId'],
      additionalProperties: false,
      properties: { vocabItemId: uuid, note },
    },
    {
      type: 'object',
      required: ['segmentId', 'text'],
      additionalProperties: false,
      properties: { segmentId: uuid, text: { type: 'string', minLength: 1, maxLength: 200 }, note },
    },
  ],
} as const;

export const REVIEW_SCHEMA = {
  type: 'object',
  required: ['cardId', 'remembered'],
  additionalProperties: false,
  properties: { cardId: uuid, remembered: { type: 'boolean' } },
} as const;
