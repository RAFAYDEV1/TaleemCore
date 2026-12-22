import crypto from 'node:crypto';

export type PakistaniGatewayProvider = 'jazzcash' | 'easypaisa' | '1bill';

// Fallback HMAC secret for the built-in checkout. Must be stable across restarts and instances,
// so it comes from the env; a random per-boot key is allowed only outside production.
const EPHEMERAL_GATEWAY_SECRET = crypto.randomBytes(32).toString('hex');
export function fallbackSecret(): string {
  if (process.env.GATEWAY_SIGNING_SECRET) return process.env.GATEWAY_SIGNING_SECRET;
  if (process.env.NODE_ENV === 'production') throw new Error('GATEWAY_SIGNING_SECRET must be set in production.');
  return EPHEMERAL_GATEWAY_SECRET;
}

export interface GatewayChannelFlags {
  jazzcashConfigured: boolean;
  easypaisaConfigured: boolean;
  bank1LinkConfigured: boolean;
}

export function resolveGatewayFlags(raw?: Partial<GatewayChannelFlags> | null): {
  jazzcashEnabled: boolean;
  easypaisaEnabled: boolean;
  oneBillEnabled: boolean;
  liveSecretsLinked: {
    jazzcash: boolean;
    easypaisa: boolean;
    oneBill: boolean;
  };
} {
  // Built-in checkout & 1-Bill settlement are active by default so schools/parents can pay immediately,
  // unless an administrator explicitly disables a channel or live merchant keys are supplied.
  const hasAnyExplicitTrue = Boolean(
    raw?.jazzcashConfigured || raw?.easypaisaConfigured || raw?.bank1LinkConfigured,
  );
  const allUnconfiguredDefault = !raw || (!raw.jazzcashConfigured && !raw.easypaisaConfigured && !raw.bank1LinkConfigured && !hasAnyExplicitTrue);

  return {
    jazzcashEnabled: allUnconfiguredDefault ? true : Boolean(raw?.jazzcashConfigured),
    easypaisaEnabled: allUnconfiguredDefault ? true : Boolean(raw?.easypaisaConfigured),
    oneBillEnabled: allUnconfiguredDefault ? true : Boolean(raw?.bank1LinkConfigured),
    liveSecretsLinked: {
      jazzcash: Boolean(process.env.JAZZCASH_MERCHANT_ID && process.env.JAZZCASH_INTEGRITY_SALT),
      easypaisa: Boolean(process.env.EASYPAISA_STORE_ID && process.env.EASYPAISA_HASH_KEY),
      oneBill: Boolean(process.env.ONEBILL_PREFIX && process.env.ONEBILL_API_SECRET),
    },
  };
}

/**
 * Normalizes Pakistani mobile numbers (03XXXXXXXXX / +923XXXXXXXXX / 923XXXXXXXXX) to 03XXXXXXXXX
 * required by JazzCash MWALLET & Easypaisa MA APIs.
 */
export function normalizePakistaniMobile(input: string): string | null {
  const digits = String(input || '').replace(/\D+/g, '');
  if (/^03\d{9}$/.test(digits)) return digits;
  if (/^923\d{9}$/.test(digits)) return `0${digits.slice(2)}`;
  if (/^3\d{9}$/.test(digits)) return `0${digits}`;
  return null;
}

/**
 * Generates a deterministic 20-digit Pakistani 1-Bill / 1Link Consumer Number for any fee challan.
 * Prefix 10042 (school biller code) + 15 numeric digits derived from SHA-256(invoiceId:invoiceNumber).
 */
export function deriveOneBillConsumerId(invoiceNumber: string, invoiceId: string): string {
  const prefix = (process.env.ONEBILL_PREFIX || '10042').replace(/\D+/g, '').slice(0, 6).padEnd(5, '0');
  const digest = crypto
    .createHash('sha256')
    .update(`${invoiceId}:${invoiceNumber}`)
    .digest('hex');

  let numeric = '';
  for (let i = 0; i < digest.length && numeric.length < 20 - prefix.length; i += 2) {
    const byteVal = parseInt(digest.slice(i, i + 2), 16);
    numeric += String(byteVal % 100).padStart(2, '0');
  }
  return `${prefix}${numeric}`.slice(0, 20);
}

function getProviderSigningSecret(provider: PakistaniGatewayProvider): string {
  if (provider === 'jazzcash' && process.env.JAZZCASH_INTEGRITY_SALT) {
    return process.env.JAZZCASH_INTEGRITY_SALT;
  }
  if (provider === 'easypaisa' && process.env.EASYPAISA_HASH_KEY) {
    return process.env.EASYPAISA_HASH_KEY;
  }
  if (provider === '1bill' && process.env.ONEBILL_API_SECRET) {
    return process.env.ONEBILL_API_SECRET;
  }
  return fallbackSecret();
}

/**
 * Computes JazzCash-compatible HMAC-SHA256 secure hash over sorted non-empty fields.
 */
export function computeJazzCashSecureHash(fields: Record<string, string>): string {
  const secret = getProviderSigningSecret('jazzcash');
  const sortedKeys = Object.keys(fields)
    .filter((k) => fields[k] !== undefined && fields[k] !== '')
    .sort();
  const payload = [secret, ...sortedKeys.map((k) => fields[k])].join('&');
  return crypto.createHmac('sha256', secret).update(payload).digest('hex').toUpperCase();
}

/**
 * Computes Easypaisa-compatible HMAC-SHA256 request hash.
 */
export function computeEasypaisaHash(fields: Record<string, string>): string {
  const secret = getProviderSigningSecret('easypaisa');
  const sortedKeys = Object.keys(fields).sort();
  const payload = sortedKeys.map((k) => `${k}=${fields[k]}`).join('&');
  return crypto.createHmac('sha256', secret).update(payload).digest('hex').toUpperCase();
}

export interface CheckoutSessionPayload {
  paymentId: string;
  paymentReference: string;
  invoiceId: string;
  organizationId: string;
  provider: PakistaniGatewayProvider;
  amount: string;
  exp: number;
}

export function signCheckoutSession(payload: Omit<CheckoutSessionPayload, 'exp'>, ttlSeconds = 1800): string {
  const full: CheckoutSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getProviderSigningSecret(payload.provider))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyCheckoutSession(
  token: string,
  expectedProvider?: PakistaniGatewayProvider,
): CheckoutSessionPayload | null {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as CheckoutSessionPayload;
    if (!decoded || !decoded.paymentId || !decoded.invoiceId || !decoded.organizationId || !decoded.provider) {
      return null;
    }
    if (expectedProvider && decoded.provider !== expectedProvider) return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;

    const expectedSig = crypto
      .createHmac('sha256', getProviderSigningSecret(decoded.provider))
      .update(encoded)
      .digest('base64url');

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function getProviderDisplayName(provider: PakistaniGatewayProvider): string {
  if (provider === 'jazzcash') return 'JazzCash (MWallet / Card)';
  if (provider === 'easypaisa') return 'Easypaisa Mobile Account';
  return '1-Bill / 1Link Invoice';
}
