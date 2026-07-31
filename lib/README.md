# crypto-utils.js

A tiny, dependency-free module for password-based encryption in the browser (or Node 20+). It's the same AES‑256‑GCM + PBKDF2 logic the Riddler app runs inline, extracted so you can reuse it elsewhere.

Output is **byte-compatible with the app**: a string encrypted here decrypts in Riddler's Decrypt tab with the same cipher, and vice-versa.

> This module is optional. The Riddler web app has its crypto inlined and does not load this file.

## What it does

It derives a 256‑bit AES‑GCM key from a passphrase using PBKDF2‑HMAC‑SHA‑256 with a random salt and an adaptive iteration count, encrypts with a random IV, and packs the version, iteration count, salt, IV, and ciphertext into a single Base64 string. Decryption needs only that string and the passphrase. The full design is documented in [development.md](../docs/development.md).

## API

| Export | Signature | Returns |
| --- | --- | --- |
| `encrypt` | `encrypt(plaintext, password, options?)` | `Promise<string>` — Base64 blob |
| `decrypt` | `decrypt(base64String, password)` | `Promise<string>` — the plaintext |
| `calibrateIterations` | `calibrateIterations(options?)` | `Promise<number>` — tuned PBKDF2 count |
| `deriveKey` | `deriveKey(password, salt, iterations)` | `Promise<CryptoKey>` — low-level |
| `DEFAULT_ITERATIONS` | constant | `number` |

`encrypt` options: `{ iterations?: number, adaptive?: boolean }`. By default it benchmarks the device and picks a count between 300,000 and 1,000,000. Pass `{ adaptive: false }` for a fixed count, or `{ iterations: 600000 }` to force one. `decrypt` reads whatever count is stored in the blob, so it never needs the option.

## Requirements

It uses the Web Crypto API, which only exists in a **secure context** — `https://` or `localhost` in a browser while directly opening the page from `file://` won't work. In Node it works from version 20 onward, where Web Crypto is available as a global.

## Using Browser

```html
<script type="module">
  import { encrypt, decrypt } from './lib/crypto-utils.js';

  const blob = await encrypt('my secret', 'my cipher key');
  const text = await decrypt(blob, 'my cipher key');   // -> "my secret"
</script>
```

The named functions are also attached to `window.PasswordCrypto` when the module loads, if you prefer not to use imports.

## Testing

**In the browser.** Serve the folder over localhost so Web Crypto is available, then use in the console.

```bash
# from the repo root
python3 -m http.server 8080      # or: npx serve .
```

Open `http://localhost:8080/` and run in DevTools:

```js
const { encrypt, decrypt } = await import('./lib/crypto-utils.js');
const blob = await encrypt('ping', 'key');
console.log(await decrypt(blob, 'key'));       // "ping"
console.log(await decrypt(blob, 'wrong').catch(e => e.message)); // rejects
```

**End-to-end with the app.** Encrypt a value with the module, copy the blob, paste it into Riddler's **Decrypt** tab with the same cipher — it unlocks. That confirms the formats match.

**In Node (20+).** The file is an ES module, change file type to `.mjs` (or add `"type": "module"` to a `package.json`) and import it.

```bash
cp lib/crypto-utils.js /tmp/cu.mjs
cat > /tmp/test.mjs <<'EOF'
import { encrypt, decrypt } from './cu.mjs';
const blob = await encrypt('my secret', 'my cipher key');
const back = await decrypt(blob, 'my cipher key');
console.log('round-trip:', back === 'my secret' ? 'PASS' : 'FAIL');
let rejected = false;
try { await decrypt(blob, 'wrong'); } catch { rejected = true; }
console.log('wrong-key rejected:', rejected ? 'PASS' : 'FAIL');
EOF
cd /tmp && node test.mjs
```

**Expected output**:

```
round-trip: PASS
wrong-key rejected: PASS
```
