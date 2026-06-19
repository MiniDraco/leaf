// Prompt library — what to record when the page is blank.
//
// Designed for the moment a user opens the composer and freezes. Every prompt
// is short (a question or a sentence-starter), grouped by recipient/theme/
// life-event, and tagged so the composer can suggest relevant ones based on
// what the user has selected as the recipient relationship.
//
// Public surface:
//   LeafPrompts.list({ relationship?, theme?, mood? })  → array of prompts
//   LeafPrompts.random(filter)                           → one prompt
//   LeafPrompts.openLibrary({ onPick(prompt) })          → modal UI
//   LeafPrompts.THEMES                                   → array of available themes

(function () {
  // Each prompt: { text, theme, relationship?, mood? }
  // theme: 'origin' | 'gratitude' | 'wisdom' | 'memory' | 'apology' | 'inheritance' | 'milestone' | 'practical' | 'unfinished' | 'humor'
  // relationship: 'child' | 'parent' | 'partner' | 'friend' | 'colleague' | 'self' | 'all'
  // mood: 'tender' | 'practical' | 'reflective' | 'celebratory'
  const PROMPTS = [
    // ============ FOR A CHILD ============
    { text: 'Tell them the story of how they got their name.', theme: 'origin', relationship: 'child', mood: 'tender' },
    { text: 'Describe the first hour after they were born — who held them, what the room smelled like, what the light was doing.', theme: 'memory', relationship: 'child', mood: 'tender' },
    { text: 'What\'s one thing you wish someone had told you at twelve?', theme: 'wisdom', relationship: 'child', mood: 'reflective' },
    { text: 'Read them a bedtime story. Their favorite, or yours.', theme: 'memory', relationship: 'child', mood: 'tender' },
    { text: 'Tell them about a time they made you proud, and what specifically you noticed.', theme: 'gratitude', relationship: 'child', mood: 'tender' },
    { text: 'What was your favorite age of theirs, and why?', theme: 'memory', relationship: 'child', mood: 'reflective' },
    { text: 'The advice you wish your own parent had given you about love.', theme: 'wisdom', relationship: 'child', mood: 'reflective' },
    { text: 'A song you used to sing to them. Hum it.', theme: 'memory', relationship: 'child', mood: 'tender' },
    { text: 'Describe the day you knew you wanted to be a parent.', theme: 'origin', relationship: 'child', mood: 'tender' },
    { text: 'What you want them to know about money. The honest version.', theme: 'wisdom', relationship: 'child', mood: 'practical' },
    { text: 'A meal you cooked for them often. Walk them through how to make it.', theme: 'inheritance', relationship: 'child', mood: 'practical' },
    { text: 'What you learned from your worst job.', theme: 'wisdom', relationship: 'child', mood: 'reflective' },
    { text: 'Where to scatter your ashes (or what to do instead).', theme: 'practical', relationship: 'child', mood: 'practical' },
    { text: 'The grandparent they never met — who they were.', theme: 'inheritance', relationship: 'child', mood: 'tender' },
    { text: 'For their wedding day, if and when.', theme: 'milestone', relationship: 'child', mood: 'celebratory' },
    { text: 'For the day they become a parent.', theme: 'milestone', relationship: 'child', mood: 'celebratory' },
    { text: 'For a Tuesday that\'s harder than most.', theme: 'wisdom', relationship: 'child', mood: 'tender' },
    { text: 'What you want them to fight for, and what to let go of.', theme: 'wisdom', relationship: 'child', mood: 'reflective' },

    // ============ FOR A PARTNER ============
    { text: 'The thing you never said out loud.', theme: 'unfinished', relationship: 'partner', mood: 'tender' },
    { text: 'Describe the moment you knew.', theme: 'memory', relationship: 'partner', mood: 'tender' },
    { text: 'What you want them to do about love after you.', theme: 'wisdom', relationship: 'partner', mood: 'reflective' },
    { text: 'The fight you wish you\'d ended differently.', theme: 'apology', relationship: 'partner', mood: 'reflective' },
    { text: 'A quiet ordinary morning together you remember best.', theme: 'memory', relationship: 'partner', mood: 'tender' },
    { text: 'What you\'ve been hiding from them — even small things.', theme: 'unfinished', relationship: 'partner', mood: 'reflective' },
    { text: 'How they changed you, in ways they probably don\'t know.', theme: 'gratitude', relationship: 'partner', mood: 'tender' },
    { text: 'Permission. Specific permission. Things you want them to feel free to do.', theme: 'wisdom', relationship: 'partner', mood: 'reflective' },
    { text: 'A trip you wish you\'d taken together.', theme: 'unfinished', relationship: 'partner', mood: 'reflective' },
    { text: 'What you want them to keep, and what they should give away.', theme: 'practical', relationship: 'partner', mood: 'practical' },
    { text: 'The first thing they should do the morning after.', theme: 'wisdom', relationship: 'partner', mood: 'tender' },

    // ============ FOR A PARENT ============
    { text: 'Thank them for the specific thing you\'ve never thanked them for.', theme: 'gratitude', relationship: 'parent', mood: 'tender' },
    { text: 'Tell them what you turned out to be — the real version, not the resume.', theme: 'unfinished', relationship: 'parent', mood: 'reflective' },
    { text: 'A grudge you\'re putting down.', theme: 'apology', relationship: 'parent', mood: 'reflective' },
    { text: 'Something they did right that you didn\'t see at the time.', theme: 'gratitude', relationship: 'parent', mood: 'reflective' },
    { text: 'Describe your kid (their grandkid) at the age they raised you.', theme: 'memory', relationship: 'parent', mood: 'tender' },

    // ============ FOR A FRIEND ============
    { text: 'A specific moment they showed up that you never properly thanked them for.', theme: 'gratitude', relationship: 'friend', mood: 'tender' },
    { text: 'An inside joke. Just write it. They\'ll laugh.', theme: 'humor', relationship: 'friend', mood: 'celebratory' },
    { text: 'The truth about something you fought about.', theme: 'apology', relationship: 'friend', mood: 'reflective' },
    { text: 'A song that reminds you of them.', theme: 'memory', relationship: 'friend', mood: 'tender' },
    { text: 'What you admired about them and never said.', theme: 'gratitude', relationship: 'friend', mood: 'tender' },
    { text: 'A trip you took. Walk through it.', theme: 'memory', relationship: 'friend', mood: 'celebratory' },
    { text: 'A book they should read, and why.', theme: 'inheritance', relationship: 'friend', mood: 'practical' },

    // ============ FOR A COLLEAGUE / TEAM ============
    { text: 'What you know about the company that no one wrote down.', theme: 'practical', relationship: 'colleague', mood: 'practical' },
    { text: 'The hardest customer/client situation, and how you actually handled it.', theme: 'practical', relationship: 'colleague', mood: 'practical' },
    { text: 'The relationships that matter most. Names and notes.', theme: 'practical', relationship: 'colleague', mood: 'practical' },
    { text: 'What you got wrong, and what you learned.', theme: 'wisdom', relationship: 'colleague', mood: 'reflective' },
    { text: 'Why you chose this work in the first place.', theme: 'origin', relationship: 'colleague', mood: 'reflective' },

    // ============ ANYTHING / GENERAL ============
    { text: 'A recipe you make from memory. Walk through it slowly.', theme: 'inheritance', relationship: 'all', mood: 'practical' },
    { text: 'Tell them where you keep your important documents and why.', theme: 'practical', relationship: 'all', mood: 'practical' },
    { text: 'A story your grandparent told you that you don\'t want to lose.', theme: 'inheritance', relationship: 'all', mood: 'reflective' },
    { text: 'What you want them to know about your work, in plain language.', theme: 'wisdom', relationship: 'all', mood: 'reflective' },
    { text: 'A photo from your phone — describe what was happening just before and after.', theme: 'memory', relationship: 'all', mood: 'reflective' },
    { text: 'The smell that takes you back to your childhood, and why.', theme: 'memory', relationship: 'all', mood: 'tender' },
    { text: 'A joke. Tell a joke.', theme: 'humor', relationship: 'all', mood: 'celebratory' },
    { text: 'The book that changed your mind about something.', theme: 'wisdom', relationship: 'all', mood: 'reflective' },
    { text: 'Three things you believe that nobody around you seems to.', theme: 'wisdom', relationship: 'all', mood: 'reflective' },
    { text: 'A walk you used to take. Walk it for them.', theme: 'memory', relationship: 'all', mood: 'tender' },
    { text: 'What "home" means to you, in concrete details.', theme: 'origin', relationship: 'all', mood: 'reflective' },
    { text: 'Read aloud something you wrote a long time ago.', theme: 'memory', relationship: 'all', mood: 'reflective' },
    { text: 'The thing that scared you most as a child, and how you got over it.', theme: 'memory', relationship: 'all', mood: 'reflective' },
    { text: 'Your handwriting on something. Just a paragraph.', theme: 'inheritance', relationship: 'all', mood: 'tender' },
    { text: 'A weather you love.', theme: 'memory', relationship: 'all', mood: 'reflective' },
    { text: 'The teacher who mattered most. Their name, what they taught you.', theme: 'gratitude', relationship: 'all', mood: 'reflective' },
    { text: 'Sing badly. They\'ll love it.', theme: 'humor', relationship: 'all', mood: 'celebratory' },
    { text: 'What you want them to do with your favorite jacket / book / record.', theme: 'practical', relationship: 'all', mood: 'practical' },
    { text: 'A confession. Small or large.', theme: 'unfinished', relationship: 'all', mood: 'reflective' },
    { text: 'The night you remember best.', theme: 'memory', relationship: 'all', mood: 'tender' },
    { text: 'What you believed at twenty that you no longer believe.', theme: 'wisdom', relationship: 'all', mood: 'reflective' },
    { text: 'The advice your father / mother / grandparent gave you that you ignored.', theme: 'wisdom', relationship: 'all', mood: 'reflective' },
    { text: 'A view from a window you loved.', theme: 'memory', relationship: 'all', mood: 'reflective' },
    { text: 'A meal you ate alone that meant something.', theme: 'memory', relationship: 'all', mood: 'reflective' },
    { text: 'The compliment that landed deepest. Who said it. What it changed.', theme: 'gratitude', relationship: 'all', mood: 'tender' },
    { text: 'A small kindness someone showed you that you never repaid.', theme: 'gratitude', relationship: 'all', mood: 'reflective' },
    { text: 'Tell them about your phone\'s wallpaper, and why.', theme: 'memory', relationship: 'all', mood: 'tender' },
    { text: 'Where the will is. Where the keys are. Where the safe is.', theme: 'practical', relationship: 'all', mood: 'practical' },
  ];

  const THEMES = [
    { id: 'all',         label: 'Anything' },
    { id: 'memory',      label: 'A memory', icon: '🌳' },
    { id: 'wisdom',      label: 'Something you learned', icon: '✦' },
    { id: 'gratitude',   label: 'Gratitude', icon: '◯' },
    { id: 'inheritance', label: 'Pass something down', icon: '⊕' },
    { id: 'milestone',   label: 'For a milestone', icon: '✿' },
    { id: 'apology',     label: 'Something to clear up', icon: '◐' },
    { id: 'unfinished',  label: 'Things left unsaid', icon: '◌' },
    { id: 'practical',   label: 'Practical things', icon: '▢' },
    { id: 'humor',       label: 'A laugh', icon: '☺' },
    { id: 'origin',      label: 'A story', icon: '✜' },
  ];

  function list({ relationship, theme, mood } = {}) {
    return PROMPTS.filter(p => {
      if (relationship && relationship !== 'all' && p.relationship !== 'all' && p.relationship !== relationship) return false;
      if (theme && theme !== 'all' && p.theme !== theme) return false;
      if (mood && mood !== 'all' && p.mood !== mood) return false;
      return true;
    });
  }

  function random(filter) {
    const pool = list(filter || {});
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // ============ MODAL UI ============
  let _modalOpen = false;
  let _filter = { relationship: 'all', theme: 'all' };
  let _onPick = null;

  function openLibrary({ onPick } = {}) {
    if (_modalOpen) return;
    _modalOpen = true;
    _onPick = onPick;
    injectStyle();

    const wrap = document.createElement('div');
    wrap.id = 'leaf-prompts-modal';
    wrap.innerHTML = `
      <div class="lpm-card">
        <div class="lpm-head">
          <div>
            <h3>What if you wrote about…</h3>
            <p>Pick a topic, or just hit "surprise me" until something lands.</p>
          </div>
          <button class="lpm-close" aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>

        <div class="lpm-filters">
          <div class="lpm-filter-row">
            <label>For:</label>
            <div class="lpm-pills" id="lpm-rel">
              <button data-rel="all">Anyone</button>
              <button data-rel="child">A child</button>
              <button data-rel="partner">A partner</button>
              <button data-rel="parent">A parent</button>
              <button data-rel="friend">A friend</button>
              <button data-rel="colleague">A team</button>
            </div>
          </div>
          <div class="lpm-filter-row">
            <label>About:</label>
            <div class="lpm-pills" id="lpm-theme"></div>
          </div>
        </div>

        <div class="lpm-list" id="lpm-list"></div>

        <div class="lpm-foot">
          <button class="lpm-surprise">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="M7.5 4.27 12 6.81l4.5-2.54M3.27 6.96 12 12l8.73-5.04M12 22V12"/></svg>
            Surprise me
          </button>
          <span class="lpm-count" id="lpm-count">—</span>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    document.body.style.overflow = 'hidden';

    wrap.querySelector('.lpm-close').addEventListener('click', close);
    wrap.querySelector('.lpm-surprise').addEventListener('click', () => {
      const p = random(_filter);
      if (p) pick(p);
    });
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });

    // Theme pills
    const themePills = wrap.querySelector('#lpm-theme');
    themePills.innerHTML = THEMES.map(t => `<button data-theme="${t.id}">${t.icon ? t.icon + ' ' : ''}${t.label}</button>`).join('');

    // Wire pills
    function bindPills(rootSel, key) {
      wrap.querySelectorAll(rootSel + ' button').forEach(b => {
        b.classList.toggle('on', b.dataset[key === 'relationship' ? 'rel' : 'theme'] === _filter[key]);
        b.addEventListener('click', () => {
          _filter[key] = b.dataset[key === 'relationship' ? 'rel' : 'theme'];
          wrap.querySelectorAll(rootSel + ' button').forEach(x => x.classList.toggle('on', x === b));
          renderList();
        });
      });
    }
    bindPills('#lpm-rel', 'relationship');
    bindPills('#lpm-theme', 'theme');

    document.addEventListener('keydown', escClose);
    renderList();
  }

  function escClose(e) { if (e.key === 'Escape') close(); }

  function close() {
    const wrap = document.getElementById('leaf-prompts-modal');
    if (wrap) wrap.remove();
    document.body.style.overflow = '';
    document.removeEventListener('keydown', escClose);
    _modalOpen = false;
  }

  function pick(prompt) {
    if (_onPick) _onPick(prompt);
    close();
  }

  function renderList() {
    const wrap = document.getElementById('leaf-prompts-modal');
    if (!wrap) return;
    const list = wrap.querySelector('#lpm-list');
    const pool = list.matches ? PROMPTS.filter(p => {
      if (_filter.relationship !== 'all' && p.relationship !== 'all' && p.relationship !== _filter.relationship) return false;
      if (_filter.theme !== 'all' && p.theme !== _filter.theme) return false;
      return true;
    }) : [];
    wrap.querySelector('#lpm-count').textContent = pool.length === 1 ? '1 prompt' : pool.length + ' prompts';

    if (!pool.length) {
      list.innerHTML = '<div class="lpm-empty">Nothing matches that combination. Try "Anyone" or a different topic.</div>';
      return;
    }
    list.innerHTML = pool.map((p, i) => `
      <button class="lpm-prompt" data-i="${i}">
        <span>${escapeHtml(p.text)}</span>
        <span class="lpm-arrow">→</span>
      </button>
    `).join('');
    list.querySelectorAll('.lpm-prompt').forEach((b, i) => {
      b.addEventListener('click', () => pick(pool[i]));
    });
  }

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  function injectStyle() {
    if (document.getElementById('leaf-prompts-style')) return;
    const s = document.createElement('style');
    s.id = 'leaf-prompts-style';
    s.textContent = `
      #leaf-prompts-modal {
        position: fixed; inset: 0; background: rgba(0,0,0,.55); z-index: 2000;
        display: grid; place-items: center; padding: 20px;
        backdrop-filter: blur(6px);
        animation: lpmFade .2s ease;
      }
      @keyframes lpmFade { from { opacity: 0; } to { opacity: 1; } }
      .lpm-card {
        background: var(--paper, #fdfcf7); border-radius: 22px;
        max-width: 720px; width: 100%; max-height: 86vh;
        display: flex; flex-direction: column;
        box-shadow: 0 20px 60px -20px rgba(28,43,34,.35);
      }
      .lpm-head {
        padding: 26px 30px 18px; border-bottom: 1px solid var(--line, #d8d4c5);
        display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
      }
      .lpm-head h3 { font-family: 'Fraunces', serif; font-weight: 500; font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; color: var(--ink, #1c2b22); }
      .lpm-head p { color: var(--ink-soft, #4a594f); font-size: 13.5px; margin: 0; }
      .lpm-close {
        width: 32px; height: 32px; border-radius: 50%; border: 1px solid var(--line, #d8d4c5);
        background: transparent; cursor: pointer; display: grid; place-items: center;
        color: var(--ink-soft, #4a594f); flex-shrink: 0;
      }
      .lpm-close:hover { background: var(--bg-2, #ecebe2); color: var(--ink, #1c2b22); }

      .lpm-filters { padding: 16px 30px; border-bottom: 1px solid var(--line-soft, #e5e1d2); }
      .lpm-filter-row {
        display: grid; grid-template-columns: 50px 1fr; gap: 12px; align-items: flex-start;
        padding: 6px 0;
      }
      .lpm-filter-row label {
        font-size: 12px; letter-spacing: 0.1em; text-transform: uppercase;
        color: var(--ink-mute, #7d8a82); font-weight: 600; padding-top: 6px;
      }
      .lpm-pills { display: flex; gap: 6px; flex-wrap: wrap; }
      .lpm-pills button {
        background: transparent; border: 1px solid var(--line, #d8d4c5); border-radius: 999px;
        padding: 5px 12px; font: inherit; font-size: 12.5px; cursor: pointer;
        color: var(--ink-soft, #4a594f); font-family: 'Inter', sans-serif;
      }
      .lpm-pills button:hover { background: var(--bg-2, #ecebe2); }
      .lpm-pills button.on {
        background: var(--ink, #1c2b22); color: var(--bg, #f6f4ee); border-color: var(--ink, #1c2b22);
      }

      .lpm-list { padding: 12px 22px; overflow-y: auto; flex: 1; }
      .lpm-prompt {
        display: grid; grid-template-columns: 1fr auto; gap: 14px; align-items: center;
        width: 100%; padding: 14px 16px; border: 0; background: transparent;
        cursor: pointer; text-align: left; font: inherit;
        border-radius: 12px; color: var(--ink, #1c2b22);
        font-family: 'Fraunces', serif; font-size: 15.5px; line-height: 1.45;
        margin-bottom: 4px;
        transition: background .12s;
      }
      .lpm-prompt:hover {
        background: color-mix(in srgb, var(--leaf-bright, #7fa07a) 10%, transparent);
      }
      .lpm-prompt .lpm-arrow {
        color: var(--leaf, #4f6b4f); font-size: 18px; opacity: 0;
        transition: opacity .15s, transform .15s;
      }
      .lpm-prompt:hover .lpm-arrow { opacity: 1; transform: translateX(2px); }
      .lpm-empty {
        padding: 36px 20px; text-align: center;
        color: var(--ink-mute, #7d8a82); font-size: 14px;
      }

      .lpm-foot {
        padding: 16px 30px; border-top: 1px solid var(--line, #d8d4c5);
        display: flex; align-items: center; justify-content: space-between; gap: 14px;
      }
      .lpm-surprise {
        display: inline-flex; align-items: center; gap: 8px;
        background: var(--brand-surface, #2f4632); color: var(--brand-surface-text, #f1efe3);
        border: 0; cursor: pointer; padding: 10px 18px; border-radius: 999px;
        font: inherit; font-size: 13.5px; font-weight: 500;
        font-family: 'Inter', sans-serif;
      }
      .lpm-surprise:hover { transform: translateY(-1px); background: var(--brand-surface-end, #1a2418); box-shadow: 0 4px 14px -4px rgba(28,43,34,.3); }
      .lpm-count { font-size: 12.5px; color: var(--ink-mute, #7d8a82); }

      @media (max-width: 600px) {
        .lpm-card { max-height: 92vh; border-radius: 18px; }
        .lpm-head { padding: 22px 22px 14px; }
        .lpm-filters { padding: 12px 22px; }
        .lpm-list { padding: 10px 14px; }
        .lpm-foot { padding: 14px 22px; }
        .lpm-filter-row { grid-template-columns: 1fr; gap: 6px; }
      }
    `;
    document.head.appendChild(s);
  }

  window.LeafPrompts = { list, random, openLibrary, THEMES, PROMPTS };
})();
