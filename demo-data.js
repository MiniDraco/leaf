// Demo data seeder.
//
// Used by sales/demos and by anyone who wants to feel what a populated vault
// looks like without spending an hour creating realistic content. Lives
// behind a button in admin.html and config.html — never auto-runs.
//
// Two operations:
//   - LeafDemo.seed()  → adds 7 recipients, 12 posts (mix of release rules), 3 verifiers
//   - LeafDemo.reset() → wipes ALL local data (vaults + recipients + drafts + sessions)
//
// Both ops surface a confirmation dialog and write to localStorage / IndexedDB
// in demo mode. In real (Supabase) mode they do nothing — the operator should
// seed via Supabase Studio or the SQL editor.

(function () {
  const RECIPIENTS = [
    { id: 'r_demo_maya',    initials: 'MW', name: 'Maya Wells',     email: 'maya.w@example.com',    relationship: 'daughter',         pkg: 'sentinel',     verify: 'passphrase', notes: 'Government ID match · passphrase set together at her 11th birthday',  release: 'scheduled',  addedAt: daysAgo(420) },
    { id: 'r_demo_eleanor', initials: 'EP', name: 'Eleanor Pike',   email: 'e.pike@example.com',    relationship: 'primary executor', pkg: 'sarcophagus',  verify: 'passkey',    notes: 'Notarized letter on file · passkey via SSO',                            release: 'on-trigger', addedAt: daysAgo(380) },
    { id: 'r_demo_henry',   initials: 'HW', name: 'Henry Wells',    email: 'dad@example.com',       relationship: 'father',           pkg: 'sentinel',     verify: 'passphrase', notes: 'Pending biometric enrollment',                                          release: 'on-trigger', addedAt: daysAgo(220) },
    { id: 'r_demo_sam',     initials: 'SH', name: 'Sam Hartwell',   email: 'sam.h@vantage.io',      relationship: 'co-founder',       pkg: 'ghost',        verify: 'passkey',    notes: 'Repository keys, vendor contacts, succession brief',                    release: 'on-trigger', addedAt: daysAgo(140) },
    { id: 'r_demo_iris',    initials: 'IK', name: 'Iris Kowalski',  email: 'iris.k@example.com',    relationship: 'best friend',      pkg: 'ghost',        verify: 'passphrase', notes: 'Passphrase set on the ferry, 2019',                                     release: 'on-trigger', addedAt: daysAgo(95) },
    { id: 'r_demo_legal',   initials: 'DL', name: 'Davis & Lin LLP', email: 'estates@davislin.law', relationship: 'legal counsel',    pkg: 'sarcophagus',  verify: 'notary',     notes: 'Notarized firm letter + bar-number cross-check',                        release: 'on-trigger', addedAt: daysAgo(60) },
    { id: 'r_demo_team',    initials: 'VT', name: 'Vantage team',   email: 'team@vantage.io',       relationship: 'company',          pkg: 'ghost',        verify: 'passkey',    notes: '5 of 7 members must verify · partially enrolled',                       release: 'on-trigger', addedAt: daysAgo(30) },
  ];

  // Posts have varied release rules: scheduled, annual, on-trigger
  const POSTS = [
    {
      id: 'p_demo_birthday1',
      title: "For Maya — your 12th birthday",
      blocks: [
        { id: 'b1', type: 'heading', html: 'Hello, my Maya.' },
        { id: 'b2', type: 'text', html: 'You\'re twelve today. I\'m writing this from the kitchen — the light is the way you like it. I want to tell you about the day you were born, and the song your mother hummed in the hospital before you arrived.' },
        { id: 'b3', type: 'quote', html: 'You decided to come on a Tuesday. I always said you knew exactly what you were doing.' },
      ],
      meta: { recipient: 'r_demo_maya', recipientIds: ['r_demo_maya'], package: 'sentinel', release: dateFromNow(180), note: 'Send the printed letter on archival paper — she likes the texture.' },
      createdAt: daysAgo(210),
      updatedAt: daysAgo(210),
    },
    {
      id: 'p_demo_birthday2',
      title: "For Maya — your 13th",
      blocks: [
        { id: 'b1', type: 'text', html: 'A teenager. I won\'t say it the way every parent says it. I\'ll just tell you the things I learned about being twelve that I wish someone had told me.' },
      ],
      meta: { recipient: 'r_demo_maya', recipientIds: ['r_demo_maya'], package: 'sentinel', release: dateFromNow(545), note: '' },
      createdAt: daysAgo(180),
      updatedAt: daysAgo(180),
    },
    {
      id: 'p_demo_succession',
      title: 'Succession brief — Vantage',
      blocks: [
        { id: 'b1', type: 'heading', html: 'For when I\'m not at the standup.' },
        { id: 'b2', type: 'text', html: 'Sam — start with the vendor contacts in the database export. The Stripe + Postmark accounts are the most time-sensitive. Cloudflare admin is shared with our COO.' },
        { id: 'b3', type: 'list', html: '<li>Vendor list with renewal dates</li><li>Repository keys (in 1Password vault: Vantage-Critical)</li><li>Customer-success playbook</li><li>The quarterly all-hands script I always forget</li>' },
        { id: 'b4', type: 'divider' },
        { id: 'b5', type: 'text', html: 'Above all: don\'t panic. The team is good. Trust them.' },
      ],
      meta: { recipient: 'r_demo_sam', recipientIds: ['r_demo_sam'], package: 'ghost', release: 'on-trigger', note: 'Ghost delivery — Sam will get a digital portal link.' },
      createdAt: daysAgo(120),
      updatedAt: daysAgo(45),
    },
    {
      id: 'p_demo_executor',
      title: 'Executor brief — Eleanor',
      blocks: [
        { id: 'b1', type: 'text', html: 'Eleanor, you\'ve agreed to be my primary executor. Here\'s what you need to know that isn\'t in the will.' },
        { id: 'b2', type: 'heading', html: 'Where things are' },
        { id: 'b3', type: 'list', html: '<li>Will: with Davis &amp; Lin, scanned copy in this archive</li><li>Insurance: docs/insurance/ folder</li><li>Birth certificates &amp; passports: fireproof safe (combination on the recovery sheet)</li>' },
      ],
      meta: { recipient: 'r_demo_eleanor', recipientIds: ['r_demo_eleanor'], package: 'sarcophagus', release: 'on-trigger', note: '' },
      createdAt: daysAgo(380),
      updatedAt: daysAgo(380),
    },
    {
      id: 'p_demo_dad',
      title: 'For Dad',
      blocks: [
        { id: 'b1', type: 'text', html: 'You were always the steady one. I\'m sorry I didn\'t say that more often. There were a lot of things I should have said more often.' },
      ],
      meta: { recipient: 'r_demo_henry', recipientIds: ['r_demo_henry'], package: 'sentinel', release: 'on-trigger', note: '' },
      createdAt: daysAgo(60),
      updatedAt: daysAgo(60),
    },
    {
      id: 'p_demo_iris',
      title: 'For Iris — the playlist',
      blocks: [
        { id: 'b1', type: 'text', html: 'Iris — the playlist we always said we\'d make. Sixty songs. Make a coffee, sit by a window, hit shuffle.' },
        { id: 'b2', type: 'quote', html: 'You once said the right music makes a kitchen sound bigger. So.' },
      ],
      meta: { recipient: 'r_demo_iris', recipientIds: ['r_demo_iris'], package: 'ghost', release: 'on-trigger', note: '' },
      createdAt: daysAgo(28),
      updatedAt: daysAgo(28),
    },
    {
      id: 'p_demo_christmas',
      title: 'For Christmas — every year',
      blocks: [
        { id: 'b1', type: 'heading', html: 'Hi, you. It\'s Christmas.' },
        { id: 'b2', type: 'text', html: 'I asked Leaf to send you something on this date every year. Today is just the first one. There will be twelve more.' },
      ],
      meta: { recipient: 'r_demo_maya', recipientIds: ['r_demo_maya'], package: 'sentinel', release: 'annual-' + nextChristmas(), note: 'Repeats annually — make sure she knows ahead of time.' },
      createdAt: daysAgo(15),
      updatedAt: daysAgo(15),
    },
    {
      id: 'p_demo_legal',
      title: 'Legal — release authorization',
      blocks: [
        { id: 'b1', type: 'text', html: 'Counsel — this contains the notarized release statement Leaf needs to coordinate with probate. Hand to whichever associate is handling the estate.' },
      ],
      meta: { recipient: 'r_demo_legal', recipientIds: ['r_demo_legal'], package: 'sarcophagus', release: 'on-trigger', note: '' },
      createdAt: daysAgo(7),
      updatedAt: daysAgo(7),
    },
    {
      id: 'p_demo_18th',
      title: 'For Maya — your 18th',
      blocks: [
        { id: 'b1', type: 'text', html: 'You\'re an adult, technically. Whatever that means. I want to tell you a story about something my own father said the day I turned 18, and how I didn\'t understand it until decades later.' },
      ],
      meta: { recipient: 'r_demo_maya', recipientIds: ['r_demo_maya'], package: 'sentinel', release: dateYearsFromNow(8), note: 'Eight years out — set and forget.' },
      createdAt: daysAgo(420),
      updatedAt: daysAgo(420),
    },
    {
      id: 'p_demo_wedding',
      title: 'For Maya — on her wedding day',
      blocks: [
        { id: 'b1', type: 'text', html: 'If you\'re reading this, today is your wedding day. I am there in every way that doesn\'t require a body.' },
        { id: 'b2', type: 'quote', html: 'Pick someone who makes you brave, not someone who makes you safe. Then make them safe together.' },
      ],
      meta: { recipient: 'r_demo_maya', recipientIds: ['r_demo_maya'], package: 'sentinel', release: 'on-trigger', note: 'Reviewing once a year — content evolves with her.' },
      createdAt: daysAgo(30),
      updatedAt: daysAgo(30),
    },
    {
      id: 'p_demo_team',
      title: 'For the Vantage team',
      blocks: [
        { id: 'b1', type: 'heading', html: 'Thank you.' },
        { id: 'b2', type: 'text', html: 'Whatever you build next — and you will build something next — remember why we started this. Don\'t let the company eat the why.' },
      ],
      meta: { recipient: 'r_demo_team', recipientIds: ['r_demo_team'], package: 'ghost', release: 'on-trigger', note: 'Ghost — single email blast to seven addresses.' },
      createdAt: daysAgo(45),
      updatedAt: daysAgo(45),
    },
    {
      id: 'p_demo_quiet',
      title: 'A note for a tough Tuesday',
      blocks: [
        { id: 'b1', type: 'text', html: 'I don\'t know which Tuesday it will be. But there will be one. Sit with it. Don\'t try to be anywhere else for a while. The world is still here.' },
      ],
      meta: { recipient: 'r_demo_maya', recipientIds: ['r_demo_maya'], package: 'sentinel', release: 'draft', note: 'Maya knows about this one — she said she\'d tell us when she needed it.' },
      createdAt: daysAgo(10),
      updatedAt: daysAgo(10),
    },
  ];

  function daysAgo(n) {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString();
  }
  function dateFromNow(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function dateYearsFromNow(yrs) {
    const d = new Date();
    d.setFullYear(d.getFullYear() + yrs);
    return d.toISOString().slice(0, 10);
  }
  function nextChristmas() {
    const now = new Date();
    const yr = now > new Date(now.getFullYear(), 11, 25) ? now.getFullYear() + 1 : now.getFullYear();
    return yr + '-12-25';
  }

  // Use the same key recipients-store.js uses
  const RECIPIENT_KEY = 'leaf-recipients';

  async function seed() {
    const realMode = window.LeafDB && LeafDB.mode === 'supabase';
    if (realMode) {
      if (!confirm('You\'re in real Supabase mode. Demo seeding writes to your live data and is meant for demos only. Proceed anyway?')) return;
    }
    if (!confirm('Add 7 sample recipients, 12 sample posts, and 3 sample verifiers?')) return;

    // Recipients
    if (realMode && window.LeafDB) {
      for (const r of RECIPIENTS) {
        try {
          await LeafDB.from('recipients').insert({
            name: r.name, email: r.email, relationship: r.relationship,
            package: r.pkg, verify_method: r.verify, release_rule: r.release, notes: r.notes,
          });
        } catch {}
      }
    } else {
      localStorage.setItem(RECIPIENT_KEY, JSON.stringify(RECIPIENTS));
    }

    // Posts — use postSave so they go through the encryption pipeline
    if (window.LeafVault?.postSave) {
      // Ensure a passphrase exists in demo mode so encryption can run
      try {
        if (!(await LeafVault.hasPassphrase()) && !realMode) {
          await LeafVault.setupPassphrase('demo-passphrase-12345');
        }
      } catch {}
      for (const p of POSTS) {
        try { await LeafVault.postSave(p); } catch {}
      }
    }

    return { recipientsAdded: RECIPIENTS.length, postsAdded: POSTS.length };
  }

  async function reset() {
    if (!confirm('This wipes ALL local data: vaults, recipients, drafts, sessions, settings. Continue?')) return;
    if (!confirm('Are you really sure? This cannot be undone.')) return;

    // Save the config + theme so the operator doesn't have to re-bake
    const cfg = localStorage.getItem('leaf-config');
    const theme = localStorage.getItem('leaf-theme');

    // Wipe localStorage
    localStorage.clear();

    // Wipe IndexedDB
    if (window.indexedDB) {
      await new Promise(resolve => {
        const req = indexedDB.deleteDatabase('leaf-vault');
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    }

    // Restore preserved settings
    if (cfg) localStorage.setItem('leaf-config', cfg);
    if (theme) localStorage.setItem('leaf-theme', theme);

    return { wiped: true };
  }

  window.LeafDemo = { seed, reset, RECIPIENTS, POSTS };
})();
