// Shapes of secrets that must never reach git, logs or prompt logs.
// Each rule: { label, re } where re is global. Used by scripts/check-secrets.mjs
// and the local prompt-log hook. No dependencies.

const KEYWORDS = '(?:priv(?:ate)?|secret|mnemonic|seed|signer|deployer|wallet|operator)[_ -]?(?:key)?';

export const SECRET_RULES = [
  { label: 'PEM private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { label: 'Hedera ED25519 DER private key', re: /\b302e020100300506032b657004220420[0-9a-fA-F]{64}\b/g },
  { label: 'Hedera ECDSA DER private key', re: /\b3030020100300706052b8104000a04220420[0-9a-fA-F]{64}\b/g },
  // A 32-byte hex value next to a key-ish word. Bare tx hashes are not flagged.
  { label: 'private key next to key word', re: new RegExp(`${KEYWORDS}["'\\s:=]{1,6}(?:0x)?[0-9a-fA-F]{64}\\b`, 'gi') },
  { label: 'seed phrase', re: /(?:mnemonic|seed phrase|recovery phrase|secret phrase)["'\s:=]{1,6}(?:[a-z]{3,8}[ \t]+){11,23}[a-z]{3,8}\b/gi },
  { label: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g },
  { label: 'sk- style API key', re: /\bsk-(?:[a-z]{2,5}-)?[A-Za-z0-9_-]{20,}/g },
  { label: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { label: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { label: 'Stripe key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}/g },
  { label: 'keyed RPC URL', re: /https?:\/\/[^\s"'`<>]*(?:alchemy\.com\/v2\/|infura\.io\/v3\/|quiknode\.pro\/|\.blastapi\.io\/|rpc\.ankr\.com\/[a-z_]+\/)[A-Za-z0-9_-]{16,}/gi },
  {
    label: 'secret assigned in code/config',
    re: /\b[A-Z0-9_]*(?:SECRET|PRIVATE_KEY|API_KEY|AUTH_TOKEN|ACCESS_TOKEN|PASSWORD|MNEMONIC)[A-Z0-9_]*\s*[:=]\s*["']?(?![$<{]|process\.env|import\.meta|your|xxx|changeme|example|placeholder|none|null|undefined|true|false)[^\s"'#,;)]{16,}/g,
  },
];

export function findSecrets(text) {
  const hits = [];
  for (const { label, re } of SECRET_RULES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      hits.push({ label, index: m.index, length: m[0].length });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return hits;
}

export function maskSecrets(text) {
  let out = text;
  for (const { label, re } of SECRET_RULES) {
    re.lastIndex = 0;
    out = out.replace(re, `[masked: ${label}]`);
  }
  return out;
}

// Show where a hit is without echoing the secret: first 4 chars + length.
export function redactPreview(s) {
  return `${s.slice(0, 4)}… (${s.length} chars)`;
}
