// Block-based composer for vault posts.
// State lives in window.Composer; blocks render as DOM nodes inside #blocks.

(function () {
  const Composer = {
    blocks: [],
    title: '',
    meta: { recipient: '', package: 'sentinel', release: 'on-trigger', note: '' },
    activeBlockId: null,

    nextId() { return 'b_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6); },

    add(type, content = {}, position = -1) {
      const block = { id: this.nextId(), type, ...content };
      if (position >= 0 && position < this.blocks.length) this.blocks.splice(position, 0, block);
      else this.blocks.push(block);
      this.render();
      this.focusBlock(block.id);
      return block;
    },

    remove(id) {
      this.blocks = this.blocks.filter(b => b.id !== id);
      if (!this.blocks.length) this.add('text', { html: '' });
      else this.render();
    },

    update(id, patch) {
      const b = this.blocks.find(x => x.id === id);
      if (b) Object.assign(b, patch);
    },

    moveUp(id) {
      const i = this.blocks.findIndex(b => b.id === id);
      if (i > 0) {
        [this.blocks[i - 1], this.blocks[i]] = [this.blocks[i], this.blocks[i - 1]];
        this.render();
      }
    },
    moveTo(id, targetIndex) {
      const i = this.blocks.findIndex(b => b.id === id);
      if (i < 0 || i === targetIndex) return;
      const [moved] = this.blocks.splice(i, 1);
      // Adjust targetIndex if we removed an item before it
      const adj = i < targetIndex ? targetIndex - 1 : targetIndex;
      this.blocks.splice(Math.max(0, Math.min(adj, this.blocks.length)), 0, moved);
      this.render();
    },

    bindDragDrop() {
      const root = document.getElementById('blocks');
      if (!root) return;
      const blocks = root.querySelectorAll('[data-block-id]');
      let draggedId = null;
      let dropIndicator = null;

      const ensureIndicator = () => {
        if (dropIndicator) return dropIndicator;
        dropIndicator = document.createElement('div');
        dropIndicator.className = 'block-drop-indicator';
        return dropIndicator;
      };

      blocks.forEach(blockEl => {
        const id = blockEl.dataset.blockId;
        const grip = blockEl.querySelector('.bh-grip');
        if (!grip) return;

        grip.addEventListener('dragstart', (e) => {
          draggedId = id;
          blockEl.classList.add('dragging');
          e.dataTransfer.effectAllowed = 'move';
          // Some browsers need a string payload to start the drag
          try { e.dataTransfer.setData('text/plain', id); } catch {}
          // Use the whole block as the drag image, not just the tiny grip
          try { e.dataTransfer.setDragImage(blockEl, 20, 20); } catch {}
        });
        grip.addEventListener('dragend', () => {
          blockEl.classList.remove('dragging');
          dropIndicator?.remove();
          dropIndicator = null;
          draggedId = null;
        });

        blockEl.addEventListener('dragover', (e) => {
          if (!draggedId || draggedId === id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = blockEl.getBoundingClientRect();
          const above = (e.clientY - rect.top) < rect.height / 2;
          const ind = ensureIndicator();
          if (above) blockEl.parentNode.insertBefore(ind, blockEl);
          else blockEl.parentNode.insertBefore(ind, blockEl.nextSibling);
        });
        blockEl.addEventListener('drop', (e) => {
          if (!draggedId || draggedId === id) return;
          e.preventDefault();
          const rect = blockEl.getBoundingClientRect();
          const above = (e.clientY - rect.top) < rect.height / 2;
          const targetIdx = this.blocks.findIndex(b => b.id === id) + (above ? 0 : 1);
          this.moveTo(draggedId, targetIdx);
        });
      });

      // Allow dropping at the very end if released over empty composer area
      root.addEventListener('dragover', (e) => {
        if (!draggedId) return;
        // Only trigger if the cursor is below all blocks
        const last = root.lastElementChild;
        if (last && e.clientY > last.getBoundingClientRect().bottom) {
          e.preventDefault();
          const ind = ensureIndicator();
          root.appendChild(ind);
        }
      });
      root.addEventListener('drop', (e) => {
        if (!draggedId) return;
        const last = root.lastElementChild;
        if (last && dropIndicator?.parentNode === root && root.lastElementChild === dropIndicator) {
          e.preventDefault();
          this.moveTo(draggedId, this.blocks.length);
        }
      });
    },
    moveDown(id) {
      const i = this.blocks.findIndex(b => b.id === id);
      if (i >= 0 && i < this.blocks.length - 1) {
        [this.blocks[i + 1], this.blocks[i]] = [this.blocks[i], this.blocks[i + 1]];
        this.render();
      }
    },

    focusBlock(id) {
      setTimeout(() => {
        const el = document.querySelector(`[data-block-id="${id}"] [contenteditable]`);
        if (el) {
          el.focus();
          const r = document.createRange();
          r.selectNodeContents(el); r.collapse(false);
          const sel = window.getSelection();
          sel.removeAllRanges(); sel.addRange(r);
        }
      }, 30);
    },

    // Speech-to-text dictation. Uses the Web Speech API (Chromium-only on
    // most platforms). Active recognition is per-block; clicking the same
    // mic again stops it. Switching blocks stops the previous session.
    _dictation: null,
    toggleDictate(id, btn) {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return;
      // Already running for this block — stop
      if (this._dictation && this._dictation.id === id) {
        try { this._dictation.rec.stop(); } catch {}
        return;
      }
      // Running for a different block — stop that first
      if (this._dictation) {
        try { this._dictation.rec.stop(); } catch {}
      }
      const el = document.querySelector(`[data-block-id="${id}"] [contenteditable]`);
      if (!el) return;

      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = (navigator.language || 'en-US');
      this._dictation = { id, rec, btn };
      btn.classList.add('listening');
      btn.title = 'Stop dictation';

      let finalBuf = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalBuf += r[0].transcript + ' ';
          else interim += r[0].transcript;
        }
        // Append finals into the block; show interim as a faint span
        const sep = (el.textContent && !el.textContent.match(/\s$/)) ? ' ' : '';
        const finalHtml = (this._initialHtml || '') + (finalBuf ? sep + this._escape(finalBuf.trim()) + ' ' : '');
        const interimHtml = interim ? `<span style="opacity:.55;">${this._escape(interim)}</span>` : '';
        el.innerHTML = finalHtml + interimHtml;
        this.update(id, { html: el.innerHTML });
        // Move caret to end so the user sees fresh text
        const range = document.createRange();
        range.selectNodeContents(el); range.collapse(false);
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      };
      rec.onerror = (ev) => {
        this._stopDictation(ev.error === 'not-allowed' ? 'Microphone permission denied.' : 'Dictation error.');
      };
      rec.onend = () => { this._stopDictation(); };

      this._initialHtml = el.innerHTML.replace(/<span style="opacity:[^"]+">[^<]*<\/span>/g, '');
      try {
        rec.start();
        if (typeof showToast === 'function') showToast('Listening… click the mic again to stop.');
      } catch (e) {
        this._stopDictation('Could not start dictation.');
      }
    },
    _stopDictation(msg) {
      if (this._dictation) {
        const { btn, id } = this._dictation;
        btn?.classList?.remove('listening');
        if (btn) btn.title = 'Dictate (speech to text)';
        // Strip any leftover interim span
        const el = document.querySelector(`[data-block-id="${id}"] [contenteditable]`);
        if (el) {
          el.innerHTML = el.innerHTML.replace(/<span style="opacity:[^"]+">[^<]*<\/span>/g, '');
          this.update(id, { html: el.innerHTML });
        }
      }
      this._dictation = null;
      this._initialHtml = '';
      if (msg && window.LeafToast) LeafToast(msg);
    },
    _escape(s) {
      return String(s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    },

    render() {
      const root = document.getElementById('blocks');
      if (!root) return;
      root.innerHTML = this.blocks.map(b => this.renderBlock(b)).join('');
      this.bindHandlers();
      this.refreshEmptyHint();
    },

    refreshEmptyHint() {
      const hint = document.getElementById('compose-empty-hint');
      if (!hint) return;
      const isEmpty = this.blocks.length === 1 &&
        this.blocks[0].type === 'text' && !(this.blocks[0].html || '').trim();
      hint.style.display = isEmpty ? 'block' : 'none';
    },

    renderBlock(b) {
      const isProse = ['text', 'heading', 'quote', 'list'].includes(b.type);
      const speechSupported = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
      const dictateBtn = (isProse && speechSupported)
        ? `<button class="bh-btn bh-dictate" data-action="dictate" title="Dictate (speech to text)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 11v3M9 8V6a3 3 0 0 1 6 0v2"/><rect x="6" y="11" width="12" height="9" rx="2" fill="none"/><path d="M19 12a7 7 0 0 1-14 0M12 19v3"/></svg></button>`
        : '';
      const handle = `
        <div class="block-handle" data-handle>
          <button class="bh-btn bh-grip" data-action="grip" draggable="true" title="Drag to reorder"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg></button>
          <button class="bh-btn" data-action="move-up" title="Move up"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m18 15-6-6-6 6"/></svg></button>
          <button class="bh-btn" data-action="move-down" title="Move down"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg></button>
          ${dictateBtn}
          <button class="bh-btn" data-action="remove" title="Remove block"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
      `;
      const inserter = `<button class="block-insert" data-insert-after="${b.id}" title="Add a block here">+</button>`;
      const inner = (() => {
        switch (b.type) {
          case 'heading':
            return `<h2 contenteditable="true" data-field="html" data-placeholder="A title or section header…" class="bk-heading">${b.html || ''}</h2>`;
          case 'text':
            return `<div contenteditable="true" data-field="html" data-placeholder="Write here. Press / for blocks, or just keep typing." class="bk-text">${b.html || ''}</div>`;
          case 'quote':
            return `<blockquote contenteditable="true" data-field="html" data-placeholder="Something worth setting apart." class="bk-quote">${b.html || ''}</blockquote>`;
          case 'list':
            return `<ul contenteditable="true" data-field="html" class="bk-list">${b.html || '<li></li>'}</ul>`;
          case 'divider':
            return `<hr class="bk-divider" />`;
          case 'photo': {
            const url = b._url || '';
            return `
              <figure class="bk-photo">
                <div class="bk-media-wrap">
                  ${url ? `<img src="${url}" alt="" />` : `<div class="bk-loading">Decrypting photo…</div>`}
                </div>
                <figcaption contenteditable="true" data-field="caption" data-placeholder="Add a caption (optional)">${b.caption || ''}</figcaption>
              </figure>
            `;
          }
          case 'photo-grid': {
            const grid = (b.urls || []).map(u => `<img src="${u}" alt="" />`).join('') || (b.mediaIds || []).map(() => `<div class="bk-loading">Decrypting…</div>`).join('');
            return `
              <figure class="bk-photo">
                <div class="bk-photo-grid">${grid}</div>
                <figcaption contenteditable="true" data-field="caption" data-placeholder="A note about these photos…">${b.caption || ''}</figcaption>
              </figure>
            `;
          }
          case 'video': {
            const url = b._url || '';
            const dur = b.duration ? LeafVault.fmtDuration(b.duration) : '';
            return `
              <figure class="bk-video">
                <div class="bk-media-wrap">
                  ${url ? `<video src="${url}" controls preload="metadata"></video>` : `<div class="bk-loading">Decrypting video…</div>`}
                  ${dur ? `<span class="bk-dur">${dur}</span>` : ''}
                </div>
                <figcaption contenteditable="true" data-field="caption" data-placeholder="Caption · what should they know about this clip?">${b.caption || ''}</figcaption>
              </figure>
            `;
          }
          case 'audio': {
            const url = b._url || '';
            const dur = b.duration ? LeafVault.fmtDuration(b.duration) : '';
            return `
              <figure class="bk-audio">
                <div class="bk-audio-card">
                  <div class="bk-audio-waves" aria-hidden="true">${'<i></i>'.repeat(48)}</div>
                  <div class="bk-audio-row">
                    ${url ? `<audio src="${url}" controls></audio>` : `<div class="bk-loading">Decrypting audio…</div>`}
                    <span class="bk-dur">${dur}</span>
                  </div>
                </div>
                <figcaption contenteditable="true" data-field="caption" data-placeholder="Title or note for this clip…">${b.caption || ''}</figcaption>
              </figure>
            `;
          }
        }
        return '';
      })();

      return `
        <div class="block" data-block-id="${b.id}" data-block-type="${b.type}">
          ${handle}
          <div class="block-body">${inner}</div>
          ${inserter}
        </div>
      `;
    },

    bindHandlers() {
      // Edit handlers
      document.querySelectorAll('[data-block-id] [contenteditable]').forEach(el => {
        const block = el.closest('[data-block-id]');
        const id = block.dataset.blockId;
        const field = el.dataset.field;
        // placeholder
        const refresh = () => {
          const empty = !el.textContent.trim() && !el.querySelector('img,video,audio,li');
          el.dataset.empty = empty ? 'true' : 'false';
        };
        refresh();
        el.addEventListener('input', () => {
          this.update(id, { [field]: el.innerHTML });
          refresh();
          this.refreshEmptyHint();
        });
        el.addEventListener('keydown', (e) => {
          this.handleKey(e, id, el);
        });
      });

      // Block handle buttons
      document.querySelectorAll('[data-block-id] [data-action]').forEach(b => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = b.closest('[data-block-id]').dataset.blockId;
          const a = b.dataset.action;
          if (a === 'move-up') this.moveUp(id);
          else if (a === 'move-down') this.moveDown(id);
          else if (a === 'remove') this.remove(id);
          else if (a === 'dictate') this.toggleDictate(id, b);
        });
      });

      // Drag and drop reordering — uses HTML5 DnD on the grip handle
      this.bindDragDrop();

      // Insert button
      document.querySelectorAll('[data-insert-after]').forEach(b => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const after = b.dataset.insertAfter;
          this.activeBlockId = after;
          openInsertMenu(b, after);
        });
      });
    },

    handleKey(e, id, el) {
      // Markdown-style shortcuts: trigger when the user types a marker as the
      // very first thing in an empty text block, then types space.
      // Examples: "# " → heading, "> " → quote, "- " → list, "--- " → divider
      if (e.key === ' ') {
        const block = this.blocks.find(b => b.id === id);
        if (block && block.type === 'text') {
          const text = el.textContent;
          let conversion = null;
          if (text === '#') conversion = { type: 'heading', html: '' };
          else if (text === '##') conversion = { type: 'heading', html: '' };
          else if (text === '>') conversion = { type: 'quote', html: '' };
          else if (text === '-' || text === '*') conversion = { type: 'list', html: '<li></li>' };
          else if (text === '---' || text === '***') conversion = { type: 'divider' };
          if (conversion) {
            e.preventDefault();
            const idx = this.blocks.findIndex(b => b.id === id);
            // Replace the current block with the converted one
            this.blocks.splice(idx, 1);
            const newBlock = this.add(conversion.type, conversion, idx);
            // Dividers don't take focus — drop a fresh text block after
            if (conversion.type === 'divider') {
              this.add('text', { html: '' }, idx + 1);
              this.focusBlock(this.blocks[idx + 1].id);
            } else {
              this.focusBlock(newBlock.id);
            }
            return;
          }
        }
      }

      // Enter splits text/heading/quote into a new text block
      if (e.key === 'Enter' && !e.shiftKey) {
        const block = this.blocks.find(b => b.id === id);
        if (!block) return;
        if (['text', 'heading', 'quote'].includes(block.type)) {
          e.preventDefault();
          const idx = this.blocks.findIndex(b => b.id === id);
          this.add('text', { html: '' }, idx + 1);
        }
      }
      // Backspace at start of empty text block: remove it
      if (e.key === 'Backspace') {
        const block = this.blocks.find(b => b.id === id);
        if (block && block.type === 'text' && !el.textContent.trim() && this.blocks.length > 1) {
          e.preventDefault();
          const idx = this.blocks.findIndex(b => b.id === id);
          this.remove(id);
          if (this.blocks[idx - 1]) this.focusBlock(this.blocks[idx - 1].id);
        }
        // Backspace on empty heading/quote/list at start: convert back to text
        if (block && ['heading', 'quote', 'list'].includes(block.type) && (!el.textContent.trim() || (block.type === 'list' && el.textContent.trim() === ''))) {
          e.preventDefault();
          this.update(id, { type: 'text', html: '' });
          this.render();
          this.focusBlock(id);
        }
      }
      // Slash command
      if (e.key === '/' && el.textContent.trim() === '') {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        openInsertMenu(el, id, true);
      }
    },

    serialize() {
      // Strip _url runtime fields before saving
      return {
        title: this.title,
        meta: this.meta,
        blocks: this.blocks.map(b => {
          const { _url, urls, ...rest } = b;
          return rest;
        }),
      };
    },

    reset() {
      this.blocks = [{ id: this.nextId(), type: 'text', html: '' }];
      this.title = '';
      this.meta = { recipient: '', package: 'sentinel', release: 'on-trigger', note: '' };
      const t = document.getElementById('compose-title'); if (t) t.value = '';
      const r = document.getElementById('meta-recipient'); if (r) r.value = '';
      const p = document.getElementById('meta-package'); if (p) p.value = 'sentinel';
      const rl = document.getElementById('meta-release'); if (rl) rl.value = 'on-trigger';
      const n = document.getElementById('meta-note'); if (n) n.value = '';
      this.render();
    },

    init() {
      if (!this.blocks.length) this.blocks = [{ id: this.nextId(), type: 'text', html: '' }];
      this.render();
    },
  };
  window.Composer = Composer;

  // ============= INSERT MENU =============
  function openInsertMenu(anchor, blockId, replace = false) {
    closeInsertMenu();
    const m = document.createElement('div');
    m.id = 'insert-menu';
    m.className = 'insert-menu';
    const items = [
      { type: 'text', icon: '📝', label: 'Paragraph', desc: 'Just plain prose.' },
      { type: 'heading', icon: 'H', label: 'Heading', desc: 'A section title.' },
      { type: 'quote', icon: '"', label: 'Quote', desc: 'Set apart a sentence.' },
      { type: 'list', icon: '•', label: 'List', desc: 'A bulleted list.' },
      { type: 'divider', icon: '—', label: 'Divider', desc: 'Visual break.' },
      { type: 'photo-upload', icon: 'pic', label: 'Photos', desc: 'Drop or browse images.' },
      { type: 'video-upload', icon: 'vid', label: 'Video file', desc: 'Drop or browse a video.' },
      { type: 'audio-upload', icon: 'aud', label: 'Audio file', desc: 'Drop or browse audio.' },
      { type: 'video-record', icon: 'rec', label: 'Record video', desc: 'Open the camera.' },
      { type: 'audio-record', icon: 'mic', label: 'Record audio', desc: 'Just the microphone.' },
    ];
    m.innerHTML = items.map(it => `
      <button class="insert-item" data-i-type="${it.type}">
        <span class="insert-icon">${it.icon}</span>
        <span><strong>${it.label}</strong><small>${it.desc}</small></span>
      </button>
    `).join('');
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = (window.scrollY + r.bottom + 8) + 'px';
    m.style.left = Math.min(window.innerWidth - 320, Math.max(20, r.left)) + 'px';

    m.querySelectorAll('.insert-item').forEach(b => {
      b.addEventListener('click', () => {
        const t = b.dataset.iType;
        handleInsert(t, blockId, replace);
        closeInsertMenu();
      });
    });
    setTimeout(() => document.addEventListener('click', outsideClick, { once: true }), 0);
  }

  function outsideClick(e) {
    if (!e.target.closest('#insert-menu')) closeInsertMenu();
  }
  function closeInsertMenu() {
    const m = document.getElementById('insert-menu');
    if (m) m.remove();
  }

  async function handleInsert(type, blockId, replace) {
    const idx = Composer.blocks.findIndex(b => b.id === blockId);
    const at = replace ? idx : idx + 1;
    if (replace) Composer.blocks.splice(idx, 1);

    if (type === 'text' || type === 'heading' || type === 'quote' || type === 'list' || type === 'divider') {
      Composer.add(type, type === 'list' ? { html: '<li></li>' } : {}, at);
      return;
    }
    if (type === 'photo-upload') return openFilePicker('image', at, 'photo');
    if (type === 'video-upload') return openFilePicker('video', at, 'video');
    if (type === 'audio-upload') return openFilePicker('audio', at, 'audio');
    if (type === 'video-record') return openVideoRecorder(at);
    if (type === 'audio-record') return openAudioRecorder(at);
  }

  function openFilePicker(accept, at, blockType) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept + '/*';
    inp.multiple = blockType === 'photo';
    inp.onchange = async () => {
      const files = [...inp.files];
      if (!files.length) return;
      await ingestFiles(files, blockType, at);
    };
    inp.click();
  }

  // ============= FILE INGEST =============
  async function ingestFiles(files, hint, at = -1) {
    // Sort files by type
    const byKind = (f) => f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : f.type.startsWith('image/') ? 'photo' : null;
    const groups = { video: [], audio: [], photo: [] };
    files.forEach(f => { const k = byKind(f); if (k) groups[k].push(f); });

    // Photos go into a single grid block (or single photo)
    if (groups.photo.length) {
      const block = Composer.add('photo-grid', { mediaIds: [], urls: [], caption: '' }, at);
      const ids = [], urls = [];
      for (const file of groups.photo) {
        const m = await ingestMedia(file, 'photo', block.id);
        ids.push(m.id);
        const blob = await LeafVault.vaultRetrieve(m.id);
        urls.push(URL.createObjectURL(blob));
      }
      // If only 1 photo, demote to single photo block
      if (ids.length === 1) {
        Composer.update(block.id, { type: 'photo', mediaId: ids[0], _url: urls[0] });
      } else {
        Composer.update(block.id, { mediaIds: ids, urls });
      }
      Composer.render();
    }

    // Each video / audio gets its own block
    for (const f of groups.video) {
      const block = Composer.add('video', { mediaId: null, _url: null, caption: '' }, at < 0 ? -1 : (at + 1));
      const m = await ingestMedia(f, 'video', block.id);
      const dur = await probeDuration(f);
      const blob = await LeafVault.vaultRetrieve(m.id);
      Composer.update(block.id, { mediaId: m.id, duration: dur, _url: URL.createObjectURL(blob) });
      Composer.render();
    }
    for (const f of groups.audio) {
      const block = Composer.add('audio', { mediaId: null, _url: null, caption: '' }, at < 0 ? -1 : (at + 1));
      const m = await ingestMedia(f, 'audio', block.id);
      const dur = await probeDuration(f, true);
      const blob = await LeafVault.vaultRetrieve(m.id);
      Composer.update(block.id, { mediaId: m.id, duration: dur, _url: URL.createObjectURL(blob) });
      Composer.render();
    }
  }
  window.composerIngestFiles = ingestFiles;
  window.composerOpenVideoRecorder = openVideoRecorder;
  window.composerOpenAudioRecorder = openAudioRecorder;

  async function ingestMedia(file, type, blockId) {
    const node = document.querySelector(`[data-block-id="${blockId}"]`);
    if (node) {
      let label = node.querySelector('.bk-loading');
      if (label) {
        label.innerHTML = `<div class="bk-progress"><div class="bk-progress-bar" id="prg-${blockId}"></div></div><div class="bk-progress-label" id="lbl-${blockId}">Encrypting on device…</div>`;
      }
    }

    // If the composer has a current recipient selected, pass their ID through so
    // vault-crypto.encryptDekForRecipients fires at upload time (when the DEK
    // is still in memory).
    const recipientIds = Composer.meta?.recipient ? [Composer.meta.recipient] : [];

    const m = await LeafVault.mediaIngest(file, type, (p) => {
      const bar = document.getElementById('prg-' + blockId);
      const lbl = document.getElementById('lbl-' + blockId);
      if (lbl) lbl.textContent = p.label || p.stage || '';
      if (bar) {
        const stages = ['reading','hashing','encrypting','fragmenting','uploading','sealing','done'];
        const i = stages.indexOf(p.stage);
        bar.style.width = (((i + 1) / stages.length) * 100) + '%';
      }
    }, { recipientIds });
    return m;
  }

  function probeDuration(file, audio = false) {
    return new Promise(resolve => {
      const el = document.createElement(audio ? 'audio' : 'video');
      el.preload = 'metadata';
      el.onloadedmetadata = () => { resolve(el.duration || null); URL.revokeObjectURL(el.src); };
      el.onerror = () => resolve(null);
      el.src = URL.createObjectURL(file);
    });
  }

  // ============= IN-PAGE RECORDERS =============
  async function openVideoRecorder(at) {
    const modal = makeModal('Record video');
    modal.querySelector('.modal-body').innerHTML = `
      <div class="rec-stage" id="rec-stage">
        <video id="rec-pv" autoplay muted playsinline></video>
        <span class="rec-live" id="rec-live" style="display:none;"><span class="pulse"></span> REC</span>
        <span class="rec-timer" id="rec-timer">00:00</span>
      </div>
      <div class="rec-actions">
        <button class="rec-btn-big" id="rec-toggle"></button>
        <span id="rec-status" class="muted" style="font-size:13px;">Press to start. Camera and mic only when you do.</span>
      </div>
    `;
    let stream, recorder, chunks = [], blob = null, t0 = 0, dur = 0, ti;
    const v = modal.querySelector('#rec-pv');
    const btn = modal.querySelector('#rec-toggle');
    btn.classList.remove('recording');

    async function start() {
      try {
        // iOS Safari is happier with simpler constraints
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            facingMode: 'user',
          },
          audio: true,
        });
      } catch (err) {
        const msg = err.name === 'NotAllowedError'
          ? 'Camera permission was denied. Tap the camera icon in your browser\'s address bar to allow it.'
          : err.name === 'NotFoundError'
            ? 'No camera found. Plug one in or try a different device.'
            : 'Could not start camera: ' + (err.message || err.name);
        showToast(msg);
        return;
      }
      v.srcObject = stream;
      v.setAttribute('playsinline', 'true'); // critical for iOS — without this, video shows fullscreen
      v.setAttribute('autoplay', 'true');
      v.muted = true;

      // MIME negotiation — try in order of quality, with iOS-friendly fallback last
      const candidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4;codecs=h264,aac',  // iOS Safari 14.1+
        'video/mp4',
      ];
      const mime = candidates.find(m => {
        try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
      }) || '';
      try {
        recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 }) : new MediaRecorder(stream);
      } catch (err) {
        showToast('This browser can\'t record video. Try Chrome, Safari 14.1+, or Firefox.');
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      chunks = [];
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        blob = new Blob(chunks, { type: recorder.mimeType });
        const url = URL.createObjectURL(blob);
        v.srcObject = null; v.src = url; v.muted = false; v.controls = true;
        modal.querySelector('#rec-status').textContent = 'Captured — review then save.';
        // Add use button
        const acts = modal.querySelector('.modal-foot-actions');
        acts.innerHTML = `
          <button class="btn btn-ghost btn-sm" id="rec-redo">Redo</button>
          <button class="btn btn-leaf btn-sm" id="rec-use">Use this take</button>
        `;
        acts.querySelector('#rec-redo').onclick = () => {
          blob = null; chunks = []; dur = 0;
          v.removeAttribute('src'); v.controls = false; v.muted = true;
          modal.querySelector('#rec-timer').textContent = '00:00';
          modal.querySelector('.modal-foot-actions').innerHTML = '';
          modal.querySelector('#rec-status').textContent = 'Press to start.';
          btn.classList.remove('recording');
        };
        acts.querySelector('#rec-use').onclick = async () => {
          closeModal(modal);
          const file = new File([blob], 'recording-' + Date.now() + '.webm', { type: blob.type });
          const block = Composer.add('video', { mediaId: null, _url: null, caption: '' }, at < 0 ? -1 : (at + 1));
          const m = await ingestMedia(file, 'video', block.id);
          const url2 = URL.createObjectURL(blob);
          Composer.update(block.id, { mediaId: m.id, duration: dur, _url: url2 });
          Composer.render();
        };
      };
      recorder.start(1000);
      t0 = Date.now();
      ti = setInterval(() => {
        dur = (Date.now() - t0) / 1000;
        modal.querySelector('#rec-timer').textContent = fmtDur(dur);
      }, 200);
      modal.querySelector('#rec-live').style.display = 'inline-flex';
      modal.querySelector('#rec-status').textContent = 'Recording…';
      btn.classList.add('recording');
    }
    function stop() {
      recorder && recorder.state !== 'inactive' && recorder.stop();
      stream && stream.getTracks().forEach(t => t.stop());
      clearInterval(ti);
      modal.querySelector('#rec-live').style.display = 'none';
      btn.classList.remove('recording');
    }
    btn.onclick = () => {
      if (!recorder || recorder.state === 'inactive') start(); else stop();
    };
    modal.addEventListener('leaf-close', () => stop());
  }

  async function openAudioRecorder(at) {
    const modal = makeModal('Record audio');
    modal.querySelector('.modal-body').innerHTML = `
      <div class="rec-stage rec-stage-audio">
        <div class="audio-wave" id="aw">${'<i></i>'.repeat(48)}</div>
        <button class="rec-btn-big" id="rec-toggle"></button>
        <div><strong id="aud-timer">00:00</strong></div>
        <div id="aud-status" class="muted" style="font-size:13px;">Press to begin.</div>
      </div>
    `;
    let stream, recorder, chunks = [], blob = null, t0 = 0, dur = 0, ti, anim, ac;
    const btn = modal.querySelector('#rec-toggle');

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (err) {
        const msg = err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Tap the mic icon in your browser\'s address bar to allow it.'
          : err.name === 'NotFoundError'
            ? 'No microphone found.'
            : 'Could not start microphone: ' + (err.message || err.name);
        showToast(msg);
        return;
      }
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4'];
      const mime = candidates.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || '';
      try { recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); }
      catch { showToast('This browser can\'t record audio. Try a different browser.'); stream.getTracks().forEach(t => t.stop()); return; }
      chunks = [];
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        blob = new Blob(chunks, { type: 'audio/webm' });
        modal.querySelector('#aud-status').textContent = 'Captured.';
        const acts = modal.querySelector('.modal-foot-actions');
        acts.innerHTML = `
          <button class="btn btn-ghost btn-sm" id="ar-redo">Redo</button>
          <button class="btn btn-leaf btn-sm" id="ar-use">Use this take</button>
        `;
        acts.querySelector('#ar-redo').onclick = () => {
          blob = null; dur = 0;
          modal.querySelector('#aud-timer').textContent = '00:00';
          modal.querySelector('.modal-foot-actions').innerHTML = '';
          modal.querySelector('#aud-status').textContent = 'Press to begin.';
          btn.classList.remove('recording');
        };
        acts.querySelector('#ar-use').onclick = async () => {
          closeModal(modal);
          const file = new File([blob], 'audio-' + Date.now() + '.webm', { type: 'audio/webm' });
          const block = Composer.add('audio', { mediaId: null, _url: null, caption: '' }, at < 0 ? -1 : (at + 1));
          const m = await ingestMedia(file, 'audio', block.id);
          const url2 = URL.createObjectURL(blob);
          Composer.update(block.id, { mediaId: m.id, duration: dur, _url: url2 });
          Composer.render();
        };
      };
      recorder.start();
      t0 = Date.now();
      ti = setInterval(() => {
        dur = (Date.now() - t0) / 1000;
        modal.querySelector('#aud-timer').textContent = fmtDur(dur);
      }, 200);
      btn.classList.add('recording');
      modal.querySelector('#aud-status').textContent = 'Recording…';
      // Visualize
      ac = new (window.AudioContext || window.webkitAudioContext)();
      const src = ac.createMediaStreamSource(stream);
      const an = ac.createAnalyser();
      an.fftSize = 64;
      src.connect(an);
      const data = new Uint8Array(an.frequencyBinCount);
      const bars = modal.querySelectorAll('#aw i');
      const tick = () => {
        an.getByteFrequencyData(data);
        for (let i = 0; i < bars.length; i++) {
          bars[i].style.height = (8 + (data[i % data.length] / 255) * 60) + 'px';
        }
        anim = requestAnimationFrame(tick);
      };
      tick();
    }
    function stop() {
      recorder && recorder.state !== 'inactive' && recorder.stop();
      stream && stream.getTracks().forEach(t => t.stop());
      cancelAnimationFrame(anim);
      clearInterval(ti);
      btn.classList.remove('recording');
    }
    btn.onclick = () => { if (!recorder || recorder.state === 'inactive') start(); else stop(); };
    modal.addEventListener('leaf-close', () => stop());
  }

  function fmtDur(s) {
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const sec = String(Math.floor(s % 60)).padStart(2, '0');
    return m + ':' + sec;
  }

  function makeModal(title) {
    const wrap = document.createElement('div');
    wrap.className = 'leaf-modal on';
    wrap.innerHTML = `
      <div class="leaf-modal-card">
        <div class="leaf-modal-head">
          <h3>${title}</h3>
          <button class="modal-close" aria-label="Close"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
        <div class="modal-body"></div>
        <div class="leaf-modal-foot">
          <span class="muted" style="font-size:12.5px;">Encrypted on this device before any byte leaves it.</span>
          <span class="modal-foot-actions"></span>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    wrap.querySelector('.modal-close').addEventListener('click', () => closeModal(wrap));
    wrap.addEventListener('click', (e) => { if (e.target === wrap) closeModal(wrap); });
    return wrap;
  }
  function closeModal(m) {
    m.dispatchEvent(new Event('leaf-close'));
    m.remove();
  }

  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return alert(msg);
    t.textContent = msg; t.classList.add('show');
    clearTimeout(window._tt);
    window._tt = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ============= GLOBAL DROP =============
  function setupGlobalDrop() {
    const drop = document.getElementById('compose-drop');
    if (!drop) return;
    let depth = 0;
    document.addEventListener('dragenter', (e) => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      depth++; drop.classList.add('on');
    });
    document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) drop.classList.remove('on'); });
    document.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
    document.addEventListener('drop', (e) => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault(); depth = 0; drop.classList.remove('on');
      const files = [...e.dataTransfer.files];
      ingestFiles(files);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    Composer.init();
    setupGlobalDrop();
  });
})();
