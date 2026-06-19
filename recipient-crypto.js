// Recipient envelope encryption.
//
// Design: ECIES-style hybrid encryption using ECDH (P-256, available natively
// in WebCrypto across all current browsers).
//
//   Recipient enrollment:
//     - Generate ECDH keypair
//     - Public key stored on the recipient row (server can see it)
//     - Private key wrapped (encrypted) under a KEK derived from the
//       recipient's passphrase via PBKDF2-SHA256 (600k iter)
//     - Wrapped private key + salt travel with the release token
//
//   Vaulting for a recipient:
//     - For each post/media DEK, generate an ephemeral ECDH keypair
//     - Derive a shared secret with recipient's public key
//     - Use HKDF-SHA256 to derive a wrapping key
//     - AES-GCM encrypt the DEK with the wrapping key
//     - Store { ephemeralPub, wrappedDek, iv } in `recipient_keys`
//
//   On release:
//     - Recipient enters passphrase → derive KEK → unwrap private key
//     - For each wrappedDek: ECDH(privKey, ephemeralPub) → HKDF → unwrap DEK
//     - Use DEK to decrypt content
//
// All primitives via WebCrypto. No third-party crypto dependencies.

(function () {
  const KDF_ITER = 600_000;
  const ENC = new TextEncoder();
  const DEC = new TextDecoder();

  // Chunk the byte→base64 conversion. Even in this file the values are small
  // (SPKI keys + wrapped DEKs are < 200 bytes) but matching vault-crypto.js
  // keeps the convention consistent so a future caller that grows the value
  // doesn't trip the stack-overflow that the spread form has.
  function b2b64(b) {
    const u8 = b instanceof Uint8Array ? b : new Uint8Array(b);
    const chunk = 0x8000;
    let s = '';
    for (let i = 0; i < u8.length; i += chunk) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(s);
  }
  function b642b(s) { return new Uint8Array(atob(s).split('').map(c => c.charCodeAt(0))); }

  // ============ KEY DERIVATION ============
  async function deriveKEK(passphrase, salt) {
    const baseKey = await crypto.subtle.importKey(
      'raw', ENC.encode(passphrase), 'PBKDF2', false, ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: KDF_ITER, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      true, ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']
    );
  }

  // ============ RECIPIENT ENROLLMENT ============
  async function generateRecipientKeypair(passphrase) {
    if (!passphrase || passphrase.length < 8) throw new Error('Recipient passphrase must be at least 8 characters');

    // Generate the long-term ECDH keypair
    const keypair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true, ['deriveKey', 'deriveBits']
    );
    const publicKey = await crypto.subtle.exportKey('spki', keypair.publicKey);

    // Derive a wrapping key from the passphrase
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const kek = await deriveKEK(passphrase, salt);

    // Export private key as PKCS8 then encrypt under the KEK
    const privRaw = await crypto.subtle.exportKey('pkcs8', keypair.privateKey);
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrappedPriv = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, kek, privRaw);

    return {
      publicKeyB64: b2b64(publicKey),
      wrappedPrivateKey: {
        ciphertext: b2b64(wrappedPriv),
        iv: b2b64(wrapIv),
        salt: b2b64(salt),
        iterations: KDF_ITER,
      },
    };
  }

  async function unwrapRecipientPrivateKey(wrappedPrivateKey, passphrase) {
    const salt = b642b(wrappedPrivateKey.salt);
    const iv = b642b(wrappedPrivateKey.iv);
    const ct = b642b(wrappedPrivateKey.ciphertext);
    const kek = await deriveKEK(passphrase, salt);
    let privRaw;
    try {
      privRaw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, kek, ct);
    } catch {
      throw new Error('Wrong passphrase');
    }
    return await crypto.subtle.importKey(
      'pkcs8', privRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey', 'deriveBits']
    );
  }

  // ============ ENVELOPE OPS ============
  async function importRecipientPubkey(b64) {
    return await crypto.subtle.importKey(
      'spki', b642b(b64), { name: 'ECDH', namedCurve: 'P-256' }, false, []
    );
  }

  // Wrap a 256-bit DEK so only the recipient can read it.
  async function encryptDekForRecipient(dekRaw, recipientPubKeyB64) {
    if (!(dekRaw instanceof Uint8Array) || dekRaw.length !== 32) {
      throw new Error('DEK must be 32 bytes');
    }
    const recipientPub = await importRecipientPubkey(recipientPubKeyB64);

    // Generate ephemeral ECDH keypair
    const ephemeral = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey', 'deriveBits']
    );
    const ephemeralPubExport = await crypto.subtle.exportKey('spki', ephemeral.publicKey);

    // ECDH → 256 bits of shared secret
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256
    );

    // HKDF the shared secret to a wrapping key
    const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const wrapKey = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: ENC.encode('leaf-recipient-dek-v1') },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false, ['encrypt']
    );

    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, dekRaw);

    return {
      ephemeralPub: b2b64(ephemeralPubExport),
      iv: b2b64(iv),
      wrappedDek: b2b64(wrapped),
    };
  }

  async function decryptDekForRecipient({ ephemeralPub, iv, wrappedDek }, recipientPrivateKey) {
    const ephPub = await importRecipientPubkey(ephemeralPub);
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: ephPub }, recipientPrivateKey, 256
    );
    const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const wrapKey = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: ENC.encode('leaf-recipient-dek-v1') },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false, ['decrypt']
    );
    const dekRaw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b642b(iv) }, wrapKey, b642b(wrappedDek));
    return new Uint8Array(dekRaw);
  }

  // Convenience: full content decryption flow used by the recipient inbox.
  async function decryptContentForRecipient({ envelope, recipientPrivateKey }) {
    const dekRaw = await decryptDekForRecipient(envelope.recipientKey, recipientPrivateKey);
    const dek = await crypto.subtle.importKey('raw', dekRaw, 'AES-GCM', false, ['decrypt']);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b642b(envelope.iv) },
      dek,
      b642b(envelope.ciphertext)
    );
    return new Uint8Array(pt);
  }

  window.LeafRecipientCrypto = {
    generateRecipientKeypair,
    unwrapRecipientPrivateKey,
    encryptDekForRecipient,
    decryptDekForRecipient,
    decryptContentForRecipient,
  };
})();
