// Vault starter templates. Each one is a complete starting point — title,
// suggested meta, and a sequence of pre-filled blocks the user can edit
// freely. The point isn't to write for them; it's to remove the
// blank-page paralysis that kills first-time use.
(function () {
  const TEMPLATES = [
    {
      id: 'birthday',
      name: 'Birthday letter',
      desc: 'A note for a future birthday — first day of school, 18th, wedding day.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21H4M5 21V11l7-3 7 3v10M9 17v-2M12 17v-2M15 17v-2M12 8V4M10 4h4"/></svg>',
      build: () => ({
        title: 'For your [age] birthday',
        meta: { release: 'scheduled', package: 'sentinel', note: 'Replace [age] / event with the real date when you assign a recipient.' },
        blocks: [
          { type: 'heading', html: 'Happy [age], my love' },
          { type: 'text',    html: '<p>I wanted you to have something from me on this day. Whether I was there with you or not, I want you to feel that I was thinking of this exact morning.</p>' },
          { type: 'quote',   html: 'A small thing I always meant to tell you on a day like this:' },
          { type: 'text',    html: '<p>Here\'s a memory I want you to carry with you…</p>' },
          { type: 'divider' },
          { type: 'text',    html: '<p>I love you. I always will. Have the happiest day.</p>' },
        ],
      }),
    },
    {
      id: 'last-letter',
      name: 'Last letter',
      desc: 'A long-form letter for the day they read this. Honest, warm, unhurried.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8 12 13 21 8M5 19h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2Z"/></svg>',
      build: () => ({
        title: 'Things I never quite said',
        meta: { release: 'on-trigger', package: 'sentinel' },
        blocks: [
          { type: 'heading', html: 'If you\'re reading this' },
          { type: 'text',    html: '<p>Then the day has come, and I want you to know — first — that I\'m okay, and that this isn\'t a sad letter. It\'s a long one. Take your time.</p>' },
          { type: 'heading', html: 'What I want you to know about you' },
          { type: 'text',    html: '<p>You are…</p>' },
          { type: 'heading', html: 'What I want you to know about us' },
          { type: 'text',    html: '<p>The thing I think about most often is…</p>' },
          { type: 'heading', html: 'What I want for you next' },
          { type: 'text',    html: '<p>Don\'t put your life on hold because of this. The best thing you can do for me is…</p>' },
          { type: 'divider' },
          { type: 'quote',   html: 'I love you. Read this whenever you need to.' },
        ],
      }),
    },
    {
      id: 'family-history',
      name: 'Family history',
      desc: 'The story of where they came from — names, places, the moments that mattered.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
      build: () => ({
        title: 'Where you come from',
        meta: { release: 'on-trigger', package: 'sentinel' },
        blocks: [
          { type: 'heading', html: 'Our family — a quick map' },
          { type: 'text',    html: '<p>Your grandparents were [names]. They were born in [places]. Here\'s what I remember about them…</p>' },
          { type: 'heading', html: 'The story I want you to keep' },
          { type: 'text',    html: '<p>One night, [a story].</p>' },
          { type: 'heading', html: 'Names and dates worth knowing' },
          { type: 'list',    html: '<li>[Person] — [years] — [why they mattered]</li><li>[Person] — [years] — [why they mattered]</li>' },
          { type: 'divider' },
          { type: 'text',    html: '<p>Add a photo here if you have one. Drag it in.</p>' },
        ],
      }),
    },
    {
      id: 'succession',
      name: 'Succession brief',
      desc: 'For company or estate co-leads — accounts, contacts, what matters first.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6M9 13h6M9 17h4"/></svg>',
      build: () => ({
        title: 'Succession brief',
        meta: { release: 'on-trigger', package: 'sarcophagus', note: 'For executor / co-lead. Confidential.' },
        blocks: [
          { type: 'heading', html: 'First 48 hours' },
          { type: 'list',    html: '<li>Notify [primary contact] at [number]</li><li>Suspend [account / contract]</li><li>Hold any pending [release / shipment / publication]</li>' },
          { type: 'heading', html: 'Operational accounts' },
          { type: 'text',    html: '<p>The accounts you need access to are stored in [password manager / vault]. Recovery instructions:</p>' },
          { type: 'heading', html: 'People to call, in order' },
          { type: 'list',    html: '<li>[Name] — [role] — [number]</li><li>[Name] — [role] — [number]</li>' },
          { type: 'heading', html: 'Things in flight' },
          { type: 'text',    html: '<p>As of writing, the projects/decisions that need a human are…</p>' },
          { type: 'divider' },
          { type: 'quote',   html: 'You have my full authority on this. Do what you think is right.' },
        ],
      }),
    },
    {
      id: 'wedding',
      name: 'Wedding day note',
      desc: 'A toast for a future wedding day — yours, your child\'s, a friend\'s.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v8M8 6l4-4 4 4M8 16h8a4 4 0 0 0 0-8H8a4 4 0 0 0 0 8ZM5 20h14"/></svg>',
      build: () => ({
        title: 'On your wedding day',
        meta: { release: 'scheduled', package: 'sentinel' },
        blocks: [
          { type: 'heading', html: 'Today, of all days' },
          { type: 'text',    html: '<p>If I\'m not at this wedding in person, I am there in every other way. I want to give you the toast I would have given.</p>' },
          { type: 'quote',   html: 'To the people getting married today —' },
          { type: 'text',    html: '<p>Here is what I know about love that I think is true:</p>' },
          { type: 'list',    html: '<li>It is mostly the small days.</li><li>It is choosing the same person, deliberately, on the boring Tuesdays.</li><li>It is being soft with each other when it would be easier not to be.</li>' },
          { type: 'divider' },
          { type: 'text',    html: '<p>I love you both. Have a beautiful day.</p>' },
        ],
      }),
    },
    {
      id: 'recipe',
      name: 'Recipe & ritual',
      desc: 'A specific recipe, or how you do a holiday — the way it was always done.',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 2v6a2 2 0 0 0 2 2h2V2M6 12h6v8H6zM18 2v8M14 12c0-2 2-4 4-4s4 2 4 4v8h-8v-8Z"/></svg>',
      build: () => ({
        title: '[Dish or ritual]',
        meta: { release: 'on-trigger', package: 'sentinel' },
        blocks: [
          { type: 'heading', html: 'How we always made [dish]' },
          { type: 'text',    html: '<p>This is the recipe exactly as my [grandmother / mother / father] taught it to me. Don\'t tweak the proportions, but feel free to make it your own after the third time.</p>' },
          { type: 'heading', html: 'You will need' },
          { type: 'list',    html: '<li>[ingredient]</li><li>[ingredient]</li><li>[ingredient]</li>' },
          { type: 'heading', html: 'Steps' },
          { type: 'list',    html: '<li>First, [step]</li><li>Then, [step]</li><li>Finally, [step]</li>' },
          { type: 'divider' },
          { type: 'quote',   html: 'The trick — and this is the one thing — is [the trick].' },
        ],
      }),
    },
  ];

  window.LeafTemplates = {
    list: () => TEMPLATES,
    get: (id) => TEMPLATES.find(t => t.id === id),
    apply(id) {
      const t = TEMPLATES.find(x => x.id === id);
      if (!t) return false;
      const data = t.build();
      // Hand the template into the active Composer
      if (!window.Composer) return false;
      Composer.title = data.title;
      Composer.meta = { ...Composer.meta, ...data.meta };
      // Replace blocks with template, giving each a fresh ID
      Composer.blocks = data.blocks.map((b, i) => ({
        id: 'tpl_' + Date.now().toString(36) + '_' + i,
        ...b,
      }));
      // Sync UI
      const titleEl = document.getElementById('compose-title');
      if (titleEl) titleEl.value = data.title;
      Object.entries(data.meta || {}).forEach(([k, v]) => {
        const el = document.getElementById('meta-' + k);
        if (el && v != null) el.value = v;
      });
      Composer.render();
      if (typeof window.saveDraft === 'function') window.saveDraft();
      return true;
    },
  };
})();
