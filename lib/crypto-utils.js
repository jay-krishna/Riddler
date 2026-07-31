/**
 * crypto-utils.js
 * Password-based encryption / decryption using the browser's Web Crypto API.
 *
 * Scheme:
 *   - Key derivation: PBKDF2 (HMAC-SHA-256) -> 256-bit AES-GCM key
 *   - Encryption:     AES-256-GCM (authenticated; the GCM tag is appended
 *                     to the ciphertext by the Web Crypto API automatically)
 *   - Randomness:     a fresh salt and IV are generated for every encrypt()
 *
 * Output format (before Base64):
 *   [ version : 1 byte ][ iterations : 4 bytes BE ][ salt : 16 ][ iv : 12 ][ ciphertext + tag : N ]
 *
 * The whole thing is Base64-encoded into ONE string. To decrypt you need
 * only that string and the password — everything else (salt, IV, iteration
 * count) travels inside it. Embedding the iteration count is also what makes
 * ADAPTIVE iterations work: encrypt() benchmarks PBKDF2 on the current device
 * (via performance.now(), no permissions) and picks the strongest count that
 * fits a time budget. A phone and a laptop can pick different counts, and each
 * blob still decrypts anywhere because the count is read back from the header.
 *
 * Usage:
 *   import { encrypt, decrypt } from './crypto-utils.js';
 *   const packed = await encrypt('secret message', 'my-password'); // adaptive
 *   const text   = await decrypt(packed, 'my-password');
 *
 *   // Opt out of calibration (fixed count) or force a specific count:
 *   await encrypt(msg, pw, { adaptive: false });      // uses DEFAULT_ITERATIONS
 *   await encrypt(msg, pw, { iterations: 600_000 });  // explicit override
 *
 * Or via a plain <script type="module"> — the functions are also exposed
 * on window.PasswordCrypto for convenience.
 */

// --- Parameters -------------------------------------------------------------

// PBKDF2 iterations. OWASP suggests 600,000 for PBKDF2-HMAC-SHA256; on
// low-end phones that adds noticeable latency to key derivation, so this
// default is tuned to stay responsive on mobile while staying well above
// the 300,000 floor. Raise it (e.g. 600000) for higher-value secrets if
// your target devices can absorb the cost — old ciphertexts still decrypt.
const DEFAULT_ITERATIONS = 310_000; // fallback when adaptive is disabled
const MIN_ITERATIONS = 300_000;     // hard floor, adaptive never goes below this

// --- Adaptive calibration knobs --------------------------------------------
// Time budget (ms) allowed for a single key derivation. Adaptive mode picks
// the largest iteration count that fits this budget on the current device.
const TARGET_DERIVATION_MS = 500;
// Ceiling for the adaptive count. This bounds worst-case DECRYPTION cost on a
// weak device when a blob was encrypted on a much faster one (the count is
// stored in the blob, so a slow phone must run whatever count was chosen).
const MAX_ITERATIONS = 1_000_000;
// Reference count used only for the benchmark. PBKDF2 time scales linearly
// with iterations, so we measure this and extrapolate to the budget.
const CALIBRATION_SAMPLE = 100_000;

// Cached per page load so calibration runs at most once.
let _cachedIterations = null;

const VERSION = 1;      // format version byte, for forward compatibility
const SALT_BYTES = 16;  // 128-bit salt
const IV_BYTES = 12;    // 96-bit IV — the recommended size for AES-GCM
const KEY_BITS = 256;   // AES-256
const HEADER_BYTES = 5; // 1 (version) + 4 (iterations, uint32 BE)

// --- Base64 helpers (binary-safe) ------------------------------------------

function bytesToBase64(bytes) {
  let binary = '';
  const CHUNK = 0x8000; // avoid call-stack limits on large inputs
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// --- Key derivation ---------------------------------------------------------

/**
 * Derive a non-extractable 256-bit AES-GCM key from a password.
 * @param {string} password
 * @param {Uint8Array} salt
 * @param {number} iterations
 * @returns {Promise<CryptoKey>}
 */
async function deriveKey(password, salt, iterations) {
  const enc = new TextEncoder();

  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: KEY_BITS },
    false,               // key is not extractable
    ['encrypt', 'decrypt']
  );
}

// --- Adaptive calibration ---------------------------------------------------

/**
 * Benchmark PBKDF2 on this device and return the iteration count that best
 * fits the target time budget, clamped to [MIN_ITERATIONS, MAX_ITERATIONS]
 * and rounded to a clean multiple. Uses only performance.now() and Web Crypto,
 * so it needs no permissions and works in any secure context.
 *
 * The result is cached for the page's lifetime. Call this once at startup /
 * during idle time if you want the first encrypt() to be instant.
 *
 * @param {{ targetMs?: number, force?: boolean }} [options]
 * @returns {Promise<number>}
 */
async function calibrateIterations(options = {}) {
  const { targetMs = TARGET_DERIVATION_MS, force = false } = options;
  if (_cachedIterations !== null && !force) return _cachedIterations;

  const now = () =>
    (typeof performance !== 'undefined' && performance.now)
      ? performance.now()
      : Date.now();

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));

  // Run twice and keep the fastest sample: interference (GC, background work,
  // cold start) only ever slows a run down, so the minimum is the cleanest
  // estimate of the device's real throughput.
  let bestMs = Infinity;
  for (let i = 0; i < 2; i++) {
    const start = now();
    await deriveKey('calibration', salt, CALIBRATION_SAMPLE);
    bestMs = Math.min(bestMs, now() - start);
  }

  const iterationsPerMs = CALIBRATION_SAMPLE / Math.max(bestMs, 0.1);
  let iterations = Math.floor(iterationsPerMs * targetMs);

  // Round down to a tidy multiple, then clamp to the allowed range.
  iterations = Math.floor(iterations / 10_000) * 10_000;
  iterations = Math.max(MIN_ITERATIONS, Math.min(iterations, MAX_ITERATIONS));

  _cachedIterations = iterations;
  return iterations;
}

// --- Public API -------------------------------------------------------------

/**
 * Encrypt a UTF-8 string with a password.
 * @param {string} plaintext
 * @param {string} password
 * @param {{ iterations?: number, adaptive?: boolean }} [options]
 *   - iterations: explicit count (overrides everything else)
 *   - adaptive:   defaults to true; set false to use DEFAULT_ITERATIONS
 * @returns {Promise<string>} a single Base64 string (salt + IV + ciphertext, headered)
 */
async function encrypt(plaintext, password, options = {}) {
  if (typeof plaintext !== 'string') throw new TypeError('plaintext must be a string');
  if (typeof password !== 'string' || password.length === 0) {
    throw new TypeError('password must be a non-empty string');
  }

  let iterations = options.iterations;
  if (iterations === undefined) {
    iterations = options.adaptive === false
      ? DEFAULT_ITERATIONS
      : await calibrateIterations();
  }
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS) {
    throw new RangeError(`iterations must be an integer >= ${MIN_ITERATIONS}`);
  }

  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));

  const key = await deriveKey(password, salt, iterations);

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext))
  );

  // Build header: version (1 byte) + iterations (4 bytes, big-endian).
  const header = new Uint8Array(HEADER_BYTES);
  header[0] = VERSION;
  new DataView(header.buffer).setUint32(1, iterations, false);

  // Concatenate: header | salt | iv | ciphertext(+tag)
  const packed = new Uint8Array(
    HEADER_BYTES + SALT_BYTES + IV_BYTES + ciphertext.length
  );
  let off = 0;
  packed.set(header, off); off += HEADER_BYTES;
  packed.set(salt, off);   off += SALT_BYTES;
  packed.set(iv, off);     off += IV_BYTES;
  packed.set(ciphertext, off);

  return bytesToBase64(packed);
}

/**
 * Decrypt a Base64 string produced by encrypt().
 * @param {string} packedBase64
 * @param {string} password
 * @returns {Promise<string>} the recovered UTF-8 plaintext
 */
async function decrypt(packedBase64, password) {
  if (typeof packedBase64 !== 'string' || packedBase64.length === 0) {
    throw new TypeError('encrypted data must be a non-empty string');
  }
  if (typeof password !== 'string' || password.length === 0) {
    throw new TypeError('password must be a non-empty string');
  }

  let data;
  try {
    data = base64ToBytes(packedBase64);
  } catch {
    throw new Error('Invalid Base64 input.');
  }

  if (data.length < HEADER_BYTES + SALT_BYTES + IV_BYTES) {
    throw new Error('Encrypted data is too short or corrupted.');
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const version = data[0];
  if (version !== VERSION) {
    throw new Error(`Unsupported format version: ${version}`);
  }
  const iterations = view.getUint32(1, false);

  let off = HEADER_BYTES;
  const salt = data.subarray(off, off + SALT_BYTES); off += SALT_BYTES;
  const iv = data.subarray(off, off + IV_BYTES);      off += IV_BYTES;
  const ciphertext = data.subarray(off);

  const key = await deriveKey(password, salt, iterations);

  try {
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return new TextDecoder().decode(plainBuf);
  } catch {
    // GCM authentication failed: wrong password or tampered/corrupted data.
    throw new Error('Decryption failed — wrong password or corrupted data.');
  }
}

// --- Exports ----------------------------------------------------------------

const PasswordCrypto = {
  encrypt, decrypt, deriveKey, calibrateIterations, DEFAULT_ITERATIONS,
};

export { encrypt, decrypt, deriveKey, calibrateIterations, DEFAULT_ITERATIONS };
export default PasswordCrypto;

// Convenience global when loaded via <script type="module">.
if (typeof window !== 'undefined') {
  window.PasswordCrypto = PasswordCrypto;
}
