export function toMinorUnits(value: string | null | undefined): string | null {
  if (value == null) return null;
  const match = /^(-?)(\d{1,16})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error('Invalid monetary value');
  return (BigInt(match[1] + match[2] + (match[3] ?? '').padEnd(2, '0'))).toString();
}

export function fromMinorUnits(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^-?\d{1,18}$/.test(value)) throw new Error('Invalid monetary value in SharePoint');
  const minor = BigInt(value);
  const amount = (minor < 0n ? -minor : minor).toString().padStart(3, '0');
  return (minor < 0n ? '-' : '') + amount.slice(0, -2) + '.' + amount.slice(-2);
}

export function normalizeCode(value: string) {
  return value.trim().normalize('NFC').toUpperCase();
}
