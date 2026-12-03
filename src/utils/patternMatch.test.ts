import { describe, expect, it } from 'vitest';
import {
  findMatchedDirectoryKeyword,
  matchesPattern,
  matchesScanPatterns,
  parsePatternList,
} from './patternMatch';

describe('patternMatch', () => {
  it('parses comma, semicolon, and newline separated pattern lists', () => {
    expect(parsePatternList('**/*.pdf, *.csv;\n*chase*.ofx')).toEqual([
      '**/*.pdf',
      '*.csv',
      '*chase*.ofx',
    ]);
  });

  it('matches globs, nested paths, Windows backslashes, and regex patterns', () => {
    expect(matchesPattern('VISA\\2025\\statement_01.pdf', '**/*.pdf')).toBe(true);
    expect(matchesPattern('VISA/2025/statement_01.csv', '**/*.pdf')).toBe(false);
    expect(matchesPattern('2024/chase_jan.csv', '20??/*chase*.csv')).toBe(true);
    expect(matchesPattern('tax_receipt_2025.pdf', '*receipt*')).toBe(true);
    expect(matchesPattern('2024/stmt.pdf', 'regex:^20(1[0-9]|2[0-6])/.*\\.pdf$')).toBe(true);
  });

  it('matches directory keywords without matching filename', () => {
    expect(findMatchedDirectoryKeyword('VISA/2025/stmt.pdf', ['VISA', 'Mastercard'])).toBe('VISA');
    expect(findMatchedDirectoryKeyword('Other/VISA_stmt.pdf', ['VISA'])).toBeNull();
  });

  it('enforces include, exclude, and directory keyword constraints together', () => {
    expect(
      matchesScanPatterns(
        'VISA/2025/stmt.pdf',
        '**/*.pdf',
        '*tax*, *receipt*',
        ['VISA', 'Mastercard'],
        true
      )
    ).toBe(true);

    expect(
      matchesScanPatterns(
        'VISA/2025/tax_receipt.pdf',
        '**/*.pdf',
        '*tax*, *receipt*',
        ['VISA'],
        true
      )
    ).toBe(false);

    expect(
      matchesScanPatterns(
        'Checking/2025/stmt.pdf',
        '**/*.pdf',
        '',
        ['VISA', 'Mastercard'],
        true
      )
    ).toBe(false);
  });
});
