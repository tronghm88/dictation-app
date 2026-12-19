import { maskEmail, maskEmailForModerator, normalizeEmail, reporterLabel, savedByLabel } from '../../src/auth/email';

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

describe('maskEmailForModerator (spec 005 FR-034, research R9)', () => {
  it('keeps only the first character of the local part and the domain', () => {
    expect(maskEmailForModerator('anna@gmail.com')).toBe('a***@gmail.com');
  });

  it('never shows a whole short local part (security review 005 L1)', () => {
    expect(maskEmailForModerator('a@gmail.com')).toBe('a***@gmail.com');
    expect(maskEmailForModerator('ab@example.com')).toBe('a***@example.com');
    expect(maskEmailForModerator('abc@example.com')).toBe('a***@example.com');
    for (const email of ['a@x.io', 'ab@x.io', 'abc@x.io']) {
      expect(maskEmailForModerator(email)).not.toContain(email);
    }
  });

  it('normalizes before masking and never returns the full address', () => {
    expect(maskEmailForModerator(' Minh.Tran@Example.COM ')).toBe('m***@example.com');
    expect(maskEmailForModerator('minh.tran@example.com')).not.toContain('minh.tran');
  });

  it('answers *** when there is no @ or no local part', () => {
    expect(maskEmailForModerator('not-an-email')).toBe('***');
    expect(maskEmailForModerator('@example.com')).toBe('***');
    expect(maskEmailForModerator('')).toBe('***');
  });

  it('does not change the audit mask', () => {
    expect(maskEmail('anna@gmail.com')).toBe('a***@gmail.com');
  });
});

describe('reporterLabel (spec 005 FR-034)', () => {
  it("is the reporter's name when they have one", () => {
    expect(reporterLabel('Minh', 'minh@example.com')).toBe('Minh');
  });

  it('is the masked email when the reporter has no name', () => {
    expect(reporterLabel(null, 'anna@gmail.com')).toBe('a***@gmail.com');
    expect(reporterLabel('   ', 'anna@gmail.com')).toBe('a***@gmail.com');
  });
});

describe('savedByLabel (spec 005 FR-034a)', () => {
  const moderator = { kind: 'moderator' as const, displayName: 'Minh', email: 'minh@example.com' };
  const unnamed = { kind: 'moderator' as const, displayName: null, email: 'anna@gmail.com' };
  const admin = { kind: 'admin' as const, email: 'owner@example.com' };

  it('is null when the timeline was never saved', () => {
    expect(savedByLabel(null, 'moderator')).toBeNull();
    expect(savedByLabel(null, 'admin')).toBeNull();
  });

  it('shows moderators the name, "Moderator" without a name, or "Admin" — never an email', () => {
    expect(savedByLabel(moderator, 'moderator')).toBe('Minh');
    expect(savedByLabel(unnamed, 'moderator')).toBe('Moderator');
    expect(savedByLabel(admin, 'moderator')).toBe('Admin');
    for (const actor of [moderator, unnamed, admin]) expect(savedByLabel(actor, 'moderator')).not.toContain('@');
  });

  it('shows the admin the full email of a moderator, or "Admin"', () => {
    expect(savedByLabel(moderator, 'admin')).toBe('minh@example.com');
    expect(savedByLabel(unnamed, 'admin')).toBe('anna@gmail.com');
    expect(savedByLabel(admin, 'admin')).toBe('Admin');
  });

  it('falls back to "Moderator" when the saver account no longer exists', () => {
    const gone = { kind: 'moderator' as const, displayName: null, email: null };
    expect(savedByLabel(gone, 'moderator')).toBe('Moderator');
    expect(savedByLabel(gone, 'admin')).toBe('Moderator');
  });
});
