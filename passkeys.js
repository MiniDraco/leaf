// Browser-side WebAuthn helpers using @simplewebauthn/browser via CDN.
//
// Public surface:
//   await LeafPasskeys.enroll({ deviceName? })       → { ok, deviceName }
//   await LeafPasskeys.authenticate({ identifier? }) → { verified, identityType, identityId, deviceName }
//   LeafPasskeys.isSupported()                       → boolean
//
// Falls back gracefully when WebAuthn is unavailable (older browsers, file://).

(function () {
  const SDK_URL = 'https://esm.sh/@simplewebauthn/browser@10';
  let _sdk = null;

  async function sdk() {
    if (_sdk) return _sdk;
    _sdk = await import(SDK_URL);
    return _sdk;
  }

  function isSupported() {
    return typeof window.PublicKeyCredential !== 'undefined' && location.protocol !== 'file:';
  }

  async function authHeaders() {
    const session = await window.LeafDB?.auth?.getSession();
    return session?.accessToken ? { authorization: 'Bearer ' + session.accessToken } : {};
  }

  async function enroll({ deviceName } = {}) {
    if (!isSupported()) throw new Error('Passkeys not supported on this device or protocol.');
    const { startRegistration } = await sdk();

    const optionsResp = await fetch('/api/passkey/register-options', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify({}),
    });
    if (!optionsResp.ok) throw new Error('Could not start enrollment: ' + (await optionsResp.text()));
    const options = await optionsResp.json();

    let attestationResponse;
    try {
      attestationResponse = await startRegistration(options);
    } catch (e) {
      if (e.name === 'InvalidStateError') throw new Error('This passkey is already enrolled.');
      throw new Error(e.message || 'Enrollment cancelled.');
    }

    const verifyResp = await fetch('/api/passkey/register-verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify({ attestationResponse, deviceName }),
    });
    if (!verifyResp.ok) throw new Error('Verification failed: ' + (await verifyResp.text()));
    return await verifyResp.json();
  }

  async function authenticate({ identifier } = {}) {
    if (!isSupported()) throw new Error('Passkeys not supported on this device or protocol.');
    const { startAuthentication } = await sdk();

    const optionsResp = await fetch('/api/passkey/authenticate-options', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier }),
    });
    if (!optionsResp.ok) throw new Error('Could not start authentication.');
    const options = await optionsResp.json();

    let assertionResponse;
    try {
      assertionResponse = await startAuthentication(options);
    } catch (e) {
      throw new Error(e.message || 'Sign-in cancelled.');
    }

    const verifyResp = await fetch('/api/passkey/authenticate-verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ assertionResponse, identifier }),
    });
    if (!verifyResp.ok) throw new Error('Verification failed: ' + (await verifyResp.text()));
    return await verifyResp.json();
  }

  window.LeafPasskeys = { enroll, authenticate, isSupported };
})();
