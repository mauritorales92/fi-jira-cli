const KEY_PATTERN = /^[A-Z][A-Z0-9]+-\d+$/;

export function normalizeIssueKey(rawKey: string): string {
  return rawKey.trim().toUpperCase();
}

export function isValidIssueKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}
