import { AppError } from './errors.js';

const FRIENDLY: Record<string, string> = {
  users_username_uq: 'This username is already taken.',
  users_email_uq: 'This email address is already used by another user.',
  sections_code_uq: 'A section with this code already exists.',
  units_code_uq: 'A unit with this code already exists.',
  units_section_number_uq: 'This unit number already exists in the section.',
  tenants_cnic_uq: 'A tenant with this CNIC already exists.',
  contracts_no_uq: 'This contract number already exists.',
  contracts_one_active_per_unit: 'This unit already has an active contract.',
  rent_records_unit_period_uq: 'Rent for this unit and month has already been generated.',
  payments_receipt_uq: 'This receipt number already exists.',
  payments_reverses_uq: 'This payment has already been reversed.',
  roles_code_key: 'A role with this code already exists.',
};

/** Translate PostgreSQL errors into safe, user-readable AppErrors. Raw DB text is never returned to the client. */
export function translateDbError(err: unknown): AppError | null {
  const e = err as { code?: string; constraint?: string };
  if (!e || typeof e.code !== 'string') return null;
  switch (e.code) {
    case '23505': return new AppError(409, 'DUPLICATE', (e.constraint && FRIENDLY[e.constraint]) || 'A record with the same unique value already exists.');
    case '23514': return new AppError(400, 'CHECK_FAILED', 'One of the values is outside the allowed range or format.');
    case '23502': return new AppError(400, 'REQUIRED', 'A required value is missing.');
    case '23503': return new AppError(409, 'IN_USE', 'This record is referenced by other records and cannot be changed this way.');
    case '23P01': return new AppError(409, 'OVERLAP', 'The dates overlap with an existing record.');
    case '23000': return new AppError(409, 'PROTECTED', 'This record is protected by data-integrity rules and cannot be changed this way.');
    case '40001':
    case '40P01': return new AppError(503, 'RETRY', 'The system was busy. Please try again.');
    default: return null;
  }
}
