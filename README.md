# Riddler

**Riddle me this !** Lock a secret behind a cipher key, and unlock it again later — right in your browser.

Riddler turns any secret (a password, a note, a recovery phrase) into a scrambled block of text that only your cipher key can unlock. It's handy for stashing a secret inside a plain note, a chat message, or a file, without anyone who sees it being able to read it.

Everything happens on your device. Nothing you type is ever uploaded, and once the app has loaded it works fully offline.

## Key Terms

- **Cipher** — your secret key. It's the one thing you need to remember. Anyone with the cipher can unlock the secret; anyone without it cannot.
- **Password** — the secret you want to protect.
- **Encrypted Password** — the scrambled text Riddler produces. Safe to store or share, as long as your cipher stays private.

## Encrypt a secret

1. Tap **Encrypt** at the top.
2. Type the **Password** you want to protect.
3. Choose a **Cipher** key.
4. Tap **Encrypt** and copy the **Encrypted Password** that appears.

Keep that encrypted text anywhere you like. Without the cipher, it's meaningless.

## Decrypt a secret

1. Tap **Decrypt** (this is the default when you open the app).
2. Enter the **Cipher** key you used.
3. Paste the **Encrypted Password**.
4. Tap **Decrypt** to reveal your original secret.

If the cipher is wrong or the text was changed, Riddler tells you instead of showing a wrong result.

## Install it as an app

Riddler can live on your home screen or dock like any other app, and open in its own window.

- **Android (Chrome / Edge)** — tap the **Install** button in the app, or open the browser menu and choose **Install app** / **Add to Home screen**.
- **iPhone & iPad (Safari)** — tap the **Share** button, then **Add to Home Screen**.
- **Windows (Chrome / Edge)** — click the **Install** button in the app, or the install icon at the right of the address bar.
- **macOS (Safari)** — open the **File** menu and choose **Add to Dock**. In Chrome or Edge, use the install icon in the address bar.

Once installed, it launches in its own window and keeps working without a connection.

## Good to know

- **Your cipher is the only key.** There's no reset link and no recovery — if you forget it, the secret can't be recovered. Choose something you'll remember but others won't guess.
- **The encrypted text is safe to keep in the open**, but treat your cipher like any password.

Riddler protects your secret with strong, industry-standard encryption (AES-256), performed entirely on your device.

## Contributing

Feel free to open an issue or pull request for improvement or bug. See [Development.md](development.md) & [crypto-utils.js](lib/README.md).


## Disclaimer

Riddle me this ! Riddler scrambles and unscrambles secrets, but offers no
guarantees. This project is provided "as-is" without warranties of any kind.
Use the app, the encryption it performs, and any generated or recovered
secrets at your own risk. You are responsible for choosing and protecting
your cipher (key), weak or exposed ciphers can lead to loss or disclosure of
your secrets. The author is not responsible for any security incidents that may result from using this software. Always verify decrypted output before relying on it, adopt
additional security practices (secure key storage, strong ciphers, backups),
and keep copies of anything you cannot afford to lose.