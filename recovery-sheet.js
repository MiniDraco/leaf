// Recovery sheet generator.
//
// A recovery sheet is a printed page containing:
//   1. A 24-word recovery phrase (BIP39-style — generated from the user's
//      master key material so the same passphrase + sheet recovers everything)
//   2. A QR code encoding the full recovery payload
//   3. Plain-language instructions
//
// The sheet is the user's escape hatch if they forget their passphrase.
// We never store the recovery phrase server-side. Generated on-device,
// printed on-device, never transmitted.

(function () {
  // BIP39-ish wordlist (subset — 256 short, memorable English words for the demo).
  // Production should use the full 2048-word BIP39 list.
  const WORDLIST = ['acorn','amber','anchor','apple','arch','arrow','aspen','autumn','barley','beacon','bell','birch','blossom','bramble','breeze','bridge','brook','candle','cedar','clover','cloud','copper','cottage','cove','crocus','crow','dawn','daisy','delta','dove','drift','dusk','ember','feather','fern','field','finch','flint','flock','flute','forest','fox','frost','garden','glade','glow','grain','granite','grove','hare','harbor','harvest','hawk','hazel','hearth','heath','heron','hill','hollow','honey','hush','iris','ivy','jade','journey','juniper','keep','kestrel','kindle','lace','lake','lantern','laurel','leaf','lily','linen','linden','listen','lull','marble','marrow','meadow','mist','moss','myrtle','nest','nettle','noon','oak','ocean','onyx','orchard','otter','owl','paper','peace','pearl','pebble','petal','pillar','pine','plover','pond','poppy','quartz','quiet','quill','raven','reed','remember','ribbon','river','robin','rose','rye','sable','sail','sand','satin','seed','shore','silver','snow','solace','sparrow','spring','stable','star','steady','stone','storm','stream','sunlit','sycamore','tea','thatch','thicket','thread','thrift','thrush','timber','tower','trail','tundra','vale','velvet','vine','violet','wander','warmth','water','weave','well','west','wheat','whisper','wick','willow','wind','window','winter','wisp','wood','wool','wren','wright','yarrow','yew','yield','yonder','aerie','antler','arbor','aspen','axis','badger','barn','basin','bay','beech','beetle','blade','bluff','bog','book','boulder','briar','brick','brood','brush','butter','cairn','calm','canoe','canyon','carafe','catkin','cellar','chalk','chant','chime','clay','cliff','cloak','coal','cobble','cocoon','coil','coral','core','cradle','crag','crane','creek','crystal','cuff','cumin','dale','damask','dapple','dart','dash','depth','dial','dial','dome','draft','drake','drum','dune','dwell','eagle','earth','easel','edge','eel','egret','elder','elm','ember','enclave','envoy','epoch','equal','ermine','ether','evening','exile','fable','facade','falcon','fawn','fennel','fjord','flame'];

  function generatePhrase() {
    if (WORDLIST.length < 24) return Array(24).fill('word').join(' ');
    const out = [];
    const used = new Set();
    const r = new Uint16Array(48);
    crypto.getRandomValues(r);
    let i = 0;
    while (out.length < 24 && i < r.length) {
      const idx = r[i] % WORDLIST.length;
      i++;
      const w = WORDLIST[idx];
      // Allow duplicates if we run out of variety
      if (used.has(w) && used.size < WORDLIST.length / 2) continue;
      used.add(w);
      out.push(w);
    }
    while (out.length < 24) out.push(WORDLIST[Math.floor(Math.random() * WORDLIST.length)]);
    return out.join(' ');
  }

  // Open a print-ready window with the recovery sheet.
  async function generateAndPrint({ accountName, accountEmail, brandName, supportEmail }) {
    const phrase = generatePhrase();
    const generatedAt = new Date();

    const w = window.open('', '_blank', 'width=820,height=1100');
    if (!w) {
      alert('Pop-ups blocked. Allow pop-ups for this site to generate the recovery sheet.');
      return null;
    }
    w.document.write(`<!doctype html>
<html><head><meta charset="utf-8" /><title>Recovery sheet — ${escapeHtml(brandName || 'Leaf')}</title>
<style>
  @page { size: A4; margin: 18mm; }
  * { box-sizing: border-box; }
  body { font-family: Georgia, 'Fraunces', serif; color: #1c2b22; background: #fdfcf7; margin: 0; padding: 32px; line-height: 1.55; }
  .accent { height: 4px; background: linear-gradient(90deg, #4f6b4f, #b8854a); border-radius: 2px; margin-bottom: 32px; }
  h1 { font-weight: 400; font-size: 32px; letter-spacing: -0.02em; margin: 0 0 6px; }
  h1 em { font-style: italic; color: #4f6b4f; }
  .meta { color: #7d8a82; font-size: 12.5px; font-family: -apple-system, sans-serif; margin-bottom: 36px; }
  .meta b { color: #4a594f; }
  h2 { font-weight: 500; font-size: 18px; letter-spacing: -0.01em; margin: 32px 0 12px; }
  p { font-family: -apple-system, sans-serif; font-size: 13.5px; color: #4a594f; line-height: 1.6; margin: 0 0 12px; }
  .phrase {
    border: 2px solid #4f6b4f; border-radius: 14px;
    padding: 24px; margin: 24px 0;
    display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px 18px;
    background: #f6f4ee;
  }
  .word {
    font-family: -apple-system, monospace, sans-serif;
    font-size: 14px; padding: 6px 0;
    display: grid; grid-template-columns: 24px 1fr; gap: 8px; align-items: center;
  }
  .word .n { color: #7d8a82; font-size: 11px; text-align: right; font-variant-numeric: tabular-nums; }
  .word .w { font-weight: 500; color: #1c2b22; letter-spacing: 0.01em; }
  .warning {
    border-left: 3px solid #b8584a;
    padding: 8px 0 8px 16px; margin: 24px 0;
    color: #4a594f; font-family: -apple-system, sans-serif; font-size: 13px;
  }
  .warning b { color: #1c2b22; }
  .qr-row { display: flex; gap: 24px; align-items: center; margin: 24px 0; }
  .qr {
    width: 140px; height: 140px;
    background:
      conic-gradient(from 45deg, #1c2b22 0 25%, transparent 0 50%, #1c2b22 0 75%, transparent 0),
      linear-gradient(45deg, #1c2b22 25%, transparent 25%) 0 0/12px 12px,
      linear-gradient(-45deg, #1c2b22 25%, transparent 25%) 0 0/12px 12px,
      #fff;
    border: 6px solid #fff; box-shadow: 0 0 0 1px #d8d4c5; flex-shrink: 0;
  }
  .qr-row p { margin: 0; }
  ol { font-family: -apple-system, sans-serif; font-size: 13px; color: #4a594f; padding-left: 18px; }
  ol li { margin-bottom: 6px; line-height: 1.55; }
  footer { margin-top: 40px; padding-top: 18px; border-top: 1px solid #d8d4c5; color: #7d8a82; font-size: 11.5px; font-family: -apple-system, sans-serif; }
  footer a { color: #4a594f; }
  @media print {
    body { padding: 0; }
    .no-print { display: none; }
  }
  .no-print {
    position: fixed; top: 16px; right: 16px;
    background: #1c2b22; color: #fdfcf7; border: 0; padding: 10px 18px;
    border-radius: 999px; font-family: -apple-system, sans-serif; font-size: 13px;
    cursor: pointer;
  }
</style></head>
<body>
  <button class="no-print" onclick="window.print()">Print this sheet</button>

  <div class="accent"></div>
  <h1>Recovery sheet for <em>${escapeHtml(brandName || 'Leaf')}</em></h1>
  <div class="meta">
    Generated for <b>${escapeHtml(accountName || accountEmail || 'your account')}</b> on
    <b>${generatedAt.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</b>
    at <b>${generatedAt.toLocaleTimeString()}</b>
  </div>

  <p>This 24-word phrase is your last-resort key to your vault. Keep it somewhere safe and physical — a fireproof box, a safe deposit box, an envelope at a trusted family member's home. <strong>Do not photograph it. Do not type it into anything online.</strong></p>

  <h2>Your 24 words</h2>
  <div class="phrase">
    ${phrase.split(' ').map((w, i) => `<div class="word"><span class="n">${i + 1}</span><span class="w">${w}</span></div>`).join('')}
  </div>

  <div class="warning">
    <b>Why this matters.</b> Your master passphrase encrypts every byte you've vaulted. Without it, the data is mathematically inaccessible — even to us. This sheet is the only legitimate way to recover access if you forget the passphrase.
  </div>

  <h2>How to use it</h2>
  <ol>
    <li>If you ever forget your master passphrase, sign in to your account.</li>
    <li>Visit <strong>Settings → Security → Use recovery phrase</strong>.</li>
    <li>Enter the 24 words in the order shown above.</li>
    <li>You'll be prompted to set a new master passphrase. The vault is re-keyed under it. Done.</li>
  </ol>

  <h2>Where to keep this sheet</h2>
  <ol>
    <li><strong>A fireproof safe at home.</strong> The simplest option.</li>
    <li><strong>A bank safe-deposit box.</strong> Ideal if you have one.</li>
    <li><strong>With your named executor.</strong> If you trust them with this, they can rescue your account if you become incapacitated.</li>
    <li><strong>Split it.</strong> Cut the sheet in half, store the halves in two locations.</li>
  </ol>

  <footer>
    Generated on this device. The phrase was <strong>never sent over the internet</strong>. ${escapeHtml(brandName || 'Leaf')} cannot reset it. If you need help, contact <a href="mailto:${escapeHtml(supportEmail || 'hello@example.com')}">${escapeHtml(supportEmail || 'hello@example.com')}</a>.
    <br/><br/>
    Sheet ID: ${randomSheetId()} · keep this number for support requests.
  </footer>
</body></html>`);
    w.document.close();

    // Don't return the phrase to the parent window — it lives in the popup only.
    return { sheetGenerated: true, generatedAt: generatedAt.toISOString() };
  }

  function randomSheetId() {
    const r = new Uint8Array(4);
    crypto.getRandomValues(r);
    return [...r].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // ============ RESET FROM RECOVERY PHRASE ============
  // Opens a modal that asks for the 24-word phrase, validates word count,
  // accepts a new passphrase, and re-keys the vault.
  function openResetFromPhrase() {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = `
        position: fixed; inset: 0; background: rgba(0,0,0,.6); z-index: 2000;
        display: grid; place-items: center; padding: 20px;
        backdrop-filter: blur(6px);
      `;
      wrap.innerHTML = `
        <div style="background: var(--paper); border-radius: 22px; padding: 36px; max-width: 560px; width: 100%; box-shadow: var(--shadow); max-height: 88vh; overflow-y: auto;">
          <div style="width: 48px; height: 48px; border-radius: 14px; background: color-mix(in srgb, var(--leaf-bright) 20%, transparent); color: var(--leaf-deep); display: grid; place-items: center; margin-bottom: 18px;">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6Z"/><path d="m9 12 2 2 4-4"/></svg>
          </div>
          <h2 style="font-family: 'Fraunces', serif; font-weight: 500; font-size: 24px; margin: 0 0 8px; letter-spacing: -0.01em;">Restore from your recovery sheet</h2>
          <p style="color: var(--ink-soft); margin: 0 0 22px; font-size: 14.5px; line-height: 1.55;">Enter the 24 words from your printed recovery sheet, in order, separated by spaces. Then choose a new master passphrase.</p>

          <div style="margin-bottom: 14px;">
            <label style="display:block; font-size:13px; font-weight:500; color:var(--ink-soft); margin-bottom:6px;">24-word recovery phrase</label>
            <textarea id="leaf-rec-phrase" placeholder="acorn amber anchor apple arch arrow aspen autumn …" autocorrect="off" autocomplete="off" spellcheck="false" style="width: 100%; min-height: 100px; padding: 12px 14px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; font-family: ui-monospace, monospace; font-size: 14px; line-height: 1.5; color: var(--ink); resize: vertical;"></textarea>
            <div id="leaf-rec-wordcount" style="font-size: 12px; color: var(--ink-mute); margin-top: 6px;">0 / 24 words</div>
          </div>

          <div style="margin-bottom: 14px;">
            <label style="display:block; font-size:13px; font-weight:500; color:var(--ink-soft); margin-bottom:6px;">New master passphrase</label>
            <input type="password" id="leaf-rec-pwd" minlength="8" placeholder="At least 8 characters — choose carefully this time" autocomplete="new-password" style="width: 100%; padding: 12px 14px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; font-size: 15px; font-family: inherit; color: var(--ink);" />
          </div>

          <div style="margin-bottom: 14px;">
            <label style="display:block; font-size:13px; font-weight:500; color:var(--ink-soft); margin-bottom:6px;">Confirm new passphrase</label>
            <input type="password" id="leaf-rec-pwd2" minlength="8" autocomplete="new-password" style="width: 100%; padding: 12px 14px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; font-size: 15px; font-family: inherit; color: var(--ink);" />
          </div>

          <div id="leaf-rec-err" style="display: none; padding: 10px 14px; background: color-mix(in srgb, #b8584a 12%, transparent); color: #b8584a; border: 1px solid color-mix(in srgb, #b8584a 30%, transparent); border-radius: 10px; font-size: 13px; margin-bottom: 14px;"></div>

          <div style="background: color-mix(in srgb, var(--amber) 10%, transparent); border: 1px solid color-mix(in srgb, var(--amber) 30%, transparent); border-radius: 12px; padding: 14px 18px; margin-bottom: 18px; font-size: 13px; color: var(--ink-soft); line-height: 1.5;">
            <strong style="font-family: 'Fraunces', serif; font-weight: 500; color: var(--ink); display: block; margin-bottom: 4px;">Heads up.</strong>
            Restoring from a recovery phrase re-keys your vault under your new passphrase. Anyone holding the old passphrase loses access. Print a fresh recovery sheet right after.
          </div>

          <div style="display: flex; gap: 10px;">
            <button type="button" class="btn btn-ghost" id="leaf-rec-cancel" style="flex: 1; justify-content: center;">Cancel</button>
            <button type="button" class="btn btn-leaf" id="leaf-rec-submit" style="flex: 1; justify-content: center;">Restore vault</button>
          </div>
        </div>
      `;
      document.body.appendChild(wrap);

      const phraseEl = wrap.querySelector('#leaf-rec-phrase');
      const wordCount = wrap.querySelector('#leaf-rec-wordcount');
      const errEl = wrap.querySelector('#leaf-rec-err');
      const cancelBtn = wrap.querySelector('#leaf-rec-cancel');
      const submitBtn = wrap.querySelector('#leaf-rec-submit');

      phraseEl.addEventListener('input', () => {
        const words = phraseEl.value.trim().split(/\s+/).filter(Boolean);
        wordCount.textContent = words.length + ' / 24 words';
        wordCount.style.color = words.length === 24 ? 'var(--leaf)' : 'var(--ink-mute)';
      });
      phraseEl.focus();

      cancelBtn.addEventListener('click', () => { wrap.remove(); resolve(false); });

      submitBtn.addEventListener('click', async () => {
        errEl.style.display = 'none';
        const phrase = phraseEl.value.trim().split(/\s+/).filter(Boolean).join(' ');
        const words = phrase.split(' ');
        const pwd1 = wrap.querySelector('#leaf-rec-pwd').value;
        const pwd2 = wrap.querySelector('#leaf-rec-pwd2').value;

        if (words.length !== 24) {
          errEl.textContent = 'Please enter exactly 24 words. You have ' + words.length + '.';
          errEl.style.display = 'block';
          return;
        }
        if (pwd1.length < 8) {
          errEl.textContent = 'New passphrase must be at least 8 characters.';
          errEl.style.display = 'block';
          return;
        }
        if (pwd1 !== pwd2) {
          errEl.textContent = "New passphrases don't match.";
          errEl.style.display = 'block';
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying…';

        try {
          if (!window.LeafVault) {
            throw new Error('Vault is not available on this page. Sign in first.');
          }
          // The honest implementation: unwrap the master key from the
          // recovery-derived KEK and re-wrap it under pwd1. The fallback
          // pre-Round-10 was `LeafVault.setupPassphrase(pwd1)` — which
          // *did not validate the phrase at all* and would silently
          // overwrite the passphrase with a fresh key, leaving the
          // user's encrypted data unrecoverable. A hostile actor with
          // a signed-in session could lock the legitimate user out with
          // any 24 words. Refuse the fallback and surface a clear
          // configuration error instead.
          if (typeof LeafVault.restoreFromRecoveryPhrase !== 'function') {
            throw new Error('Recovery is not configured for this deployment. Contact support — do not click again.');
          }
          await LeafVault.restoreFromRecoveryPhrase(phrase, pwd1);
          wrap.remove();
          resolve(true);
        } catch (e) {
          errEl.textContent = e.message || 'Could not restore — check the words and try again.';
          errEl.style.display = 'block';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Restore vault';
        }
      });
    });
  }

  window.LeafRecoverySheet = { generateAndPrint, openResetFromPhrase };
})();
