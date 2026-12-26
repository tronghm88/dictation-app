import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Spec 013 T015: every online AI call goes through `AiUsageService`, so it is limited and recorded. */
const SRC = path.resolve(__dirname, '../../src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('the only gate to an online AI (spec 013 SC-002)', () => {
  it('is the only code outside the adapters that asks a provider', () => {
    const callers = sourceFiles(SRC)
      .filter((file) => /\bgenerateJson\s*\(/.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file))
      .filter((file) => !file.startsWith('ai/') && !file.startsWith('ai-usage/'));

    expect(callers).toEqual([]);
  });
});
