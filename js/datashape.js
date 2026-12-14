/* GlassTab data shape — the defaults, the repair rules and the migration.
   It lives in its own file for one reason: tests/datashape.test.js loads this
   same code under Node and feeds it old, broken and newer-version blobs. The
   dashboard and the tests therefore run one implementation, not two.

   The rule: bad data must never blank the tab. A value that cannot be
   understood becomes its default, an unknown key is dropped, and the caller
   gets a list of what was changed — a repair has to be diagnosable. */
(function (root, factory) {
  var api = factory();
  root.GlassTabData = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PRESETS = [
    { id: 'sakura', css: 'linear-gradient(180deg,#ff7eb6 0%,#c084fc 48%,#ef2d56 100%)', label: 'Sakura — pink → purple → red' },
    { id: 'midnight', css: 'linear-gradient(135deg,#1b1145 0%,#0f2a5c 45%,#0a4a5e 100%)', label: 'Midnight' },
    { id: 'sunset', css: 'linear-gradient(135deg,#3b0a3d 0%,#b42318 48%,#f59e0b 100%)', label: 'Sunset' },
    { id: 'forest', css: 'linear-gradient(135deg,#052e22 0%,#166534 50%,#65a30d 100%)', label: 'Forest' },
    { id: 'ocean', css: 'linear-gradient(135deg,#082f49 0%,#0369a1 50%,#06b6d4 100%)', label: 'Ocean' },
    { id: 'lavender', css: 'linear-gradient(135deg,#e0e7ff 0%,#f5d0fe 50%,#fde68a 100%)', label: 'Lavender' }
  ];

  var SCHEMA_VERSION = 3;

  var DEFAULTS = {
    schemaVersion: SCHEMA_VERSION,
    name: '',
    onboarded: false,
    theme: 'dark',
    timeFormat: '24',
    tempUnit: 'C',
    bgDim: 0,
    bgBlur: 0,
    background: { type: 'preset', id: PRESETS[0].id, css: PRESETS[0].css, url: '' },
    rotateEnabled: false,
    rotateMode: 'order',
    rotateUrls: [],
    rotateIndex: 0,
    bgHistory: [],
    hiddenWallpapers: [],
    uiHidden: false,
    siteEnabled: false,
    wallpaperQuery: '',
    siteUrl: '',
    siteImages: [],
    siteIndex: 0,
    siteFetchedAt: 0,
    tasks: [],
    notes: [{ id: 'n1', text: '' }],
    activeNoteId: 'n1',
    noteSeq: 2,
    favorites: [],
    widgets: ['favorites', 'tasks', 'notes', 'weather', 'bookmarks', 'focus', 'recent'],
    hidden: [],
    rotateCadence: 'tab',
    // Written by js/background.js when Chrome installs a new version, shown
    // once and then cleared. It is a real field so the data repair keeps it.
    updateNotice: null,
    rotateDay: '',
    density: 'auto',
    focusEndsAt: 0,
    focusLeft: 1500,
    useLocation: false,
    lat: null,
    lon: null,
    place: ''
  };
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function sameValue(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  var ALIASES = {
    // Accepted older spelling (or the name the backdrop mirror in localStorage
    // 'glasstab-backdrop' uses): the key it belongs to now. If both are
    // present, the current name wins.
    dim: 'bgDim',
    blur: 'bgBlur'
  };
  var WIDGET_IDS = ['favorites', 'tasks', 'notes', 'weather', 'bookmarks', 'focus', 'recent'];
  var BG_TYPES = ['preset', 'image', 'url', 'video', 'videoUrl'];

  // Used by the favorite repair, so it belongs to the data shape.
  function normaliseUrl(u) {
    u = (u || '').trim();
    if (!u) return '';
    // A saved page script or a file link is not something the dashboard can
    // open as a site: return nothing so the caller drops it. Anything else
    // without a scheme gets https:// — including example.com:8080.
    if (/^(javascript|data|file|blob|about|view-source|chrome|mailto|tel):/i.test(u)) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }
  function mNum(v, fallback, min, max) {
    var n = (typeof v === 'string') ? parseFloat(v) : v;
    if (typeof n !== 'number' || !isFinite(n)) return fallback;
    if (typeof min === 'number') n = Math.max(min, n);
    if (typeof max === 'number') n = Math.min(max, n);
    return n;
  }
  function mStrList(v) {
    return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string' && x.trim(); }) : [];
  }
  function mWidgetList(v, fallback) {
    var list = mStrList(v).filter(function (w, i, a) { return WIDGET_IDS.indexOf(w) !== -1 && a.indexOf(w) === i; });
    return list.length ? list : fallback.slice();
  }
  // The widget ORDER must name every widget exactly once, or a widget added by
  // an update would land in an arbitrary place instead of at the end.
  function mWidgetOrder(v, note) {
    var list = mWidgetList(v, DEFAULTS.widgets);
    var before = list.length;
    WIDGET_IDS.forEach(function (w) { if (list.indexOf(w) === -1) list.push(w); });
    if (list.length !== before || before !== WIDGET_IDS.length) note && note('widget order completed');
    return list;
  }
  function mFavorites(v, note) {
    if (!Array.isArray(v)) { note('not a list'); return clone(DEFAULTS.favorites); }
    var out = [];
    v.forEach(function (f, i) {
      var name = '', url = '';
      if (typeof f === 'string') url = f;
      else if (f && typeof f === 'object') {
        name = (typeof f.name === 'string') ? f.name : ((typeof f.title === 'string') ? f.title : '');
        url = (typeof f.url === 'string') ? f.url : ((typeof f.href === 'string') ? f.href : '');
      }
      url = normaliseUrl(url);
      if (!/^https?:\/\/[^/\s]+/i.test(url)) { note('dropped favorite #' + (i + 1) + ' (no usable URL)'); return; }
      if (!name) name = url.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
      out.push({ name: name.slice(0, 24), url: url });
    });
    return out;
  }
  function mNotes(v, note) {
    // v2 kept one note as a string; v3 keeps a list of notes.
    if (typeof v === 'string') { note('was a single note'); return [{ id: 'n1', text: v }]; }
    if (!Array.isArray(v)) { note('not a list'); return clone(DEFAULTS.notes); }
    var out = [], used = {};
    v.forEach(function (n) {
      if (!n || typeof n !== 'object') return;
      var text = (typeof n.text === 'string') ? n.text : '';
      var id = (typeof n.id === 'string' && /^n\d+$/.test(n.id) && !used[n.id]) ? n.id : '';
      if (!id) { var k = out.length + 1; while (used['n' + k]) k++; id = 'n' + k; }
      used[id] = true;
      out.push({ id: id, text: text });
    });
    if (!out.length) { note('no usable note'); return clone(DEFAULTS.notes); }
    return out;
  }
  function mTasks(v, note) {
    if (!Array.isArray(v)) { note('not a list'); return []; }
    var out = [];
    v.forEach(function (t) {
      if (typeof t === 'string') { if (t.trim()) out.push({ text: t.slice(0, 120), done: false }); return; }
      if (!t || typeof t !== 'object' || typeof t.text !== 'string' || !t.text) return;
      out.push({ text: t.text.slice(0, 120), done: !!t.done });
    });
    return out;
  }
  function mBackground(v, note) {
    if (!v || typeof v !== 'object') { note('not an object'); return clone(DEFAULTS.background); }
    var type = BG_TYPES.indexOf(v.type) !== -1 ? v.type : '';
    var url = (typeof v.url === 'string') ? v.url : '';
    var css = (typeof v.css === 'string') ? v.css : '';
    var id = (typeof v.id === 'string') ? v.id : '';
    if (!type && css) type = 'preset'; // a blob that kept only the gradient
    if (type === 'preset') {
      var preset = PRESETS.filter(function (p) { return p.id === id; })[0] || PRESETS[0];
      return { type: 'preset', id: preset.id, css: css || preset.css, url: '' };
    }
    if (type === 'image') {
      if (url.indexOf('data:image/') !== 0) { note('image is not a data URL'); return clone(DEFAULTS.background); }
      return { type: 'image', id: '', css: '', url: url };
    }
    if (type === 'url' || type === 'video' || type === 'videoUrl') {
      if (!/^(https?:\/\/|data:(image|video)\/)/i.test(url)) { note('background URL is not usable'); return clone(DEFAULTS.background); }
      return { type: type, id: '', css: '', url: url };
    }
    note('unknown background type'); return clone(DEFAULTS.background);
  }
  function fixField(key, v, note) {
    if (key === 'schemaVersion') return SCHEMA_VERSION;
    if (key === 'theme') {
      if (v === 'dark' || v === 'light') return v;
      note('unknown theme'); return DEFAULTS.theme;
    }
    if (key === 'timeFormat') {
      if (v === '12' || v === '24') return v;
      note('bad time format'); return DEFAULTS.timeFormat;
    }
    if (key === 'tempUnit') {
      if (v === 'C' || v === 'F') return v;
      note('bad temperature unit'); return DEFAULTS.tempUnit;
    }
    if (key === 'bgDim') {
      var dim = mNum(v, DEFAULTS.bgDim, 0, 80);
      if (dim !== v) note('dim value repaired');
      return dim;
    }
    if (key === 'bgBlur') {
      var blur = mNum(v, DEFAULTS.bgBlur, 0, 24);
      if (blur !== v) note('blur value repaired');
      return blur;
    }
    if (key === 'background') return mBackground(v, note);
    if (key === 'rotateMode') {
      if (v === 'order' || v === 'random') return v;
      note('bad rotate order'); return DEFAULTS.rotateMode;
    }
    if (key === 'rotateCadence') {
      if (v === 'tab' || v === 'day') return v;
      note('bad wallpaper cadence'); return DEFAULTS.rotateCadence;
    }
    if (key === 'density') {
      if (v === 'auto' || v === 'comfortable' || v === 'compact') return v;
      note('bad layout density'); return DEFAULTS.density;
    }
    if (key === 'rotateUrls' || key === 'siteImages' || key === 'hiddenWallpapers' || key === 'bgHistory') {
      if (!Array.isArray(v)) { note('not a list'); return []; }
      return mStrList(v);
    }
    if (key === 'notes') return mNotes(v, note);
    if (key === 'tasks') return mTasks(v, note);
    if (key === 'favorites') return mFavorites(v, note);
    if (key === 'widgets') return mWidgetOrder(v, note);
    if (key === 'hidden') return mWidgetList(v, DEFAULTS.hidden);
    if (key === 'name' || key === 'place' || key === 'wallpaperQuery' || key === 'siteUrl' || key === 'activeNoteId' || key === 'rotateDay') {
      if (typeof v === 'string') return v;
      note('not text'); return '';
    }
    if (key === 'updateNotice') {
      if (v === null) return null;
      if (v && typeof v === 'object' && typeof v.version === 'string') {
        return { version: v.version.slice(0, 20), at: Number(v.at) || 0 };
      }
      note('bad update note'); return null;
    }
    if (key === 'rotateEnabled' || key === 'siteEnabled' || key === 'uiHidden' || key === 'useLocation' || key === 'onboarded') {
      if (typeof v === 'boolean') return v;
      note('not true/false'); return false;
    }
    if (key === 'rotateIndex' || key === 'siteIndex') {
      return Math.floor(mNum(v, 0, 0, 1e9));
    }
    if (key === 'noteSeq') return Math.max(2, Math.floor(mNum(v, 2, 2, 1e6)));
    if (key === 'focusLeft') return Math.floor(mNum(v, DEFAULTS.focusLeft, 0, 86400));
    if (key === 'focusEndsAt') return Math.floor(mNum(v, 0, 0, 1e15));
    if (key === 'siteFetchedAt') return Math.floor(mNum(v, 0, 0, 1e15));
    // No place is a real state now, so null is kept instead of becoming a number.
    if (key === 'lat') return v === null ? null : mNum(v, null, -90, 90);
    if (key === 'lon') return v === null ? null : mNum(v, null, -180, 180);
    // A field added to DEFAULTS without its own rule: keep it only if its type
    // already matches, so a future field cannot arrive as the wrong shape.
    if (v !== null && typeof v === typeof DEFAULTS[key] && Array.isArray(v) === Array.isArray(DEFAULTS[key])) return v;
    note('wrong type'); return clone(DEFAULTS[key]);
  }
  /* Returns { state, from, changed, dropped }. Never throws: a blob that is not
     even an object becomes the defaults. */
  function migrate(raw) {
    var changed = [], dropped = [];
    var src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    var from = mNum(src.schemaVersion, 0, 0, 9999);
    // A blob is an install that has run before; a first run has no blob at all.
    var hadData = Object.keys(src).length > 0;
    if (from > SCHEMA_VERSION) {
      // Saved by a newer build: keep everything, including fields this build
      // does not know yet. Pruning here would destroy them.
      console.warn('GlassTab: saved data is from a newer version (v' + from + ') — reading what this version knows.');
      return { state: src, from: from, changed: changed, dropped: dropped };
    }
    Object.keys(ALIASES).forEach(function (oldKey) {
      if (!(oldKey in src)) return;
      var nowKey = ALIASES[oldKey];
      if (!(nowKey in src)) {
        src[nowKey] = src[oldKey];
        changed.push('renamed "' + oldKey + '" to "' + nowKey + '"');
      }
      delete src[oldKey];
    });
    var out = {};
    Object.keys(src).forEach(function (key) {
      if (key === 'schemaVersion') return;
      if (!(key in DEFAULTS)) { dropped.push(key); return; }
      out[key] = fixField(key, src[key], function (msg) { changed.push(key + ': ' + msg); });
    });
    out.schemaVersion = SCHEMA_VERSION;
    // v1 → v2: the placeholder favorites and the guessed city are gone from
    // DEFAULTS. An existing blob is an install, not a first run, so it is
    // marked as set up and keeps its own values instead of being asked again.
    if (from < 2 && hadData && !('onboarded' in src)) out.onboarded = true;
    // v2 → v3: the single note string is a one-entry note list now, with ids
    // the widget switches between. The sequence and the active note are
    // repaired here because they only mean something next to the list.
    if (Array.isArray(out.notes)) {
      if (!out.notes.length) out.notes = clone(DEFAULTS.notes);
      var maxNote = 0;
      out.notes.forEach(function (n) {
        var num = /^n(\d+)$/.exec(n.id);
        if (num) maxNote = Math.max(maxNote, parseInt(num[1], 10));
      });
      out.noteSeq = Math.max(out.noteSeq || 0, maxNote + 1, 2);
      if (!out.notes.some(function (n) { return n.id === out.activeNoteId; })) out.activeNoteId = out.notes[0].id;
    }
    return { state: out, from: from, changed: changed, dropped: dropped };
  }

  return {
    PRESETS: PRESETS,
    SCHEMA_VERSION: SCHEMA_VERSION,
    DEFAULTS: DEFAULTS,
    clone: clone,
    normaliseUrl: normaliseUrl,
    migrate: migrate
  };
});
