// Avatar upload + display.
//
// Real mode: uploads to a Supabase Storage `avatars` bucket and stores the
// public URL on the user's account row.
// Demo mode: keeps the dataURL in localStorage so it survives across pages.
//
// Public surface:
//   await LeafAvatar.set(file)       → { url }
//   await LeafAvatar.get()           → string | null
//   await LeafAvatar.clear()
//   LeafAvatar.applyTo(el, fallback) → renders into <img> or background
//
// All processing happens on the client: we resize to 256×256 square via canvas
// to keep payloads small (<30KB JPEG).

(function () {
  const KEY = 'leaf-avatar';
  const SIZE = 256;
  const QUALITY = 0.85;

  function getLocal() { return localStorage.getItem(KEY); }
  function setLocal(v) { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); }

  // Center-crop + resize to a square JPEG dataURL
  function processFile(file) {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) return reject(new Error('Not an image file.'));
      if (file.size > 10 * 1024 * 1024) return reject(new Error('Image too large (max 10 MB).'));

      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = SIZE; canvas.height = SIZE;
        const ctx = canvas.getContext('2d');

        // Center-crop to square then scale down
        const sw = img.naturalWidth, sh = img.naturalHeight;
        const side = Math.min(sw, sh);
        const sx = (sw - side) / 2;
        const sy = (sh - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, SIZE, SIZE);

        URL.revokeObjectURL(url);
        canvas.toBlob(
          (blob) => blob ? resolve(blob) : reject(new Error('Could not encode image.')),
          'image/jpeg',
          QUALITY
        );
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image.')); };
      img.src = url;
    });
  }

  function blobToDataUrl(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    });
  }

  async function uploadToSupabase(blob) {
    if (!window.LeafDB || LeafDB.mode !== 'supabase') return null;
    const session = await LeafDB.auth.getSession();
    if (!session?.user?.id) throw new Error('Not signed in.');

    // Use the official client's storage API
    if (!LeafDB.raw) throw new Error('Supabase client not ready.');
    const path = session.user.id + '/avatar.jpg';
    const { error: uploadErr } = await LeafDB.raw.storage
      .from('avatars')
      .upload(path, blob, {
        cacheControl: '3600',
        upsert: true,
        contentType: 'image/jpeg',
      });
    if (uploadErr) throw uploadErr;

    const { data: urlData } = LeafDB.raw.storage.from('avatars').getPublicUrl(path);
    const publicUrl = urlData?.publicUrl;
    if (!publicUrl) throw new Error('Could not get public URL for avatar.');

    // Cache-bust so the new avatar replaces the old in <img> tags immediately
    return publicUrl + '?v=' + Date.now();
  }

  async function set(file) {
    const blob = await processFile(file);

    // Always cache locally for instant display + offline
    const dataUrl = await blobToDataUrl(blob);
    setLocal(dataUrl);

    // Try to push to Supabase if configured. Fallback to local-only.
    try {
      const remoteUrl = await uploadToSupabase(blob);
      if (remoteUrl) {
        // Update the accounts row so other devices see it on next sign-in
        try {
          const session = await LeafDB.auth.getSession();
          if (session?.user?.id) {
            await LeafDB.from('accounts').update(session.user.id, { avatar_url: remoteUrl });
          }
        } catch {}
        return { url: remoteUrl, local: false };
      }
    } catch (e) {
      console.warn('[leaf] avatar upload failed, kept locally:', e.message);
    }
    return { url: dataUrl, local: true };
  }

  async function get() {
    // Prefer the remote URL on the account row (works across devices), fall back to local
    if (window.LeafDB && LeafDB.mode === 'supabase') {
      try {
        const session = await LeafDB.auth.getSession();
        if (session?.user?.id) {
          const acct = await LeafDB.from('accounts').get(session.user.id);
          if (acct?.avatar_url) return acct.avatar_url;
        }
      } catch {}
    }
    return getLocal();
  }

  async function clear() {
    setLocal(null);
    try {
      if (window.LeafDB && LeafDB.mode === 'supabase' && LeafDB.raw) {
        const session = await LeafDB.auth.getSession();
        if (session?.user?.id) {
          await LeafDB.raw.storage.from('avatars').remove([session.user.id + '/avatar.jpg']);
          await LeafDB.from('accounts').update(session.user.id, { avatar_url: null });
        }
      }
    } catch {}
  }

  // Render an avatar into an element. If `el` is an <img>, sets src.
  // Otherwise sets a background-image (so the existing colored circle still
  // shows initials when the image is missing).
  async function applyTo(el, fallbackInitials) {
    if (!el) return;
    const url = await get();
    if (url) {
      if (el.tagName === 'IMG') {
        el.src = url;
        el.style.objectFit = 'cover';
      } else {
        el.style.backgroundImage = 'url(' + url + ')';
        el.style.backgroundSize = 'cover';
        el.style.backgroundPosition = 'center';
        el.textContent = '';
      }
    } else if (fallbackInitials != null) {
      if (el.tagName !== 'IMG') {
        el.style.backgroundImage = '';
        el.textContent = fallbackInitials;
      }
    }
  }

  window.LeafAvatar = { set, get, clear, applyTo };
})();
