import { ingestSchema } from '@dictation/contracts';

/**
 * spec 003 FR-042: the shared worker gets the same envelope as before, with no account data.
 * The runtime keys are checked in test/integration/shared-worker.spec.ts; this test pins the
 * schema so a new key cannot be added without a contract change.
 */
describe('ingest job envelope contract (spec 003 FR-042)', () => {
  const defs = (
    ingestSchema as { $defs: Record<string, { required?: string[]; properties?: Record<string, unknown> }> }
  ).$defs;

  it('JobEnvelope has exactly jobId, type, attempt, payload', () => {
    expect(Object.keys(defs.JobEnvelope!.properties!).sort()).toEqual([
      'attempt',
      'jobId',
      'payload',
      'type',
    ]);
    expect([...defs.JobEnvelope!.required!].sort()).toEqual(['attempt', 'jobId', 'payload', 'type']);
  });

  it('no schema field names an account, a user or an email', () => {
    expect(JSON.stringify(defs.JobEnvelope)).not.toMatch(/user|email|account/i);
  });
});
