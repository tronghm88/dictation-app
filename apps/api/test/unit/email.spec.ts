import { maskEmail, normalizeEmail } from '../../src/auth/email';

describe('normalizeEmail (spec 003 FR-003)', () => {
  it('trims and lower-cases', () => {
    expect(normalizeEmail('  New@Example.COM ')).toBe('new@example.com');
  });

  it('keeps the inside unchanged', () => {
    expect(normalizeEmail('a.b+c@x.io')).toBe('a.b+c@x.io');
  });
});

describe('maskEmail (spec 003 R7)', () => {
  it('keeps the first letter and the domain', () => {
    expect(maskEmail('anna@example.com')).toBe('a***@example.com');
  });

  it('masks a one-letter local part', () => {
    expect(maskEmail('a@example.com')).toBe('a***@example.com');
  });

  it('normalizes before masking', () => {
    expect(maskEmail(' Spam@Example.com ')).toBe('s***@example.com');
  });

  it('never returns the input when there is no @', () => {
    expect(maskEmail('not-an-email')).toBe('***');
    expect(maskEmail('')).toBe('***');
  });
});
