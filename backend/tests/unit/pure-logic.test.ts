import { describe, it, expect } from 'vitest';
import { toPaisa, fromPaisa } from '../../src/lib/money.js';
import { addDays, addMonths, today, monthStartOf, isIsoDate } from '../../src/lib/dates.js';
import { statusFor } from '../../src/modules/rent/rentSql.js';
import { sniff } from '../../src/lib/storage.js';
import { hashPassword, verifyPassword } from '../../src/lib/password.js';

const ym = (off: number) => monthStartOf(addMonths(today(), off)).slice(0, 7);

describe('Financial Math & Paisa-Exact Precision', () => {
  it('converts decimal string to integer paisa BigInt correctly', () => {
    expect(toPaisa('25000.00')).toBe(2500000n);
    expect(toPaisa('3000')).toBe(300000n);
    expect(toPaisa('0.05')).toBe(5n);
    expect(toPaisa('0.50')).toBe(50n);
    expect(toPaisa('1234567.89')).toBe(123456789n);
  });

  it('converts integer paisa BigInt to decimal string correctly', () => {
    expect(fromPaisa(2500000n)).toBe('25000.00');
    expect(fromPaisa(300000n)).toBe('3000.00');
    expect(fromPaisa(5n)).toBe('0.05');
    expect(fromPaisa(50n)).toBe('0.50');
    expect(fromPaisa(123456789n)).toBe('1234567.89');
  });

  it('handles negative paisa values without floating point errors', () => {
    expect(toPaisa('-500.50')).toBe(-50050n);
    expect(fromPaisa(-50050n)).toBe('-500.50');
  });

  it('rejects invalid currency strings', () => {
    expect(() => toPaisa('abc')).toThrow();
    expect(() => toPaisa('12.345')).toThrow();
    expect(() => toPaisa('12,000')).toThrow();
  });

  it('Case A: Rs. 25,000 outstanding; receive Rs. 3,000; remaining must be Rs. 22,000', () => {
    const outstanding = toPaisa('25000.00');
    const payment = toPaisa('3000.00');
    const remaining = outstanding - payment;
    expect(fromPaisa(remaining)).toBe('22000.00');
    expect(statusFor(outstanding, 0n, payment)).toBe('PARTIAL');
  });

  it('Case B: Rs. 500 arrears + Rs. 3,000 current; receive Rs. 4,000; clear 3,500 and 500 advance', () => {
    const arrears = toPaisa('500.00');
    const current = toPaisa('3000.00');
    const totalDue = arrears + current; // 3500.00
    const payment = toPaisa('4000.00');

    let left = payment;
    let allocArrears = 0n;
    let allocCurrent = 0n;

    if (left > 0n) {
      allocArrears = arrears < left ? arrears : left;
      left -= allocArrears;
    }
    if (left > 0n) {
      allocCurrent = current < left ? current : left;
      left -= allocCurrent;
    }
    const surplusAdvance = left;

    expect(fromPaisa(allocArrears)).toBe('500.00');
    expect(fromPaisa(allocCurrent)).toBe('3000.00');
    expect(fromPaisa(surplusAdvance)).toBe('500.00');
    expect(fromPaisa(allocArrears + allocCurrent + surplusAdvance)).toBe('4000.00');
  });

  it('Case C: Advance credit allocation applied to future rent exactly once', () => {
    const advanceAvailable = toPaisa('500.00');
    const futureRentDue = toPaisa('3500.00');

    const applied = advanceAvailable < futureRentDue ? advanceAvailable : futureRentDue;
    const remainingAdvance = advanceAvailable - applied;
    const remainingRent = futureRentDue - applied;

    expect(fromPaisa(applied)).toBe('500.00');
    expect(fromPaisa(remainingAdvance)).toBe('0.00');
    expect(fromPaisa(remainingRent)).toBe('3000.00');
    expect(statusFor(futureRentDue, 0n, applied)).toBe('PARTIAL');
  });
});

describe('Date Utilities', () => {
  it('formats current date as YYYY-MM-DD', () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('formats ym correctly with positive and negative month offsets', () => {
    expect(ym(0)).toMatch(/^\d{4}-\d{2}$/);
    expect(ym(-1)).toMatch(/^\d{4}-\d{2}$/);
    expect(ym(1)).toMatch(/^\d{4}-\d{2}$/);
  });

  it('adds and subtracts days correctly', () => {
    expect(addDays('2026-01-01', 5)).toBe('2026-01-06');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('adds and subtracts months correctly', () => {
    expect(addMonths('2026-01-15', 1)).toBe('2026-02-15');
    expect(addMonths('2026-03-31', 1)).toBe('2026-04-30');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });
});

describe('Rent Status State Machine', () => {
  it('returns PAID when amount paid equals or exceeds total due', () => {
    expect(statusFor(300000n, 0n, 300000n)).toBe('PAID');
    expect(statusFor(300000n, 50000n, 350000n)).toBe('PAID');
    expect(statusFor(300000n, 0n, 400000n)).toBe('PAID');
    expect(statusFor(0n, 0n, 0n)).toBe('PAID');
  });

  it('returns PARTIAL when amount paid is greater than zero but less than total due', () => {
    expect(statusFor(300000n, 0n, 100000n)).toBe('PARTIAL');
    expect(statusFor(300000n, 50000n, 300000n)).toBe('PARTIAL'); // paid rent but not late fee
  });

  it('returns PENDING when amount paid is zero', () => {
    expect(statusFor(300000n, 0n, 0n)).toBe('PENDING');
  });
});

describe('File Sniffing (MIME Security)', () => {
  it('recognizes valid PDF header', () => {
    const pdfBuf = Buffer.from('%PDF-1.4 header content');
    const result = sniff(pdfBuf);
    expect(result).not.toBeNull();
    expect(result?.mime).toBe('application/pdf');
    expect(result?.ext).toBe('pdf');
  });

  it('recognizes valid JPEG header', () => {
    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const result = sniff(jpgBuf);
    expect(result).not.toBeNull();
    expect(result?.mime).toBe('image/jpeg');
    expect(result?.ext).toBe('jpg');
  });

  it('recognizes valid PNG header', () => {
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const result = sniff(pngBuf);
    expect(result).not.toBeNull();
    expect(result?.mime).toBe('image/png');
    expect(result?.ext).toBe('png');
  });

  it('rejects executable scripts or disguised files', () => {
    const exeBuf = Buffer.from('MZ executable disguised as pdf');
    expect(sniff(exeBuf)).toBeNull();

    const scriptBuf = Buffer.from('<script>alert("xss")</script>');
    expect(sniff(scriptBuf)).toBeNull();
  });
});

describe('Password Hashing (Argon2id)', () => {
  it('hashes passwords and verifies correctly', async () => {
    const password = 'HammadSecurePassword2026!';
    const hash = await hashPassword(password);
    expect(hash).toMatch(/^\$argon2id\$/);

    const valid = await verifyPassword(hash, password);
    expect(valid).toBe(true);

    const invalid = await verifyPassword(hash, 'WrongPassword!');
    expect(invalid).toBe(false);
  });
});
