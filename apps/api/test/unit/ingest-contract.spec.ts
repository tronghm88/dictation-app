import {
  CURRENT_INGEST_CONTRACT_MAJOR,
  parseContractMajor,
  supportedIngestMajors,
} from '../../src/devices/ingest-contract';
import { USER_CODE_ALPHABET, USER_CODE_LENGTH, generateUserCode } from '../../src/devices/device-flow.service';

// Loaded through jest's moduleNameMapper (TS source), so no contracts build is needed.
const { INGEST_CONTRACT_MAJOR } = jest.requireActual<{ INGEST_CONTRACT_MAJOR: number }>('@dictation/contracts');

describe('ingest contract version (research R2)', () => {
  it('matches the major version published by @dictation/contracts', () => {
    expect(CURRENT_INGEST_CONTRACT_MAJOR).toBe(INGEST_CONTRACT_MAJOR);
  });

  it('accepts the current and the previous major', () => {
    expect(supportedIngestMajors(1)).toEqual([1]);
    expect(supportedIngestMajors(2)).toEqual([2, 1]);
    expect(supportedIngestMajors(5)).toEqual([5, 4]);
  });

  it.each([
    ['1', 1],
    ['1.3', 1],
    [' 2 ', 2],
    [['3', '1'], 3],
    [undefined, null],
    ['', null],
    ['v1', null],
    ['1;2', null],
  ])('parses %p as %p', (header, expected) => {
    expect(parseContractMajor(header as string | string[] | undefined)).toBe(expected);
  });
});

describe('device user code', () => {
  it('has 8 characters from the unambiguous alphabet', () => {
    expect(USER_CODE_ALPHABET).toHaveLength(32);
    expect(USER_CODE_ALPHABET).not.toMatch(/[01IO]/);
    for (let i = 0; i < 200; i += 1) {
      const code = generateUserCode();
      expect(code).toHaveLength(USER_CODE_LENGTH);
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    }
  });
});
