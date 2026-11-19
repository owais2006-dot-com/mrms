/** Mirror of the CSV formula-injection guard, to assert its contract in tests. */
export const csvSafe = (s: string) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);
