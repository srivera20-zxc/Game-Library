/**
 * Turns any thrown value into one line that is safe to show and log.
 * Network errors can carry URLs with tokens, so those parts are removed.
 */
export function describeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : ''
  const clean = raw
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[link]')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\b(?:bearer|basic|eg1)\s+\S+/gi, '[removed]')
    // Epic tokens start with eg1~, and Steam's are JSON web tokens. Cookies hold them percent-encoded.
    .replace(/(?:eg1(?:~|%7e)|eyJ)[\w\-.~+/=%|]+/gi, '[removed]')
    .replace(/\b((?:authorization|exchange)_?code|steam(?:loginsecure|refresh\w*)|session_?id|sid)["']?\s*[=:]\s*["']?[^\s"'&,;}]+/gi, '$1 [removed]')
    .replace(/\bcode=[^\s"'&,;}]+/gi, 'code [removed]')
    .replace(/\b([\w-]*(?:token|key|secret|password|steamid|account_?id))["']?\s*[=:]\s*["']?[^\s"'&,}]+/gi, '$1 [removed]')
    .replace(/(?<!\d)\d{17}(?!\d)/g, '[removed]')
    .replace(/[A-Za-z0-9_\-.+/=~%]{32,}/g, '[removed]')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return 'Unknown error.'
  return clean.length > 200 ? `${clean.slice(0, 197)}...` : clean
}
