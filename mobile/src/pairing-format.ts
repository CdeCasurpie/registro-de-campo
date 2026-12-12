export function isTechnicianAlias(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(value);
}
