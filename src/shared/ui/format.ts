export function day(value: unknown) {
  return value == null ? '—' : value instanceof Date ? value.toISOString().slice(0,10) : String(value).slice(0,10);
}
