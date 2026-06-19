// Drop-in unlock prompt for any page that touches LeafVault.
// Usage: include after vault-crypto.js. Wrap any vault op like:
//   await ensureUnlocked(); await LeafVault.postSave(...);
// Or simply call ensureUnlocked() once on page load.

(function () {
  function makeUnlockModal({ mode = 'unlock', onSuccess }) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = `
        position: fixed; inset: 0; background: rgba(0,0,0,.6); z-index: 2000;
        display: grid; place-items: center; padding: 20px;
        backdrop-filter: blur(6px);
      `;
      const isSetup = mode === 'setup';
      wrap.innerHTML = `
        <div style="background: var(--paper); border-radius: 22px; padding: 36px; max-width: 460px; width: 100%; box-shadow: var(--shadow);">
          <div style="width: 48px; height: 48px; border-radius: 14px; background: color-mix(in srgb, var(--leaf-bright) 20%, transparent); color: var(--leaf-deep); display: grid; place-items: center; margin-bottom: 18px;">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6Z"/><path d="${isSetup ? 'M9 12l2 2 4-4' : 'M12 11v3M9 8V6a3 3 0 0 1 6 0v2'}"/><rect x="6" y="11" width="12" height="9" rx="2" fill="none"/></svg>
          </div>
          <h2 class="serif" style="font-weight: 500; font-size: 24px; margin: 0 0 8px; letter-spacing: -0.01em;">${isSetup ? 'Set your master passphrase' : 'Unlock your vault'}</h2>
          <p class="soft" style="margin: 0 0 22px; font-size: 14px; line-height: 1.55;">${isSetup
            ? `This passphrase encrypts everything before it leaves this device. We can't reset it — losing it means losing your vault. Choose something you'd recognize even years from now.`
            : `Type your passphrase to decrypt your vault. We'll keep the key in memory for 30 minutes, then ask again.`
          }</p>

          <form id="unlock-form" style="display: flex; flex-direction: column; gap: 12px;">
            <div class="field">
              <label>Passphrase</label>
              <div style="position: relative;">
                <input id="unlock-pwd" type="password" autocomplete="${isSetup ? 'new-password' : 'current-password'}" required minlength="${isSetup ? 8 : 1}" placeholder="${isSetup ? 'At least 8 characters' : ''}" style="padding-right: 42px;" />
                <button type="button" onclick="this.previousElementSibling.type = this.previousElementSibling.type === 'password' ? 'text' : 'password'" style="position: absolute; right: 8px; top: 50%; transform: translateY(-50%); background: transparent; border: 0; cursor: pointer; color: var(--ink-mute); padding: 6px;">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                </button>
              </div>
            </div>

            ${isSetup ? `
              <div class="field">
                <label>Confirm passphrase</label>
                <input id="unlock-pwd2" type="password" required minlength="8" />
              </div>
              <label style="display: flex; align-items: flex-start; gap: 10px; font-size: 13px; color: var(--ink-soft); margin-top: 4px;">
                <input type="checkbox" id="unlock-ack" required style="margin-top: 3px; accent-color: var(--leaf);" />
                <span>I understand losing this passphrase means losing access to every vault forever — and that's by design.</span>
              </label>
            ` : ''}

            <div id="unlock-err" style="display: none; padding: 10px 14px; background: color-mix(in srgb, var(--rose) 12%, transparent); color: var(--rose); border: 1px solid color-mix(in srgb, var(--rose) 30%, transparent); border-radius: 10px; font-size: 13px;"></div>

            <div style="display: flex; gap: 10px; margin-top: 8px;">
              ${isSetup ? '' : '<button type="button" id="unlock-cancel" class="btn btn-ghost" style="flex: 1; justify-content: center;">Cancel</button>'}
              <button type="submit" class="btn btn-leaf" style="flex: 1; justify-content: center;">${isSetup ? 'Set passphrase' : 'Unlock'}</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(wrap);
      const inp = wrap.querySelector('#unlock-pwd');
      inp.focus();

      wrap.querySelector('#unlock-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = wrap.querySelector('#unlock-err');
        err.style.display = 'none';
        const pwd = inp.value;
        try {
          if (isSetup) {
            const pwd2 = wrap.querySelector('#unlock-pwd2').value;
            if (pwd !== pwd2) throw new Error("Passphrases don't match.");
            await LeafVault.setupPassphrase(pwd);
          } else {
            await LeafVault.unlockWithPassphrase(pwd);
          }
          wrap.remove();
          if (onSuccess) onSuccess();
          resolve(true);
        } catch (e) {
          err.textContent = e.message || 'Could not unlock.';
          err.style.display = 'block';
          inp.focus(); inp.select();
        }
      });

      const cancel = wrap.querySelector('#unlock-cancel');
      if (cancel) cancel.addEventListener('click', () => { wrap.remove(); resolve(false); });
    });
  }

  // Public helper — call before any vault op to make sure we're unlocked.
  // - If no passphrase ever set: silently uses demo-mode key (no prompt).
  // - If passphrase set + still in TTL: returns immediately.
  // - If passphrase set but locked: shows unlock modal.
  async function ensureUnlocked() {
    const hasPp = await LeafVault.hasPassphrase();
    if (!hasPp) return true; // demo mode is fine
    const ok = await LeafVault.isUnlocked();
    if (ok) return true;
    return await makeUnlockModal({ mode: 'unlock' });
  }

  async function setupPassphraseFlow() {
    return await makeUnlockModal({ mode: 'setup' });
  }

  window.ensureUnlocked = ensureUnlocked;
  window.setupPassphraseFlow = setupPassphraseFlow;
})();
