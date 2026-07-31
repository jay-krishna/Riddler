# Riddler — Encryption &amp; Decryption

Development notes for how Riddler protects a secret. Everything runs in the browser using the Web Crypto API, the `index.html` is self-contained & uses no network call.

## Introduction

Riddler turns a human **passphrase** plus a **secret** into a single safe‑to‑store string, and reverses that using only the passphrase and the string. The passphrase is the one thing the user must remember; the string can be pasted into a note, a message, or a file without leaking the secret, provided the passphrase stays private.

## The mental model

The first stage is deliberately slow and stretches the passphrase into a proper cryptographic key. The second stage is fast and uses that key to scramble the secret. Keeping these separate is the whole trick: passphrases are short and guessable, keys need to be long and uniform, and a key‑derivation step bridges the gap while making guessing expensive.

```mermaid
flowchart LR
    A["Passphrase (weak, memorable)"] -->|"slow: key derivation"| B["256-bit key (strong, uniform)"]
    B -->|"fast: cipher"| C["Encrypted output"]
```

## Concepts you need

### Symmetric encryption and AES‑GCM

Symmetric encryption means the same key both locks and unlocks the data. Riddler uses **AES‑256‑GCM**. AES is the cipher, 256 is the key size in bits, and GCM (Galois/Counter Mode) is the mode of operation that turns the block cipher into something that can encrypt a message of any length.

GCM is *authenticated* encryption, which matters a lot here. Besides producing ciphertext, it produces a short **authentication tag** — a 16‑byte fingerprint computed over the ciphertext (and any associated data). On decryption, AES‑GCM recomputes that tag and refuses to return any plaintext unless it matches. So a wrong passphrase, a flipped bit, or any tampering does not silently yield garbage; it fails loudly. This is why Riddler can confidently tell the user "wrong cipher, or the text was tampered with" instead of returning nonsense.

Because GCM works like a stream cipher (counter mode under the hood), the ciphertext is exactly as long as the plaintext, with the 16‑byte tag appended. The Web Crypto API attaches that tag automatically, so in code the ciphertext buffer already contains it.

### Why a password is not a key

A 256‑bit AES key is 256 uniformly random bits. A passphrase like `correct horse` is neither 256 bits nor uniform — it has structure, and there are far fewer likely passphrases than there are possible keys. Feeding a passphrase directly into AES would inherit all that weakness. A **key‑derivation function (KDF)** exists to convert a low‑entropy passphrase into a full‑width key in a way that is expensive to run, so that an attacker guessing passphrases pays a heavy cost per guess.

### PBKDF2 and the work factor

Riddler's KDF is **PBKDF2** built on **HMAC‑SHA‑256**. Conceptually it hashes the passphrase over and over — the number of repetitions is the **iteration count**, also called the work factor. More iterations means slower derivation for everyone, including an attacker running a dictionary of guesses. The defender runs it once per operation; an attacker must run it once per guess, so raising the count multiplies the attacker's cost directly.

PBKDF2 is the strongest KDF that the browser exposes natively. It is not memory‑hard, which is an honest limitation discussed near the end: specialized hardware attacks it more cheaply than it attacks memory‑hard designs like Argon2 or scrypt. Web Crypto does not ship those, so PBKDF2 with a high iteration count is the pragmatic choice for a dependency‑free, single‑file app.

### Salt

The **salt** is 16 random bytes generated fresh for every encryption and fed into PBKDF2 alongside the passphrase. It guarantees that the same passphrase produces a different key every time, which defeats precomputed lookup tables (rainbow tables) and ensures two people using the identical passphrase never share a key or produce matching ciphertext. The salt is not secret — it is stored in plain sight inside the output — but it must be unique and unpredictable, which randomness handles.

### IV / nonce

The **IV** (initialization vector, sometimes called a nonce) is 12 random bytes handed to AES‑GCM per encryption. GCM's security depends on never reusing the same IV with the same key. Riddler sidesteps that risk twice over: a fresh salt already produces a fresh key for every encryption, and the IV itself is random on top of that. Like the salt, the IV is not secret and travels in the output.

### Base64 is encoding, not encryption

The result of all of the above is raw binary. **Base64** re‑expresses those bytes using a 64‑character alphabet so the value survives being pasted into text fields, messages, and files. It provides no secrecy — anyone can decode Base64 — and it adds roughly a third to the size. It exists purely so the encrypted bytes can be handled as an ordinary string.

## The packaged format

Everything needed to decrypt, except the passphrase, is concatenated into one binary blob and then Base64‑encoded. Storing the salt, IV, and iteration count alongside the ciphertext is deliberate: none of them is secret, and bundling them means decryption needs nothing but the string and the passphrase.

| Offset | Field | Size | Purpose |
| --- | --- | --- | --- |
| 0 | version | 1 byte | format tag (currently `1`); lets the format evolve without breaking old data |
| 1 | iterations | 4 bytes | PBKDF2 work factor, big‑endian `uint32` |
| 5 | salt | 16 bytes | per‑encryption randomness for the KDF |
| 21 | IV | 12 bytes | per‑encryption GCM nonce |
| 33 | ciphertext + tag | N + 16 bytes | AES‑GCM output; the final 16 bytes are the authentication tag |

The concatenated blob is then Base64‑encoded to produce the single string the user copies. Embedding the iteration count is what lets the work factor be adaptive (see below) while still decrypting anywhere: the decryptor reads whatever count was used rather than assuming a fixed one.

## Encrypting, step by step

The passphrase is stretched into a key using a fresh salt and the chosen iteration count. A random IV is generated. AES‑256‑GCM encrypts the secret under that key and IV, appending its authentication tag. Finally the header, salt, IV, and ciphertext are concatenated and Base64‑encoded.

```mermaid
flowchart TD
    P["Passphrase (cipher)"] --> KDF
    SALT["Random salt · 16 bytes"] --> KDF
    ITER["Iteration count"] --> KDF
    KDF["PBKDF2-HMAC-SHA-256"] --> KEY["256-bit AES key"]

    SECRET["Plaintext secret"] --> ENC
    KEY --> ENC
    IV["Random IV · 12 bytes"] --> ENC
    ENC["AES-256-GCM encrypt"] --> CT["Ciphertext + 16-byte tag"]

    VER["version"] --> PACK
    ITER --> PACK
    SALT --> PACK
    IV --> PACK
    CT --> PACK
    PACK["Concatenate: version | iterations | salt | IV | ciphertext"] --> B64["Base64 encode"]
    B64 --> OUT["Single output string"]
```

## Decrypting, step by step

Decryption reverses the layout first. The Base64 string is decoded back to bytes, and the header, salt, IV, and ciphertext are sliced out by their fixed offsets. The iteration count read from the header, together with the extracted salt and the user's passphrase, regenerates the exact same key. AES‑256‑GCM then decrypts and verifies the tag in one operation. If the tag matches, the secret is returned; if it does not — because the passphrase was wrong or the data was altered — GCM refuses and Riddler reports the failure.

```mermaid
flowchart TD
    IN["Encrypted string"] --> B64D["Base64 decode"]
    B64D --> SPLIT["Read header, then slice by offset"]
    SPLIT --> VER["version"]
    SPLIT --> ITER["iterations"]
    SPLIT --> SALT["salt"]
    SPLIT --> IV["IV"]
    SPLIT --> CT["ciphertext + tag"]

    P["Passphrase (cipher)"] --> KDF
    SALT --> KDF
    ITER --> KDF
    KDF["PBKDF2-HMAC-SHA-256"] --> KEY["256-bit AES key"]

    KEY --> DEC
    IV --> DEC
    CT --> DEC
    DEC["AES-256-GCM decrypt + verify tag"] --> CHK{"Tag valid?"}
    CHK -->|"Yes"| PT["Recovered secret"]
    CHK -->|"No"| ERR["Reject: wrong cipher or tampered data"]
```

The symmetry is worth noticing: key derivation is byte‑for‑byte identical on both sides, so the two paths meet at the same 256‑bit key whenever the passphrase, salt, and iteration count agree. That is the entire basis on which decryption works.

## Adaptive iterations

The iteration count is not a fixed constant. A count that feels instant on a laptop can make a budget phone stall, and a count that is comfortable on a phone under‑protects on faster hardware. Riddler therefore calibrates the work factor to the device the first time it is needed.

Calibration times how long PBKDF2 takes for a reference number of iterations, using only `performance.now()` and Web Crypto — no permissions and no prompts. Since PBKDF2's runtime scales linearly with iterations, the measurement extrapolates to the largest count that fits a target time budget of roughly half a second. That figure is rounded and then clamped to a floor of 300,000 and a ceiling of 1,000,000. The floor keeps weak devices honestly secure; the ceiling bounds the worst case, because the iteration count travels inside the blob and a slow phone must run whatever count a fast machine chose when it decrypts that same data. The result is cached for the page's lifetime and pre‑warmed during idle time so the first encryption feels responsive.

Decryption never calibrates. It uses the exact count stored in the header, which is why data encrypted on any device decrypts correctly on any other.

## Security properties and honest limits

What Riddler guarantees is confidentiality and integrity of the secret under the passphrase. An attacker who obtains the encrypted string learns nothing about the secret without the passphrase, and cannot alter the string without the change being detected on decryption. The salt, IV, and iteration count being visible in the output is expected and safe — none of them is a secret, and exposing them is standard practice.

The honest limits matter as much as the guarantees. The whole scheme is only as strong as the passphrase's entropy: PBKDF2 multiplies the cost of each guess, but a genuinely weak or common passphrase remains guessable given enough attacker effort, and no iteration count fully rescues a bad passphrase. PBKDF2 is also not memory‑hard, so an attacker with GPUs or custom hardware attacks it more cheaply than a memory‑hard KDF like Argon2id; it is used here because it is what the browser provides natively without pulling in extra code. Adaptive iterations trade some determinism for device‑appropriate strength, and the 1,000,000 ceiling exists so cross‑device decryption stays bounded. Finally, the encrypted string protects data at rest only — it offers no forward secrecy and no key rotation, and the secret is only ever as safe as the device where it is typed, revealed, or copied. If stronger guarantees are ever needed, adding a WebAssembly Argon2id as the KDF is the natural upgrade, and the version byte in the header is there precisely to allow that transition without breaking existing data.

## Parameter reference

| Parameter | Value |
| --- | --- |
| Cipher | AES‑256‑GCM |
| Key length | 256 bits |
| Key derivation | PBKDF2 with HMAC‑SHA‑256 |
| Salt | 128 bits (16 bytes), random per encryption |
| IV / nonce | 96 bits (12 bytes), random per encryption |
| Authentication tag | 128 bits (16 bytes) |
| Iterations | adaptive, clamped to 300,000 – 1,000,000 |
| Output encoding | Base64 |
| Format version | 1 |

## Where this lives in the code

The logic is a small set of functions in the app's script. `deriveKey` runs PBKDF2 to produce the AES key from a passphrase, salt, and iteration count. `calibrateIterations` benchmarks the device once and returns the tuned, clamped, cached count. `encryptText` orchestrates salt and IV generation, key derivation, AES‑GCM encryption, and packaging into the Base64 string. `decryptText` reverses that: Base64 decode, slice the header and fields, re‑derive the key, and run the authenticated decrypt. The `bytesToBase64` and `base64ToBytes` helpers handle the binary‑to‑text conversion in both directions, and a secure‑context guard disables the actions when the page is not served over `https://` or `localhost`, since Web Crypto is unavailable otherwise.

The same routines are also published as a standalone ES module at [crypto-utils.js](../lib/crypto-utils.js), which produces byte-identical output — anything encrypted there decrypts in the app and vice-versa. See [README.md](../lib/README.md) for its API and test instructions.
