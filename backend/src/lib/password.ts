import argon2 from 'argon2';
import { badRequest } from './errors.js';

const OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (plain: string) => argon2.hash(plain, OPTS);

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try { return await argon2.verify(hash, plain); } catch { return false; }
}

// Used to keep response time equal when a username does not exist (prevents user enumeration by timing).
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(plain: string) {
  dummyHash ??= hashPassword('dummy-password-for-timing');
  await verifyPassword(await dummyHash, plain);
}

export const MIN_PASSWORD_LENGTH = 10;

export function assertPasswordPolicy(password: string, context: { username?: string; email?: string } = {}) {
  const problems: string[] = [];
  if (password.length < MIN_PASSWORD_LENGTH) problems.push(`be at least ${MIN_PASSWORD_LENGTH} characters long`);
  if (password.length > 128) problems.push('be no more than 128 characters long');
  if (!/[a-z]/i.test(password) || !/[0-9]/.test(password)) problems.push('include both letters and numbers');
  if (context.username && password.toLowerCase().includes(context.username.toLowerCase())) problems.push('not contain your username');
  if (problems.length) throw badRequest(`Password must ${problems.join(', ')}.`, { field: 'password' });
}
