/** Money is handled as integer paisa (BigInt) whenever JS must do arithmetic. API values are decimal strings. */
export function toPaisa(v: string | number): bigint {
  const s = String(v).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Invalid money value: ${s}`);
  const neg = s.startsWith('-'); const [i, f = ''] = s.replace('-', '').split('.');
  const p = BigInt(i!) * 100n + BigInt(f.padEnd(2, '0'));
  return neg ? -p : p;
}
export function fromPaisa(p: bigint): string {
  const neg = p < 0n; const a = neg ? -p : p;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
export const moneySchemaRegex = /^\d{1,12}(\.\d{1,2})?$/;
