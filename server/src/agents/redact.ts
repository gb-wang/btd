/**
 * Credential redaction for anything Hermes stored that reaches a browser. Messages hold
 * tool output and web content, so a key pasted into a terminal or echoed by a tool is
 * cut here, on the server, before the text leaves. The shapes follow the Hermes host's
 * own export scrubber (public-tools/export_conversation.py): bot tokens, provider keys,
 * bearer headers, KEY= assignments and private key blocks. Known secrets, such as the
 * keys this server itself holds, are removed wherever they appear.
 */

const PATTERNS: RegExp[] = [
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g,                                  // Telegram bot token
  /\bsk-(?:ant-|or-|proj-)?[A-Za-z0-9_-]{16,}\b/g,                      // OpenAI, Anthropic, OpenRouter keys
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,                                     // GitHub tokens
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,                                   // Slack tokens
  /\bAKIA[0-9A-Z]{16}\b/g,                                               // AWS access key id
  /\bAIza[0-9A-Za-z_-]{35}\b/g,                                          // Google API key
  /\bbtd_[0-9a-f]{32,}\b/gi,                                             // btd access tokens
  /(Authorization\s*:\s*(?:Bearer|Basic)\s+)[^\s"'`]+/gi,                // Authorization headers
  /(X-Hermes-Session-Token\s*[:=]\s*["']?)[^\s"'&]+/gi,
  /\b([A-Z][A-Z0-9_]*(?:API_KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)\s*[=:]\s*["']?)[^\s"']+/g, // KEY=value
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
const REPLACEMENT = '[redacted]';

/** `text` with every credential shape and every `known` secret replaced. */
export function redactSecrets(text: string, known: Iterable<string> = []): string {
  if (!text) return text;
  let out = text;
  for (const secret of known) {
    if (secret && secret.length >= 8) out = out.split(secret).join(REPLACEMENT);
  }
  for (const pattern of PATTERNS) {
    out = out.replace(pattern, (match, prefix: unknown) => typeof prefix === 'string' && match.startsWith(prefix) ? prefix + REPLACEMENT : REPLACEMENT);
  }
  return out;
}

/** Redacts every string in a JSON value, in place of the original. */
export function redactDeep<T>(value: T, known: Iterable<string> = []): T {
  if (typeof value === 'string') return redactSecrets(value, known) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, known)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, redactDeep(v, known)])) as T;
  }
  return value;
}
