/* GlassTab v1.8.0 — local-first new tab dashboard.
   New in 1.8: several notes, a focus timer that survives a reload, recent
   sites, a backup file, search shortcuts, a laptop-height layout and a
   once-a-day wallpaper option.
   New in 1.6: FAST wallpaper. The NEXT wallpaper is downloaded and saved
   in the background while you use the current tab, so the next new tab
   paints it instantly (js/fastbg.js runs before everything else).
   New in 1.5: Hide is saved, so every new tab opens hidden if you hid it.
   The Hide/Show tab is fully hidden and ONLY appears when the cursor
   goes to the far left edge.
   1.4: ONE site + ONE Rotate button, video upload/link only. */
(function () {
  'use strict';

  /* The data shape (defaults, repair, migration) is in js/datashape.js, which
     newtab.html loads first. tests/datashape.test.js runs the same file. */
  var SHAPE = (typeof window !== 'undefined' && window.GlassTabData) || null;
  if (!SHAPE) throw new Error('GlassTab: js/datashape.js must load before js/newtab.js');
  var PRESETS = SHAPE.PRESETS;
  var SCHEMA_VERSION = SHAPE.SCHEMA_VERSION;
  var DEFAULTS = SHAPE.DEFAULTS;
  var migrate = SHAPE.migrate;
  var clone = SHAPE.clone;
  var normaliseUrl = SHAPE.normaliseUrl;


  var state = JSON.parse(JSON.stringify(DEFAULTS));
  var $ = function (id) { return document.getElementById(id); };
  var hasChromeStorage = !!(window.chrome && chrome.storage && chrome.storage.local);
  var STORAGE_KEY = 'glasstab-v1';

  function sameValue(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  /* ---------- Storage shared by every new tab ----------
     Several new tabs are open at once, all holding the same dashboard. The
     rule is: a tab writes ONLY the keys it changed, and it listens for the
     other tabs' writes. So a tab opened an hour ago can no longer save its
     whole old copy over the tasks, notes or settings another tab saved since.

     baseline is what storage is known to hold. state[key] differing from
     baseline[key] means this tab has an edit that has not been written yet. */
  var baseline = {};

  function applyStored(raw, cb) {
    var m = migrate(raw);
    state = Object.assign(clone(DEFAULTS), m.state);
    state.schemaVersion = (m.from > SCHEMA_VERSION) ? m.from : SCHEMA_VERSION;
    baseline = clone(state);
    // Dropped keys are removed from storage too, not just ignored.
    if (hasChromeStorage && m.dropped.length) {
      try { chrome.storage.local.remove(m.dropped); } catch (e) {}
    }
    if (m.changed.length) {
      console.warn('GlassTab: stored data prepared as v' + SCHEMA_VERSION + ' — ' + m.changed.join('; '));
    }
    // Write back when this blob was upgraded or repaired: that records the
    // version (so the next tab does not migrate again) and drops the pruned
    // keys from storage too, not just from memory. A blob from a NEWER build is
    // left exactly as it is.
    if (m.from <= SCHEMA_VERSION && (m.from < SCHEMA_VERSION || m.changed.length || m.dropped.length)) {
      writePatch({ schemaVersion: state.schemaVersion }, function (ok) {
        if (!ok) console.warn('GlassTab: could not save the data version.');
      });
    }
    cb();
  }
  function load(cb) {
    if (hasChromeStorage) {
      chrome.storage.local.get(null, function (items) {
        applyStored(items || {}, cb);
      });
    } else {
      var raw = null;
      try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { raw = null; }
      applyStored(raw, cb);
    }
  }
  function writePatch(patch, done) {
    if (hasChromeStorage) {
      chrome.storage.local.set(patch, function () {
        var err = chrome.runtime && chrome.runtime.lastError;
        if (err) console.warn('GlassTab save:', err.message);
        done(!err, err && err.message);
      });
    } else {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        done(true);
      } catch (e) {
        console.warn('GlassTab save failed', e);
        done(false, e && e.message);
      }
    }
  }
  // save(done) reports whether the write actually landed, so the UI can say
  // "Saved" only when it is true. Without a callback it behaves as before.
  var pendingDone = [], writing = false;
  function settle(ok, message) {
    var cbs = pendingDone; pendingDone = [];
    cbs.forEach(function (cb) { try { cb(ok, message); } catch (e) {} });
  }
  function changedKeys() {
    return Object.keys(state).filter(function (k) { return !sameValue(state[k], baseline[k]); });
  }
  function save(done) {
    if (done) pendingDone.push(done);
    if (writing) return; // the write in flight re-checks when it lands
    flushWrites();
  }
  function flushWrites() {
    var keys = changedKeys();
    if (!keys.length) { settle(true); return; }
    var patch = {};
    keys.forEach(function (k) { patch[k] = state[k]; });
    writing = true;
    writePatch(patch, function (ok, message) {
      writing = false;
      if (ok) {
        // baseline records what storage actually holds — not what state holds
        // now, because an edit may have arrived while the write was in flight.
        keys.forEach(function (k) { baseline[k] = clone(patch[k]); });
        if (changedKeys().length) { flushWrites(); return; }
      }
      settle(ok, message);
    });
  }
  /* A change another tab saved. Keys this tab has an unwritten edit for keep
     the local value (the pending save puts it back) — adopting would silently
     wipe what is being typed right now. Everything else is adopted. */
  function applyRemote(remote, echoBack) {
    var touched = [], kept = 0;
    Object.keys(remote).forEach(function (k) {
      if (!(k in state)) return;
      var incoming = remote[k];
      if (!sameValue(state[k], baseline[k])) { kept++; return; }
      baseline[k] = clone(incoming);
      if (!sameValue(state[k], incoming)) { state[k] = clone(incoming); touched.push(k); }
    });
    if (touched.length) refreshFromState(touched);
    // localStorage holds one blob for the whole dashboard, so an unwritten
    // local edit has to be written back or the other tab's copy stands alone.
    if (echoBack && kept) save();
  }
  // Pick up another tab's change on the surfaces this tab is showing.
  var WALLPAPER_KEYS = ['background', 'rotateEnabled', 'rotateMode', 'rotateUrls', 'rotateIndex',
    'hiddenWallpapers', 'bgHistory', 'siteEnabled', 'siteUrl', 'wallpaperQuery', 'siteImages',
    'siteIndex', 'siteFetchedAt', 'rotateCadence', 'rotateDay'];
  function refreshPickerIfOpen() {
    if ($('pickerOverlay').classList.contains('hidden')) return;
    var active = document.activeElement;
    var url = (active && active.dataset) ? active.dataset.url : '';
    renderPicker();
    if (!url) return;
    // The grid was redrawn; put the keyboard back on the tile it was on.
    var same = Array.prototype.filter.call($('pickerGrid').querySelectorAll('.picker-tile'), function (t) {
      return t.dataset.url === url;
    })[0];
    if (same) focusPickerTile(same);
  }
  function refreshFromState(keys) {
    function has() {
      for (var i = 0; i < arguments.length; i++) if (keys.indexOf(arguments[i]) !== -1) return true;
      return false;
    }
    if (has('theme', 'timeFormat', 'tempUnit', 'bgDim', 'bgBlur', 'name', 'place', 'lat', 'lon')) applyTheme();
    if (has('timeFormat', 'name')) { clockStamp = ''; tickClock(); }
    if (has('tempUnit', 'place', 'lat', 'lon')) fetchWeather();
    if (has('uiHidden')) { applyUiHidden(!!state.uiHidden); scheduleTabHide(); }
    if (has('favorites')) renderFavs();
    if (has('tasks')) renderTasks();
    if (has('notes', 'activeNoteId', 'noteSeq')) renderNotes();
    if (has('focusEndsAt', 'focusLeft')) resumeFocus();
    if (has('density')) applyDensity();
    if (has('widgets', 'hidden')) applyWidgets();
    if (has('background')) {
      // Adopt the wallpaper AND say it is already current, so this tab does
      // not record it as a new step and push it back to the other tabs.
      lastBg = cloneBg(state.background);
      lastBgKey = bgKey(state.background);
      applyBackground();
    }
    if (has.apply(null, WALLPAPER_KEYS)) {
      if (has('bgHistory')) refreshPickerSelection();
      renderRotate(); renderSite();
      refreshPickerIfOpen();
    }
  }
  function watchStorage() {
    if (hasChromeStorage) {
      if (!chrome.storage.onChanged) return;
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area !== 'local') return;
        var remote = {};
        Object.keys(changes).forEach(function (k) {
          if (!("newValue" in changes[k])) return; // removed, not changed
          remote[k] = changes[k].newValue;
        });
        applyRemote(remote, false);
      });
    } else {
      window.addEventListener('storage', function (e) {
        if (e.key !== STORAGE_KEY || !e.newValue) return;
        try { applyRemote(JSON.parse(e.newValue), true); } catch (err) {}
      });
    }
  }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); var a = arguments, c = this; t = setTimeout(function () { fn.apply(c, a); }, ms); }; }
  var saveSoon = debounce(save, 400);

  /* ---------- Dialog plumbing, shared by the wallpaper picker and Settings ----------
     Both overlays are real dialogs: focus stays inside, Tab wraps, the page
     behind them cannot scroll, and closing hands focus back where it came from. */
  var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
    'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  function dialogFocusables(container) {
    return Array.prototype.filter.call(container.querySelectorAll(FOCUSABLE), function (el) {
      return el.offsetParent !== null;
    });
  }
  function trapDialogFocus(container) {
    container.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var items = dialogFocusables(container);
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || document.activeElement === container) { e.preventDefault(); last.focus(); }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
  }
  // Counted, so one dialog closing never unlocks the page under another.
  var modalDepth = 0;
  // Everything that is NOT a dialog: the top bar, the dashboard and the edge
  // Hide tab. While a dialog is open these are inert, so Tab, a screen reader's
  // virtual cursor and a stray click cannot reach the page behind it. The
  // toasts stay live on purpose — they are the feedback and Undo layer.
  var PAGE_REGIONS = 'header.topbar, main.stage, #hideUiTab';
  function setPageInert(on) {
    Array.prototype.forEach.call(document.querySelectorAll(PAGE_REGIONS), function (el) {
      if (on) el.setAttribute('inert', '');
      else el.removeAttribute('inert');
    });
  }
  function lockBackground(lock) {
    modalDepth = Math.max(0, modalDepth + (lock ? 1 : -1));
    document.body.classList.toggle('modal-open', modalDepth > 0);
    setPageInert(modalDepth > 0);
  }

  /* ---------- Toasts + undo ----------
     Every message that used to be an alert()/confirm() is a toast here, and
     every destructive action keeps its previous value long enough to undo.
     The blocking browser dialogs are gone: they stole focus from the new tab,
     could not be undone, and looked nothing like the rest of the page. */
  var TOAST_MS = 5000, UNDO_MS = 8000;
  function toast(message, opts) {
    opts = opts || {};
    var host = $('toasts');
    if (!host) return function () {};
    var el = document.createElement('div');
    el.className = 'toast' + (opts.tone ? ' ' + opts.tone : '');
    var text = document.createElement('span');
    text.className = 'toast-msg'; text.textContent = message;
    el.appendChild(text);
    var timer = null;
    function dismiss() {
      clearTimeout(timer);
      if (el.parentNode) el.parentNode.removeChild(el);
    }
    if (opts.action) {
      var action = document.createElement('button');
      action.type = 'button'; action.className = 'toast-action'; action.textContent = opts.action.label;
      action.addEventListener('click', function () { dismiss(); opts.action.run(); });
      el.appendChild(action);
    }
    var close = document.createElement('button');
    close.type = 'button'; close.className = 'toast-close'; close.textContent = '×';
    close.title = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss message');
    close.addEventListener('click', dismiss);
    el.appendChild(close);
    host.appendChild(el);
    // A burst of messages must not stack over the dashboard.
    while (host.children.length > 3) host.removeChild(host.firstChild);
    timer = setTimeout(dismiss, opts.ms || (opts.action ? UNDO_MS : TOAST_MS));
    return dismiss;
  }

  // Favicons come ONLY from Chrome's own local cache (the _favicon endpoint).
  // There is no third-party fallback: if the cache has nothing, the icon is
  // hidden rather than fetched, so no hostname ever leaves this machine.
  var LOCAL_FAVICONS = !!(window.chrome && chrome.runtime && chrome.runtime.getURL);
  function favicon(url) {
    if (!LOCAL_FAVICONS) return '';
    return chrome.runtime.getURL('/_favicon/?pageUrl=' + encodeURIComponent(url) + '&size=32');
  }
  // An empty src would resolve to this page, so only touch src when there is
  // a local icon to show; otherwise the image never loads anything at all.
  function setFavicon(img, url) {
    var src = favicon(url);
    if (!src) { img.style.display = 'none'; return; }
    img.onerror = function () { img.style.display = 'none'; };
    img.src = src;
  }
  /* ---------- Clock ---------- */
  var clockStamp = '';
  function tickClock() {
    var now = new Date();
    var h = now.getHours(), m = now.getMinutes();
    var label;
    if (state.timeFormat === '12') {
      var ap = h >= 12 ? 'PM' : 'AM'; var hh = h % 12 || 12;
      label = String(hh).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ' ' + ap;
    } else {
      label = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    }
    $('clock').textContent = label;
    // The date and the greeting change a few times a day, not every second.
    // Rewriting them on each tick forced a full relayout once per second.
    var greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    if (state.name) greet += ', ' + state.name;
    var stamp = now.toDateString() + '|' + greet;
    if (stamp === clockStamp) return;
    clockStamp = stamp;
    $('date').textContent = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('greeting').textContent = greet;
  }

  /* ---------- Search ----------
     Shortcuts: one of these words, a space, then the query. They are checked
     before the URL test, so “wiki cats” searches Wikipedia while “wikipedia.org”
     still opens the site. Only multi-letter words are shortcuts, so ordinary
     queries like “a cat video” are never hijacked. */
  var SEARCH_SHORTCUTS = [
    { keys: ['yt', 'youtube'], label: 'YouTube', url: 'https://www.youtube.com/results?search_query=' },
    { keys: ['wiki'], label: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=' },
    { keys: ['gh', 'github'], label: 'GitHub', url: 'https://github.com/search?q=' },
    { keys: ['reddit'], label: 'Reddit', url: 'https://www.reddit.com/search/?q=' },
    { keys: ['maps'], label: 'Google Maps', url: 'https://www.google.com/maps/search/' },
    { keys: ['amazon'], label: 'Amazon', url: 'https://www.amazon.com/s?k=' }
  ];
  function shortcutQuery(q) {
    var m = /^([a-z]{2,10})\s+(.+)$/i.exec(q);
    if (!m) return null;
    var word = m[1].toLowerCase();
    var hit = SEARCH_SHORTCUTS.filter(function (s) { return s.keys.indexOf(word) !== -1; })[0];
    if (!hit) return null;
    return { label: hit.label, url: hit.url + encodeURIComponent(m[2].trim()) };
  }
  function doSearch(q) {
    q = (q || '').trim();
    if (!q) return;
    var shortcut = shortcutQuery(q);
    if (shortcut) { location.href = shortcut.url; return; }
    // URL typed directly? Go there.
    if (/^https?:\/\//i.test(q) || /^[\w-]+\.(com|pk|org|net|io|ai|dev|app|edu|gov)(\/\S*)?$/i.test(q)) {
      location.href = normaliseUrl(q);
      return;
    }
    if (window.chrome && chrome.search && chrome.search.query) {
      chrome.search.query({ text: q, disposition: 'CURRENT_TAB' });
    } else {
      location.href = 'https://www.google.com/search?q=' + encodeURIComponent(q);
    }
  }

  /* ---------- Favorites ---------- */
  // Two addresses that differ only by a trailing slash are the same site —
  // adding one again must not create a second tile.
  function favKey(url) { return (url || '').trim().replace(/\/+$/, '').toLowerCase(); }
  var favEditing = -1;
  function openFavForm(index) {
    favEditing = (typeof index === 'number' && index >= 0 && index < state.favorites.length) ? index : -1;
    var f = favEditing >= 0 ? state.favorites[favEditing] : null;
    $('favName').value = f ? f.name : '';
    $('favUrl').value = f ? f.url : '';
    $('favFormTitle').textContent = f ? 'Edit this favorite' : 'New favorite';
    $('favForm').classList.remove('hidden');
    (f ? $('favUrl') : $('favName')).focus();
  }
  function closeFavForm() {
    favEditing = -1;
    $('favForm').classList.add('hidden');
    $('favName').value = '';
    $('favUrl').value = '';
  }
  function renderFavs() {
    var grid = $('favGrid'); grid.innerHTML = '';
    $('favEmpty').classList.toggle('hidden', state.favorites.length > 0);
    state.favorites.forEach(function (f, i) {
      var a = document.createElement('a');
      a.className = 'fav'; a.href = f.url; a.title = f.url;
      var img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
      setFavicon(img, f.url);
      var span = document.createElement('span'); span.textContent = f.name;
      var edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'fav-edit'; edit.textContent = '✎';
      edit.title = 'Edit the name or address';
      edit.setAttribute('aria-label', 'Edit ' + f.name);
      edit.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        openFavForm(i);
      });
      var del = document.createElement('button');
      del.type = 'button'; del.className = 'fav-del'; del.textContent = '×';
      del.title = 'Remove'; del.setAttribute('aria-label', 'Remove ' + f.name);
      del.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        var removed = state.favorites.splice(i, 1)[0];
        if (favEditing === i) closeFavForm();
        save(); renderFavs();
        if (removed) {
          toast('Removed “' + removed.name + '” from favorites.', {
            action: { label: 'Undo', run: function () { state.favorites.splice(i, 0, removed); save(); renderFavs(); } }
          });
        }
      });
      a.appendChild(img); a.appendChild(span); a.appendChild(edit); a.appendChild(del);
      grid.appendChild(a);
    });
  }

  /* ---------- Tasks ---------- */
  function renderTasks() {
    var list = $('taskList'); list.innerHTML = '';
    var left = state.tasks.filter(function (t) { return !t.done; }).length;
    $('taskCount').textContent = left + ' left';
    state.tasks.forEach(function (t, i) {
      var li = document.createElement('li');
      if (t.done) li.className = 'done';
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!t.done;
      cb.addEventListener('change', function () { state.tasks[i].done = cb.checked; save(); renderTasks(); });
      var span = document.createElement('span'); span.textContent = t.text;
      var del = document.createElement('button'); del.className = 'task-del'; del.textContent = '×'; del.title = 'Delete';
      del.addEventListener('click', function () {
        var removed = state.tasks.splice(i, 1)[0];
        save(); renderTasks();
        if (removed) {
          toast('Task deleted.', {
            action: { label: 'Undo', run: function () { state.tasks.splice(i, 0, removed); save(); renderTasks(); } }
          });
        }
      });
      li.appendChild(cb); li.appendChild(span); li.appendChild(del);
      list.appendChild(li);
    });
  }

  /* ---------- Notes (several, one on screen) ----------
     Each note keeps its own text; the card switches between them with a list
     of first lines. Deleting is undoable, and the last note cannot be deleted
     — Clear empties it instead, so the card is never a dead end. */
  var NOTE_MAX = 12;
  var noteShownId = ''; // the note whose text is in the textarea right now
  function activeNoteIndex() {
    var i = state.notes.findIndex(function (n) { return n.id === state.activeNoteId; });
    return i >= 0 ? i : 0;
  }
  function activeNote() { return state.notes[activeNoteIndex()] || null; }
  function noteLabel(n, i) {
    var first = (n.text || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean)[0] || '';
    return first ? first.slice(0, 30) : 'Note ' + (i + 1);
  }
  function refreshNoteLabel() {
    var i = activeNoteIndex(), opt = $('noteSelect').options[i];
    if (opt && state.notes[i]) opt.textContent = noteLabel(state.notes[i], i);
  }
  function renderNotes() {
    var idx = activeNoteIndex();
    if (state.notes[idx] && state.activeNoteId !== state.notes[idx].id) state.activeNoteId = state.notes[idx].id;
    var sel = $('noteSelect');
    sel.innerHTML = '';
    state.notes.forEach(function (n, i) {
      var o = document.createElement('option');
      o.value = n.id;
      o.textContent = noteLabel(n, i);
      sel.appendChild(o);
    });
    if (state.notes[idx]) sel.value = state.notes[idx].id;
    var text = state.notes[idx] ? (state.notes[idx].text || '') : '';
    var id = state.notes[idx] ? state.notes[idx].id : '';
    var area = $('notesArea');
    // Never overwrite what is being typed — but DO repaint when the note on
    // screen changed, or a switch would leave the previous note's text in the
    // box and the next keystroke would write it into the wrong note.
    var typing = document.activeElement === area && noteShownId === id;
    if (!typing) area.value = text;
    noteShownId = id;
    $('noteCount').textContent = (typing ? area.value : text).length + ' characters';
    $('noteNew').disabled = state.notes.length >= NOTE_MAX;
    $('noteDelete').disabled = state.notes.length <= 1;
  }
  function addNote() {
    if (state.notes.length >= NOTE_MAX) { toast('You have ' + NOTE_MAX + ' notes — delete one to add another.'); return; }
    var id = 'n' + state.noteSeq;
    state.noteSeq += 1;
    state.notes.push({ id: id, text: '' });
    state.activeNoteId = id;
    save(); renderNotes();
    setNoteStatus('Saved', false);
    $('notesArea').focus();
  }
  function deleteNote() {
    if (state.notes.length <= 1) return;
    var idx = activeNoteIndex();
    var before = clone(state.notes);
    var beforeActive = state.activeNoteId;
    var gone = state.notes.splice(idx, 1)[0];
    state.activeNoteId = state.notes[Math.max(0, idx - 1)].id;
    save(); renderNotes();
    toast('Deleted “' + noteLabel(gone, idx) + '”.', {
      action: { label: 'Undo', run: function () {
        state.notes = before;
        state.activeNoteId = beforeActive;
        save(); renderNotes();
      } }
    });
  }
  // The Notes card reports what happened to the write, not what we hope
  // happened: "Saved" only after storage confirms it, "Not saved" when it
  // refuses (quota, a blocked write). Loading from storage counts as saved.
  function setNoteStatus(text, bad) {
    var el = $('noteStatus');
    el.textContent = text;
    el.classList.toggle('bad', !!bad);
    el.title = bad
      ? 'The browser refused the write — this note is not stored yet.'
      : 'Stored locally in this browser.';
  }
  var notesTimer = null;
  function saveNotesSoon() {
    setNoteStatus('Saving…', false);
    clearTimeout(notesTimer);
    notesTimer = setTimeout(function () {
      var n = state.notes[activeNoteIndex()];
      var snapshot = n ? n.text : '';
      save(function (ok) {
        // A newer keystroke queued another save — let that one report instead.
        var now = state.notes[activeNoteIndex()];
        if ((now ? now.text : '') !== snapshot) return;
        setNoteStatus(ok ? 'Saved' : 'Not saved', !ok);
      });
    }, 400);
  }

  /* ---------- Weather (Open-Meteo, no key) ---------- */
  var WEATHER_CODES = { 0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Foggy', 48: 'Foggy', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy showers', 95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm' };
  function cToF(c) { return Math.round(c * 9 / 5 + 32); }
  function fmtTemp(c) { return state.tempUnit === 'F' ? cToF(c) + '°F' : Math.round(c) + '°C'; }
  async function fetchWeather() {
    // No guessed city: a card that says what to do beats showing the weather
    // for a place the user never picked.
    if (state.lat == null || state.lon == null) {
      $('weatherTemp').textContent = '--°';
      $('weatherCond').textContent = 'No city set';
      $('weatherPlace').textContent = 'Set it in Settings';
      $('weatherFeels').textContent = '--°';
      $('weatherWind').textContent = '-- km/h';
      $('weatherHum').textContent = '--%';
      return;
    }
    $('weatherCond').textContent = 'Loading weather…';
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + state.lat + '&longitude=' + state.lon + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto';
    try {
      var res = await fetch(url);
      var d = await res.json();
      var cur = d.current || {};
      $('weatherTemp').textContent = fmtTemp(cur.temperature_2m ?? 0);
      $('weatherCond').textContent = WEATHER_CODES[cur.weather_code] || '—';
      $('weatherPlace').textContent = (state.place || 'Your location') + ' • Open-Meteo';
      $('weatherFeels').textContent = fmtTemp(cur.apparent_temperature ?? cur.temperature_2m ?? 0);
      $('weatherWind').textContent = Math.round(cur.wind_speed_10m ?? 0) + ' km/h';
      $('weatherHum').textContent = (cur.relative_humidity_2m ?? '--') + '%';
    } catch (e) {
      $('weatherCond').textContent = 'Weather unavailable offline';
      $('weatherTemp').textContent = '--°';
    }
  }

  /* ---------- City lookup + first-run seeding ----------
     The city is looked up once, through Open-Meteo's free geocoding endpoint,
     and only the coordinates and a short label are stored (§ open-meteo.com).
     Favorites can start from Chrome's own most-visited list instead of eight
     shortcuts this build picked for you; nothing leaves the browser. */
  function renderCityStatus() {
    var el = $('cityStatus');
    if (!el) return;
    el.textContent = (state.lat == null || state.lon == null)
      ? 'Not set — the weather card asks for a city.'
      : 'Weather shows ' + (state.place || 'your location') + '.';
  }
  async function findCity(name, cb) {
    name = (name || '').trim();
    if (!name) { cb('Type a city name first.'); return; }
    var url = 'https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=' + encodeURIComponent(name);
    try {
      var r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      var hit = d && d.results && d.results[0];
      if (!hit) { cb('No city called “' + name + '” was found — check the spelling.'); return; }
      cb(null, {
        lat: hit.latitude,
        lon: hit.longitude,
        place: hit.name + (hit.country_code ? ', ' + hit.country_code : '')
      });
    } catch (e) {
      cb('Could not look that city up — check your connection.');
    }
  }
  function applyCity(hit) {
    state.lat = hit.lat; state.lon = hit.lon;
    state.place = hit.place; state.useLocation = false;
    save(); fetchWeather(); renderCityStatus();
  }
  function topSitesAvailable() { return !!(window.chrome && chrome.topSites && chrome.topSites.get); }
  // Seeds Favorites from the sites Chrome already counts as most visited.
  // done(ok, whyNot) — a refusal is reported, never silently replaced.
  function seedFavoritesFromTopSites(done) {
    if (!topSitesAvailable()) { done(false, 'Most-visited sites are only available in the installed extension.'); return; }
    chrome.topSites.get(function (sites) {
      if (chrome.runtime && chrome.runtime.lastError) { done(false, 'Chrome would not share your most-visited sites.'); return; }
      var out = [];
      (sites || []).forEach(function (s) {
        if (!s || !s.url || !/^https?:\/\//i.test(s.url)) return;
        if (out.some(function (f) { return f.url === s.url; })) return;
        var host = s.url.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
        var name = ((s.title || '').trim() || host).slice(0, 24);
        out.push({ name: name, url: s.url });
      });
      if (!out.length) { done(false, 'Chrome has no most-visited sites to use yet.'); return; }
      state.favorites = out.slice(0, 8);
      save(); renderFavs();
      done(true);
    });
  }

  /* ---------- Bookmarks ---------- */
  function renderBookmarks() {
    var list = $('bookmarkList');
    function fill(items) {
      list.innerHTML = '';
      $('bookmarkEmpty').classList.toggle('hidden', items.length > 0);
      items.slice(0, 10).forEach(function (b) {
        var li = document.createElement('li');
        var a = document.createElement('a'); a.href = b.url; a.title = b.url;
        var img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
        setFavicon(img, b.url);
        var span = document.createElement('span'); span.textContent = b.title || b.url;
        a.appendChild(img); a.appendChild(span); li.appendChild(a); list.appendChild(li);
      });
    }
    if (window.chrome && chrome.bookmarks && chrome.bookmarks.getTree) {
      chrome.bookmarks.getTree(function (tree) {
        var root = (tree && tree[0]) || { children: [] };
        // The card says "bookmark bar", so read the bar first and only fall
        // back to the whole tree when the bar is empty or missing.
        var bar = (root.children || []).filter(function (n) { return n.id === '1' || /bookmark(s)? bar/i.test(n.title || ''); })[0];
        function walk(nodes, out) { nodes.forEach(function (n) { if (n.url) out.push(n); if (n.children) walk(n.children, out); }); }
        var out = [];
        walk((bar && bar.children) || [], out);
        if (!out.length) walk(root.children || [], out);
        fill(out);
      });
    } else {
      fill([]);
      $('bookmarkEmpty').textContent = 'Bookmarks show here when this runs as a Chrome extension.';
    }
  }

  /* ---------- Recent sites (chrome.topSites, already permitted) ----------
     Chrome's own most-visited list, read on this device. It is not the same
     list as bookmarks: this is what you actually open, and it keeps changing
     as you browse, so the card is refreshed when you come back to the tab. */
  function renderRecent() {
    var list = $('recentList');
    list.innerHTML = '';
    function fill(items) {
      $('recentEmpty').classList.toggle('hidden', items.length > 0);
      items.slice(0, 8).forEach(function (s) {
        var li = document.createElement('li');
        var a = document.createElement('a'); a.href = s.url; a.title = s.url;
        var img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
        setFavicon(img, s.url);
        var span = document.createElement('span'); span.textContent = s.title || s.url;
        a.appendChild(img); a.appendChild(span); li.appendChild(a); list.appendChild(li);
      });
    }
    if (!topSitesAvailable()) {
      fill([]);
      $('recentEmpty').textContent = 'Recent sites show here when this runs as a Chrome extension.';
      return;
    }
    chrome.topSites.get(function (sites) {
      if (chrome.runtime && chrome.runtime.lastError) { fill([]); return; }
      var out = [];
      (sites || []).forEach(function (s) {
        if (!s || !s.url || !/^https?:\/\//i.test(s.url)) return;
        if (out.some(function (x) { return x.url === s.url; })) return;
        out.push({ title: s.title || '', url: s.url });
      });
      fill(out);
    });
  }

  /* ---------- Widgets: order + visibility ---------- */
  function applyWidgets() {
    var container = $('widgets');
    var cards = Array.prototype.slice.call(container.querySelectorAll('.widget'));
    // Order by state.widgets
    cards.sort(function (a, b) { return state.widgets.indexOf(a.dataset.widget) - state.widgets.indexOf(b.dataset.widget); });
    cards.forEach(function (c) { container.appendChild(c); c.classList.toggle('hidden', state.hidden.indexOf(c.dataset.widget) !== -1); });
    document.querySelectorAll('[data-toggle-widget]').forEach(function (cb) {
      cb.checked = state.hidden.indexOf(cb.dataset.toggleWidget) === -1;
    });
  }

  /* ---------- Background: image, video, presets, rotation ---------- */
  function isVideoUrl(u) {
    if (!u) return false;
    if (u.indexOf('data:video/') === 0) return true;
    return /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(u.split('?')[0].split('#')[0]) || /[?&]type=video/i.test(u);
  }
  function backgroundFromUrl(u) {
    u = (u || '').trim();
    return isVideoUrl(u)
      ? { type: 'videoUrl', id: '', css: '', url: u }
      : { type: 'url', id: '', css: '', url: u };
  }
  function stopVideo() {
    var v = $('bgVideo');
    try { v.pause(); } catch (e) {}
    v.removeAttribute('src');
    v.classList.remove('on');
    try { v.load(); } catch (e) {}
  }
  /* A video wallpaper is only worth decoding while someone can see it. Chrome
     keeps a hidden tab's video running otherwise, so it drains the battery for
     a tab you are not looking at. Play only when the tab is visible, pause on
     the way out, and pick it back up when the tab comes back. */
  function videoInUse() {
    var v = $('bgVideo');
    return !!(v && v.classList.contains('on') && v.getAttribute('src'));
  }
  function playVideoIfVisible() {
    var v = $('bgVideo');
    if (!v || document.hidden || !videoInUse()) return;
    var p = v.play(); if (p && p.catch) p.catch(function () {});
  }
  function watchVideoVisibility() {
    document.addEventListener('visibilitychange', function () {
      var v = $('bgVideo');
      if (!videoInUse()) return;
      if (document.hidden) { try { v.pause(); } catch (e) {} }
      else playVideoIfVisible();
    });
  }
  function applyBackground() {
    var bg = state.background || DEFAULTS.background;
    recordBackground(bg);
    var layer = $('bgImage');
    var root = $('bgLayer');
    var video = $('bgVideo');
    if ((bg.type === 'video' || bg.type === 'videoUrl') && bg.url) {
      layer.style.backgroundImage = 'none';
      root.style.background = '#111';
      if (video.getAttribute('src') !== bg.url) video.setAttribute('src', bg.url);
      video.classList.add('on');
      // Never start it while the tab is hidden — it resumes on return.
      playVideoIfVisible();
    } else if ((bg.type === 'image' || bg.type === 'url') && bg.url) {
      stopVideo();
      paintWallpaper(bg.url, layer);
      root.style.background = '#111';
    } else {
      stopVideo();
      layer.style.backgroundImage = 'none';
      root.style.background = bg.css || PRESETS[0].css;
    }
    document.querySelectorAll('.bg-preset').forEach(function (b) {
      b.classList.toggle('active', bg.type === 'preset' && bg.id === b.dataset.id);
    });
    applyBackdrop();
    refreshPickerSelection();
    prepareSoon();
  }

  /* Paint a wallpaper the fastest way available. The small preview in local
     storage (or an uploaded image) shows in the first frame; the full-size
     copy in IndexedDB replaces it a moment later, and a wallpaper with nothing
     cached simply loads from its link. paintToken makes sure a slow lookup for
     an old wallpaper cannot overwrite a newer one. */
  var paintToken = 0;
  function paintWallpaper(url, layer) {
    if (url.indexOf('data:') === 0) {
      layer.style.backgroundImage = 'url("' + url.replace(/"/g, '') + '")';
      return;
    }
    var preview = previewFor(url);
    layer.style.backgroundImage = 'url("' + (preview || url).replace(/"/g, '') + '")';
    var token = ++paintToken;
    cacheGetImage(url).then(function (data) {
      if (token !== paintToken) return;
      var bg = state.background || {};
      if (bg.url !== url) return;
      layer.style.backgroundImage = 'url("' + (data || url).replace(/"/g, '') + '")';
    }).catch(function () {});
  }

  /* Wallpaper dim + blur (Settings → Appearance).
     Dim is a colour layer above the wallpaper and below the glass cards; blur
     is a filter on the wallpaper itself, offset by a small scale so blurred
     edges never show the empty page. Gradient presets opt out — they are
     design colours, not photos. The value is mirrored into localStorage so
     fastbg.js can paint the next tab already dimmed. */
  function clampNum(v, min, max) { v = Number(v); if (!isFinite(v)) v = 0; return Math.min(max, Math.max(min, v)); }
  function applyBackdrop() {
    var bg = state.background || DEFAULTS.background;
    var isWallpaper = !!(bg && bg.url) && bg.type !== 'preset';
    var dim = isWallpaper ? clampNum(state.bgDim, 0, 80) : 0;
    var blur = isWallpaper ? clampNum(state.bgBlur, 0, 24) : 0;
    var overlay = document.querySelector('.bg-overlay');
    if (overlay) overlay.style.setProperty('--bg-dim', String(dim / 100));
    var filter = blur ? 'blur(' + blur + 'px)' : '';
    var scale = blur ? 'scale(' + (1 + blur / 150).toFixed(3) + ')' : '';
    [$('bgImage'), $('bgVideo')].forEach(function (el) {
      if (!el) return;
      el.style.filter = filter;
      el.style.transform = scale;
    });
    if ($('dimRange')) { $('dimRange').value = dim; $('dimValue').textContent = dim + '%'; }
    if ($('blurRange')) { $('blurRange').value = blur; $('blurValue').textContent = blur + ' px'; }
    try { localStorage.setItem('glasstab-backdrop', JSON.stringify({ dim: dim, blur: blur })); } catch (e) {}
  }

  /* ---------- Fast wallpaper (v1.6) ----------
     While you use this tab, the NEXT wallpaper is downloaded, resized to
     your screen and saved locally. The next new tab paints it instantly
     (js/fastbg.js) instead of waiting for the internet. */
  var READY_KEY = 'glasstab-ready';
  function getReady() {
    try { return JSON.parse(localStorage.getItem(READY_KEY) || 'null'); } catch (e) { return null; }
  }
  // The ready slot only points at a wallpaper — the image itself lives in the
  // wallpaper cache, so the same megabytes are not stored twice.
  function setReady(r) {
    try { localStorage.setItem(READY_KEY, JSON.stringify({ url: r.url || '', css: r.css || '' })); } catch (e) {}
  }
  function clearReady() { try { localStorage.removeItem(READY_KEY); } catch (e) {} }
  /* WHICH SOURCE WINS: your own list beats the site gallery. Saving a wallpaper
     there is an explicit choice, while the site is an automatic feed — so the
     explicit one plays, and the site's images fill in only when the list is
     empty (or rotation is switched off).

     rotationSource() and rotationSentence() below are the ONLY place that rule
     is expressed. The list panel, the site panel and the save confirmation all
     print rotationSentence(), so they cannot drift apart again. */
  /* HIDDEN WALLPAPERS
     Hiding removes ONE wallpaper from what plays; the link keeps its place in
     your list, so nothing is deleted and the list never has to be cleared.
     The picker remembers the hidden URLs by URL, which is what lets it offer
     them again under “Show hidden”. */
  function isHidden(u) { return !!u && (state.hiddenWallpapers || []).indexOf(u) !== -1; }
  function savedUrls() {
    return (state.rotateUrls || []).map(function (u) { return (u || '').trim(); }).filter(Boolean);
  }
  // Your own list as it actually plays: the saved links minus the hidden ones.
  function playableUrls() { return savedUrls().filter(function (u) { return !isHidden(u); }); }
  function siteUrls() { return (state.siteImages || []).filter(Boolean).filter(function (u) { return !isHidden(u); }); }
  // Forget hidden URLs that are no longer in any list — a link you removed must
  // not come back hidden if you paste it again later.
  function pruneHidden() {
    var keep = savedUrls().concat(state.siteImages || []);
    state.hiddenWallpapers = (state.hiddenWallpapers || []).filter(function (u) { return keep.indexOf(u) !== -1; });
  }
  function rotationSource() {
    var own = playableUrls().length;
    var savedTotal = savedUrls().length;
    var siteAll = (state.siteImages || []).filter(Boolean).length;
    var site = state.siteEnabled ? siteUrls().length : 0;
    if (state.rotateEnabled && own) return { kind: 'list', own: own, site: site };
    if (site) return { kind: 'site', own: own, site: site };
    if (own) return { kind: 'list-off', own: own, site: 0 };
    if (savedTotal || siteAll) return { kind: 'all-hidden', own: 0, site: site, saved: savedTotal || siteAll };
    return { kind: 'none', own: 0, site: 0 };
  }
  function rotationSentence() {
    var src = rotationSource();
    if (src.kind === 'list') {
      return 'Your list is playing on every new tab' +
        (src.site ? ' — the site gallery waits until this list is empty' : '') + '.';
    }
    if (src.kind === 'site') {
      return 'Your site gallery is playing on every new tab' +
        (src.own ? ' — your own list is saved, but rotation for it is off' : '') + '.';
    }
    if (src.kind === 'list-off') return 'Nothing rotates: your list is switched off.';
    if (src.kind === 'all-hidden') return 'Every wallpaper here is hidden — open the picker (▦) and Show hidden to put one back.';
    return 'Nothing rotates yet: no wallpapers saved.';
  }
  // The URLs a new tab rotates through, derived from the same decision.
  function listSource() {
    var src = rotationSource();
    if (src.kind === 'list') return { urls: playableUrls(), site: false };
    if (src.kind === 'site') return { urls: siteUrls(), site: true };
    return null;
  }
  // The list a NEW TAB rotates through, or null if the wallpaper is fixed.
  function autoList() {
    var src = listSource();
    return src ? src.urls : null;
  }
  // Use the already-downloaded wallpaper as the next pick when possible.
  function readyIndex(list) {
    var r = getReady();
    var cur = state.background && state.background.url;
    var i = (r && r.url) ? list.indexOf(r.url) : -1;
    return (i >= 0 && list[i] !== cur) ? i : -1;
  }
  function peekNext(list, isSite) {
    var cur = state.background && state.background.url;
    if (state.rotateMode === 'random') {
      var i = Math.floor(Math.random() * list.length);
      if (list.length > 1 && list[i] === cur) i = (i + 1) % list.length;
      return list[i];
    }
    return list[((isSite ? state.siteIndex : state.rotateIndex) || 0) % list.length];
  }
  var prepTimer = null;
  function prepareSoon() { clearTimeout(prepTimer); prepTimer = setTimeout(prepareNext, 600); }
  function prepareNext() {
    prefetchList(); // the rest of the list downloads while you use this tab
    var bg = state.background || DEFAULTS.background;
    var src = listSource();
    if (!src) {
      if (bg.type === 'preset') { setReady({ url: '', css: bg.css || PRESETS[0].css }); return; }
      if (bg.type === 'image' && bg.url) {
        // An uploaded image is already a local data URL and paints instantly.
        // Only a small one is worth copying for the pre-paint slot.
        if (bg.url.indexOf('data:') === 0 && bg.url.length <= 400000) { cachePut('upload', bg.url); setReady({ url: 'upload' }); return; }
        setReady({ url: '', css: '' }); return;
      }
      if (bg.type === 'url' && bg.url) { cacheImage(bg.url); return; }
      clearReady(); return; // video: nothing to pre-paint
    }
    var next = peekNext(src.urls, src.site);
    if (!next || isVideoUrl(next)) { clearReady(); return; }
    cacheImage(next);
  }
  /* ---------- Wallpaper cache ----------
     Every wallpaper in your list is downloaded once, resized to the screen and
     kept locally, so picking it — or opening a new tab on it — never waits for
     the network. The full images live in IndexedDB: local storage stops at
     about 5 MB per site, which used to cut the cache down to one image. Local
     storage now holds only a small preview of each wallpaper, so js/fastbg.js
     can still paint the first frame before this file parses.
     Three wallpapers are kept, newest last. */
  var CACHE_KEY = 'glasstab-wallpaper-cache';
  var CACHE_MAX = 3;
  var PREVIEW_W = 480;
  var IDB_NAME = 'glasstab-wallpapers';
  var IDB_STORE = 'images';
  var fetchTried = {};

  /* IndexedDB can be missing (an old browser, or a page opened from disk).
     Every call below then answers "nothing cached", which only costs a
     download — the dashboard still works. */
  var idbPromise = null;
  function idb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('IndexedDB is not available')); return; }
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'url' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB did not open')); };
    });
    return idbPromise;
  }

  // One transaction. run(store, done) reports its result by calling done(v).
  function idbRun(mode, run) {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, mode);
        var store = tx.objectStore(IDB_STORE);
        var out;
        run(store, function (v) { out = v; });
        tx.oncomplete = function () { resolve(out); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  function idbPutImage(url, data) {
    return idbRun('readwrite', function (store) {
      store.put({ url: url, data: data, at: Date.now() });
    });
  }
  function cacheGetImage(url) {
    return idbRun('readonly', function (store, done) {
      var req = store.get(url);
      req.onsuccess = function () { done((req.result && req.result.data) || ''); };
    }).catch(function () { return ''; });
  }
  function cacheHasImage(url) {
    return cacheGetImage(url).then(function (data) { return !!data; });
  }
  function cacheDropImages(keep) {
    return idbRun('readwrite', function (store, done) {
      var req = store.getAllKeys();
      req.onsuccess = function () {
        (req.result || []).forEach(function (k) { if (keep.indexOf(k) === -1) store.delete(k); });
        done(true);
      };
    }).catch(function () {});
  }

  // Local storage now keeps one small preview per wallpaper, plus the order.
  function readPreviews() {
    try {
      var c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && c.order && c.previews) return c;
      // An older build kept the full images here; they are moved on load.
      if (c && c.entries) return { order: c.order || [], previews: c.entries, legacy: true };
    } catch (e) {}
    return { order: [], previews: {} };
  }
  function writePreviews(c) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ order: c.order, previews: c.previews })); }
    catch (e) {
      // Out of quota (a preview should never get here): keep the newest one.
      var keep = c.order.slice(-1), previews = {};
      keep.forEach(function (u) { if (c.previews[u]) previews[u] = c.previews[u]; });
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ order: keep, previews: previews })); } catch (e2) {}
    }
  }
  function previewFor(url) { return readPreviews().previews[url] || ''; }
  function setPreview(url, preview) {
    var c = readPreviews();
    if (preview) c.previews[url] = preview; else delete c.previews[url];
    c.order = c.order.filter(function (u) { return u !== url; });
    c.order.push(url);
    while (c.order.length > CACHE_MAX) { var old = c.order.shift(); delete c.previews[old]; }
    writePreviews({ order: c.order, previews: c.previews });
  }

  // A small JPEG for the pre-paint slot: the same picture, 480 px wide.
  function previewFromSource(src, w, h) {
    var p = document.createElement('canvas');
    var scale = Math.min(1, PREVIEW_W / (w || PREVIEW_W));
    p.width = Math.max(1, Math.round(w * scale));
    p.height = Math.max(1, Math.round(h * scale));
    p.getContext('2d').drawImage(src, 0, 0, p.width, p.height);
    return p.toDataURL('image/jpeg', 0.5);
  }
  function previewFromData(data) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try { resolve(previewFromSource(img, img.naturalWidth || img.width, img.naturalHeight || img.height)); }
        catch (e) { resolve(''); }
      };
      img.onerror = function () { resolve(''); };
      img.src = data;
    });
  }

  /* Saves run one at a time. Two wallpapers can finish downloading together,
     and an unsorted save could then count the slots before the other one had
     written its preview — which deleted a fresh image it should have kept. */
  var cacheQueue = Promise.resolve();
  function cachePut(url, data, preview) {
    if (!url || !data) return Promise.resolve();
    if (data.length > 8000000) return Promise.resolve(); // several MB: use it, do not keep it
    cacheQueue = cacheQueue.then(async function () {
      try { await idbPutImage(url, data); } catch (e) { return; }
      var shot = preview;
      // A wallpaper that arrives as a data URL (an upload, or an image moved
      // from an old build) still needs its small preview made here.
      if (!shot && data.indexOf('data:') === 0) shot = await previewFromData(data);
      setPreview(url, shot || '');
      await cacheDropImages(readPreviews().order);
    }).catch(function () {});
    return cacheQueue;
  }

  // An install from an older build kept the full images in local storage. Move
  // them into IndexedDB once, leave only previews there, and free the space.
  async function migrateOldCache() {
    var c = readPreviews();
    if (!c.legacy) return;
    var order = c.order.slice();
    for (var i = 0; i < order.length; i++) {
      var u = order[i], data = c.previews[u];
      if (!data || data.indexOf('data:') !== 0 || data.length < 400) continue;
      await cachePut(u, data);
    }
    if (readPreviews().legacy) writePreviews({ order: [], previews: {} });
  }

  function cacheClear() {
    try { localStorage.removeItem(CACHE_KEY); } catch (e) {}
    cacheDropImages([]);
  }
  // Fetch one wallpaper, shrink it to screen width and keep it locally.
  async function downloadWallpaper(url, cb) {
    if (!url || isVideoUrl(url) || url.indexOf('data:') === 0) { if (cb) cb(''); return; }
    var hit = await cacheGetImage(url);
    if (hit) { if (cb) cb(hit); return; }
    if (fetchTried[url]) { if (cb) cb(''); return; }
    fetchTried[url] = true;
    try {
      var blob = await fetchWallpaperBlob(url);
      var bmp = await createImageBitmap(blob);
      var maxW = Math.min(2560, Math.round((screen.width || 1920) * (window.devicePixelRatio || 1)));
      var scale = Math.min(1, maxW / bmp.width);
      var c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      var data = c.toDataURL('image/jpeg', 0.86);
      if (data.length > 900000) data = c.toDataURL('image/jpeg', 0.7);
      if (data.length > 1600000) data = c.toDataURL('image/jpeg', 0.6);
      // The full image goes to IndexedDB; the 480px preview stays in local
      // storage so the next new tab paints it before this file even runs.
      cachePut(url, data, previewFromSource(c, c.width, c.height));
      if (cb) cb(data);
    } catch (e) {
      if (cb) cb('');
    }
  }
  // Download the wallpapers already in your list, one after another.
  function prefetchList() {
    var list = autoList();
    if (!list) return;
    list.slice(0, CACHE_MAX).forEach(function (u, i) {
      if (!u || isVideoUrl(u)) return;
      setTimeout(function () {
        cacheHasImage(u).then(function (hit) { if (!hit) downloadWallpaper(u); });
      }, 500 * i);
    });
  }
  function cacheImage(url) {
    cacheHasImage(url).then(function (hit) {
      if (hit) { setReady({ url: url }); return; }
      downloadWallpaper(url, function (data) { if (data) setReady({ url: url }); });
    });
  }
  /* ---------- Auto-pick wallpapers from ONE site ---------- */
  var SITE_HOSTS = ['hdwallpapers.in', 'hdqwalls.com', 'wallpapercave.com', '4kwallpapers.com', 'wallhaven.cc', 'wallpaperaccess.com', 'wallpapers.com', 'pinterest.com'];
  function isAllowedSite(u) {
    try { var h = new URL(u).hostname.replace(/^www\./, ''); return SITE_HOSTS.indexOf(h) !== -1 || SITE_HOSTS.some(function (s) { return h.endsWith('.' + s); }); }
    catch (e) { return false; }
  }
  /* Some of those sites are only ever used when the user pastes their link.
     Reading such a page needs the site's host permission, so those domains sit
     in optional_host_permissions and Chrome asks the first time a link for one
     is pasted. Wallhaven and HDWallpapers stay required: keyword search needs
     them before anyone pastes anything. */
  var OPTIONAL_SITES = {
    'wallpapercave.com': [],
    '4kwallpapers.com': [],
    'hdqwalls.com': [],
    'wallpaperaccess.com': [],
    'wallpapers.com': [],
    // A Pinterest page lists pins on i.pinimg.com; the images need access too.
    'pinterest.com': ['https://i.pinimg.com/*', 'https://*.pinimg.com/*']
  };
  function optionalBase(host) {
    host = (host || '').replace(/^www\./, '');
    var hit = '';
    Object.keys(OPTIONAL_SITES).forEach(function (s) {
      if (!hit && (host === s || host.endsWith('.' + s))) hit = s;
    });
    return hit;
  }
  // The permission patterns a pasted link needs, or [] for a required site.
  function siteOrigins(url) {
    var base;
    try { base = optionalBase(new URL(url).hostname); } catch (e) { return []; }
    if (!base) return [];
    return ['https://' + base + '/*', 'https://*.' + base + '/*'].concat(OPTIONAL_SITES[base] || []);
  }
  function siteName(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return 'that site'; } }
  function permissionsApi() {
    return (typeof chrome !== 'undefined' && chrome.permissions) ? chrome.permissions : null;
  }
  function hasSiteAccess(url, cb) {
    var origins = siteOrigins(url), api = permissionsApi();
    if (!origins.length || !api) { cb(true); return; }
    try { api.contains({ origins: origins }, function (yes) { cb(!!yes); }); }
    catch (e) { cb(true); }
  }
  // Call this straight from a click: Chrome only shows its Allow prompt while
  // the click is still the user's gesture. A site that is already allowed
  // answers true at once, with no prompt.
  function requestSiteAccess(url, cb) {
    var origins = siteOrigins(url), api = permissionsApi();
    if (!origins.length || !api) { cb(true); return; }
    try { api.request({ origins: origins }, function (granted) { cb(!!granted); }); }
    catch (e) { cb(false); }
  }
  function cleanImageUrl(raw, base) {
    if (!raw) return '';
    raw = raw.trim().split(' ')[0];
    if (!raw || raw.indexOf('data:') === 0 || raw.indexOf('blob:') === 0) return '';
    var abs;
    try { abs = new URL(raw, base).href; } catch (e) { return ''; }
    if (!/^https?:\/\//i.test(abs)) return '';
    var path = abs.split('?')[0].split('#')[0].toLowerCase();
    if (!/\.(jpg|jpeg|png|webp)$/.test(path)) return '';
    var low = abs.toLowerCase();
    // Skip logos, icons, avatars, ads and tiny thumbs — keep real wallpapers.
    if (/logo|favicon|sprite|avatar|placeholder|blank|1x1|pixel|ad-|ads\/|banner|app-icon|appstore|google-play|playstore|badge|\/icons\/|social-/i.test(low)) return '';
    // Pinterest serves one pin at several sizes (…/236x/…, 474x, 736x) plus
    // its /originals/ file, and the sized copies are re-encoded crops that
    // often have a different extension. Only /originals/ is the real
    // wallpaper, so the sized variants are dropped: one pin is one image, at
    // full resolution, instead of three near-duplicates (and no broken .jpg
    // standing in for a .png original).
    if (/^https?:\/\/i\.pinimg\.com\//i.test(abs)) {
      return /^https?:\/\/i\.pinimg\.com\/originals\/(?:[^/]+\/){3}[^/]+\.(?:jpe?g|png|webp)$/i.test(abs) ? abs : '';
    }
    // 4kwallpapers.com only shows its images as /images/walls/thumbs/… on
    // gallery pages — those ARE its wallpapers, so keep them.
    if (/4kwallpapers\.com\/images\/walls\/thumbs\//i.test(abs)) return abs;
    // hdqwalls.com lists /wallpapers/bthumb/… previews; the original is the
    // same path without the bthumb segment, so fetch the real wallpaper
    // (a few MB, downloaded once and resized locally) instead of the preview.
    if (/hdqwalls\.com\/wallpapers\/bthumb\//i.test(abs)) {
      return abs.replace('/wallpapers/bthumb/', '/wallpapers/');
    }
    // wallhaven.cc gallery pages only carry th.wallhaven.cc previews; the
    // full-size file lives at w.wallhaven.cc/full/<bucket>/wallhaven-<id>.jpg.
    var wh = /^https?:\/\/th\.wallhaven\.cc\/(?:small|lg|orig)\/([a-z0-9]{2})\/([a-z0-9]+)\.(jpg|jpeg|png)$/i.exec(abs);
    if (wh) return 'https://w.wallhaven.cc/full/' + wh[1] + '/wallhaven-' + wh[2] + '.' + wh[3].toLowerCase();
    // hdwallpapers.in lists /thumbs/<year>/<name>-tN.jpg; the real file is
    // /wallpapers/<year>/<name>-3840x2160.jpg (smaller sizes exist too, and the
    // download steps down when a 4K file is missing).
    var hd = /^https?:\/\/(?:www\.)?hdwallpapers\.in\/thumbs\/(\d{4})\/(.+?)-t\d+\.(jpg|jpeg|png)$/i.exec(abs);
    if (hd) return 'https://www.hdwallpapers.in/wallpapers/' + hd[1] + '/' + hd[2] + '-3840x2160.jpg';
    if (/\/thumb\/|thumbnail|_thumb|_small|-150x|-300x|_150x|_300x/i.test(low)) return '';
    return abs;
  }
  // Parse a gallery page's HTML and return direct wallpaper image URLs, in page order.
  function parseImagesFromHtml(html, baseUrl) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var out = [];
    function push(u) { var c = cleanImageUrl(u, baseUrl); if (c && out.indexOf(c) === -1) out.push(c); }
    // 1) Wallpaper links first — e.g. wallpapercave /wp/wp123.jpg links.
    Array.prototype.forEach.call(doc.querySelectorAll('a[href]'), function (a) {
      var href = a.getAttribute('href') || '';
      if (/\.(jpg|jpeg|png|webp)(\?|#|$)/i.test(href)) push(href);
      var img = a.querySelector('img');
      if (img) {
        push(img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src') || img.getAttribute('src') || '');
      }
    });
    // 2) All images (covers lazy-loaded galleries).
    Array.prototype.forEach.call(doc.querySelectorAll('img'), function (img) {
      var srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset') || '';
      if (srcset) {
        var parts = srcset.split(',');
        push(parts[parts.length - 1].trim().split(' ')[0]);
      }
      push(img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src') || img.getAttribute('src') || '');
    });
    // 3) Open Graph image as a last resort (single-image pages).
    var og = doc.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
    if (og) push(og.getAttribute('content') || '');
    // Prefer real wallpaper paths, but keep page order within each group.
    var good = out.filter(function (u) { return /\/wp\/|\/wallpapers?\/|\/images\/wallpapers\/|\/images\/walls\/thumbs\/|\/uploads\/|i\.pinimg\.com\/originals\//i.test(u); });
    var rest = out.filter(function (u) { return good.indexOf(u) === -1; });
    // The leftovers are only a safety net for sites whose image paths do not
    // match those patterns. With a healthy gallery they are site chrome —
    // logos, store badges, header art — and would rotate as wallpaper.
    if (!good.length) return out.slice(0, 100);
    return good.concat(good.length < 6 ? rest : []).slice(0, 100);
  }
  function renderSite() {
    $('siteEnabled').checked = !!state.siteEnabled;
    if ($('siteUrlInput').value !== (state.siteUrl || '')) $('siteUrlInput').value = state.siteUrl || '';
    if (state.wallpaperQuery) $('keywordInput').value = state.wallpaperQuery;
    // Hidden ones are still saved, so they are counted apart — never as playing.
    var all = (state.siteImages || []).filter(Boolean).length;
    var n = siteUrls().length;
    var hidText = all > n ? ' (' + (all - n) + ' hidden)' : '';
    var many = ' wallpaper' + (n === 1 ? '' : 's');
    var when = state.siteFetchedAt ? ' • saved ' + new Date(state.siteFetchedAt).toLocaleDateString() : '';
    if (state.wallpaperQuery && !state.siteUrl) {
      $('siteStatus').textContent = n
        ? n + many + ' for “' + state.wallpaperQuery + '”' + hidText + when + '. ' + rotationSentence()
        : (all
          ? 'All ' + all + ' wallpapers for “' + state.wallpaperQuery + '” are hidden. ' + rotationSentence()
          : 'No wallpapers yet for “' + state.wallpaperQuery + '”. Tap the keyword button to search again.');
      return;
    }
    $('siteStatus').textContent = state.siteUrl
      ? (n ? n + many + ' from ' + state.siteUrl + hidText + when + '. ' + (state.siteEnabled ? '' : 'Site auto-pick is off. ') + rotationSentence()
        : (all
          ? 'All ' + all + ' wallpapers from ' + state.siteUrl + ' are hidden. ' + rotationSentence()
          : 'No wallpapers saved yet from ' + state.siteUrl + '. Tap “Fetch wallpapers from this site”.'))
      : 'Not set up yet. Paste a gallery/category page link, tap Fetch, then turn it on.';
  }
  /* wallhaven.cc needs special handling: its search pages list th.wallhaven.cc
     previews, but the site's public JSON API returns the full-size image path
     for every result. /search?q=…&page=3 becomes /api/v1/search?q=…&page=3,
     so the wallpapers you rotate through are the real files, not thumbnails. */
  // Keyword mode asks each source for high-resolution matches only.
  function wallhavenKeywordUrl(keyword, page) {
    return 'https://wallhaven.cc/api/v1/search?q=' + encodeURIComponent(keyword) +
      '&sorting=relevance&categories=111&purity=100&atleast=1920x1080&ratios=16x9&page=' + page;
  }
  function wallhavenApiUrl(url) {
    try {
      var u = new URL(url);
      if (u.hostname.replace(/^www\./, '') !== 'wallhaven.cc') return '';
      // A single wallpaper page has its own endpoint.
      var single = /^\/w\/([a-z0-9]+)\/?$/i.exec(u.pathname);
      if (single) return 'https://wallhaven.cc/api/v1/w/' + single[1];
      // Gallery pages: search keeps its query; the fixed sorts map onto it.
      var sortBy = { '/hot': 'hot', '/latest': 'date_added', '/toplist': 'toplist', '/random': 'random' }[u.pathname.replace(/\/$/, '')] || '';
      if (u.pathname !== '/' && !/^\/search\/?$/.test(u.pathname) && !sortBy) return '';
      u.pathname = '/api/v1/search';
      if (sortBy && !u.searchParams.get('sorting')) u.searchParams.set('sorting', sortBy);
      return u.href;
    } catch (e) { return ''; }
  }
  function parseWallhavenJson(text) {
    var json;
    try { json = JSON.parse(text); } catch (e) { return []; }
    var data = json && json.data;
    if (Array.isArray(data)) {
      return data.map(function (d) { return (d && d.path) || ''; }).filter(Boolean).slice(0, 100);
    }
    if (data && data.path) return [data.path]; // single-wallpaper endpoint
    return [];
  }
  /* The next URL to try when a download fails. Wallhaven thumbnails never say
     whether the original is .jpg or .png; HDWallpapers has no 4K file for some
     older wallpapers, so it steps down to 1920x1080 and then to the bare name. */
  function alternateImageUrl(url) {
    var wh = /^https:\/\/w\.wallhaven\.cc\/full\/([a-z0-9]{2})\/wallhaven-([a-z0-9]+)\.(jpg|png)$/i.exec(url);
    if (wh) return 'https://w.wallhaven.cc/full/' + wh[1] + '/wallhaven-' + wh[2] + '.' + (wh[3].toLowerCase() === 'jpg' ? 'png' : 'jpg');
    if (/hdwallpapers\.in\/wallpapers\/\d{4}\//i.test(url)) {
      if (/-3840x2160\.(jpg|png)$/i.test(url)) return url.replace(/-3840x2160\./i, '-2560x1440.');
      if (/-2560x1440\.(jpg|png)$/i.test(url)) return url.replace(/-2560x1440\./i, '-1920x1080.');
      if (/-1920x1080\.(jpg|png)$/i.test(url)) return url.replace(/-1920x1080\./i, '.');
    }
    return '';
  }
  // A URL that answers 200 with an HTML page is not an image, so the content
  // type is checked before the bytes are treated as a wallpaper.
  async function fetchWallpaperBlob(url, attempt) {
    attempt = attempt || 0;
    try {
      var res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var type = res.headers.get('content-type') || '';
      if (type.indexOf('image/') !== 0) throw new Error('not an image');
      return await res.blob();
    } catch (err) {
      var alt = attempt < 3 ? alternateImageUrl(url) : '';
      if (!alt) throw err;
      return await fetchWallpaperBlob(alt, attempt + 1);
    }
  }
  /* ---------- Keyword wallpapers ----------
     Type a name — "Gojo", "Iron Man" — instead of a link. Every source is asked
     for 1920x1080-and-up matches and the results are mixed, so one word gives a
     gallery instead of a single site's page.

     Only Wallhaven still answers a keyword with real full-size images from a
     plain fetch (its JSON API). The other wallpaper sites build their search
     results in JavaScript, so a fetch sees no images on them at all — they are
     left out rather than listed and then returning nothing. Adding a source is
     one entry in KEYWORD_SOURCES once it can actually be read. */
  var KEYWORD_SOURCES = [
    {
      name: 'Wallhaven',
      pages: 3,
      url: wallhavenKeywordUrl,
      parse: parseWallhavenJson
    },
    {
      name: 'HDWallpapers',
      pages: 2,
      url: function (keyword, page) {
        return 'https://www.hdwallpapers.in/search.html?q=' + encodeURIComponent(keyword).replace(/%20/g, '+') + '&page=' + page;
      },
      // Server-rendered page: thumbs are upgraded to the 3840x2160 original.
      parse: function (text) { return parseImagesFromHtml(text, 'https://www.hdwallpapers.in/search.html'); }
    }
  ];
  // Round-robin, so the gallery alternates between sources instead of showing
  // one site's whole page before the next.
  function interleaveLists(lists) {
    var out = [], i = 0, more = true;
    while (more && out.length < 400) {
      more = false;
      for (var s = 0; s < lists.length; s++) {
        var item = lists[s][i];
        if (item) { more = true; if (out.indexOf(item) === -1) out.push(item); }
      }
      i++;
    }
    return out;
  }
  async function searchWallpapers(keyword, done) {
    keyword = (keyword || '').trim();
    if (!keyword) {
      $('siteStatus').textContent = 'Type a word first — a character, film or style, e.g. Gojo or Iron Man.';
      if (done) done(false); return;
    }
    $('siteStatus').textContent = 'Searching for “' + keyword + '” (high resolution only)…';
    var sources = KEYWORD_SOURCES.map(function (src) { return { name: src.name, list: [] }; });
    var jobs = KEYWORD_SOURCES.map(async function (src, si) {
      var pages = [];
      for (var p = 1; p <= (src.pages || 1); p++) pages.push(p);
      await Promise.all(pages.map(async function (p) {
        try {
          var r = await fetch(src.url(keyword, p), { credentials: 'omit' });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          var text = await r.text();
          (src.parse(text) || []).forEach(function (u) {
            if (sources[si].list.indexOf(u) === -1) sources[si].list.push(u);
          });
        } catch (e) { /* one page failing must not sink the rest */ }
      }));
    });
    try {
      await Promise.all(jobs);
      var merged = interleaveLists(sources.map(function (s) { return s.list; })).slice(0, 100);
      if (!merged.length) throw new Error('nothing found');
      var summary = sources.filter(function (s) { return s.list.length; })
        .map(function (s) { return s.name + ' ' + s.list.length; }).join(', ');
      state.wallpaperQuery = keyword;
      state.siteUrl = '';
      state.siteImages = merged;
      state.siteIndex = 1;
      state.siteFetchedAt = Date.now();
      pruneHidden(); // hidden links from the previous gallery are gone now
      state.siteEnabled = true; // the point of searching is to see the results
      state.background = backgroundFromUrl(merged[0]);
      save(); renderSite(); renderRotate(); applyBackground(); prefetchList();
      $('siteStatus').textContent = 'Found ' + merged.length + ' wallpapers for “' + keyword + '”' +
        (summary ? ' — ' + summary : '') + '. ' + rotationSentence();
      if (done) done(true);
    } catch (err) {
      $('siteStatus').textContent = 'No wallpapers found for “' + keyword + '” (' +
        (err && err.message ? err.message : 'no answer') + '). Try a simpler word.';
      if (done) done(false);
    }
  }
  async function fetchSiteImages(force, done) {
    var url = normaliseUrl(state.siteUrl);
    if (!url) { $('siteStatus').textContent = 'Paste a site link first.'; if (done) done(false); return; }
    if (!isAllowedSite(url)) {
      $('siteStatus').textContent = 'That site is not in the allowed list yet. Try hdqwalls.com, wallpapercave.com, 4kwallpapers.com, wallhaven.cc, wallpaperaccess.com, wallpapers.com or a pinterest.com ideas page — or paste direct image links in your wallpapers list.';
      if (done) done(false); return;
    }
    // A paste-only site needs the permission Chrome asks for on the paste.
    // The automatic daily refresh lands here without a click, so it can only
    // report the missing access — it cannot reopen the prompt.
    var access = await new Promise(function (res) { hasSiteAccess(url, res); });
    if (!access) {
      $('siteStatus').textContent = 'GlassTab needs your permission to read pages on ' + siteName(url) +
        '. Paste the link again and press Allow in the Chrome prompt.';
      if (done) done(false); return;
    }
    var apiUrl = wallhavenApiUrl(url);
    $('siteStatus').textContent = 'Fetching wallpapers from ' + url + (apiUrl ? ' (full-size, via the Wallhaven API)' : '') + '…';

    function store(found) {
      state.siteImages = found;
      state.siteIndex = 0;
      state.siteFetchedAt = Date.now();
      pruneHidden(); // hidden links from the previous gallery are gone now
      save(); renderSite(); prefetchList();
      $('siteStatus').textContent = 'Found ' + found.length + ' wallpapers from ' + url + '. ' + (state.siteEnabled ? 'Every new tab will pick a different one.' : 'Turn on auto-pick above to use them.');
      if (done) done(true);
    }
    // Wallhaven answers with JSON; every other site gets its page scraped.
    async function load() {
      var r = await fetch(apiUrl || url, { credentials: 'omit' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var body = await r.text();
      var images = apiUrl ? parseWallhavenJson(body) : parseImagesFromHtml(body, url);
      if (images.length || !apiUrl) return images;
      // Empty or non-JSON API reply — fall back to the page's own markup.
      var fallback = await fetch(url, { credentials: 'omit' });
      return parseImagesFromHtml(await fallback.text(), url);
    }
    try {
      var images = await load();
      if (!images.length) throw new Error('no images found');
      store(images);
    } catch (err) {
      var cached = (state.siteImages || []).length;
      $('siteStatus').textContent = 'Could not fetch that page (' + (err && err.message ? err.message : 'blocked') + '). ' +
        (cached ? 'Still using the ' + cached + ' saved wallpapers.' : 'This site may block auto-pick — try another site, or paste direct image links in your wallpapers list.');
      if (done) done(false);
    }
  }
  function maybeRefreshSiteImages() {
    var stale = !state.siteFetchedAt || (Date.now() - state.siteFetchedAt > 24 * 60 * 60 * 1000);
    if (state.wallpaperQuery) {
      if (!(state.siteImages || []).length || stale) searchWallpapers(state.wallpaperQuery);
      return;
    }
    if (!state.siteEnabled || !state.siteUrl) return;
    if (!(state.siteImages || []).length || stale) fetchSiteImages(false);
  }
  function pickSiteImage() {
    var list = siteUrls();
    if (!list.length) return false;
    var idx = readyIndex(list);
    if (idx >= 0) {
      state.siteIndex = (idx + 1) % list.length;
    } else if (state.rotateMode === 'random') {
      idx = Math.floor(Math.random() * list.length);
      if (list.length > 1 && list[idx] === (state.background && state.background.url)) idx = (idx + 1) % list.length;
      state.siteIndex = (idx + 1) % list.length;
    } else {
      idx = (state.siteIndex || 0) % list.length;
      state.siteIndex = (idx + 1) % list.length;
    }
    state.background = backgroundFromUrl(list[idx]);
    save();
    return true;
  }
  // ONE Rotate button: next image from the site's list, or from your own
  // list if the site has none. Used by the top-bar ↻ button and by the
  // Rotate buttons in Settings — always the same images.
  function nextBackground() {
    // The Rotate button follows the same rule as a new tab: your list first.
    if (pickListImage()) { stampWallpaperDay(); applyBackground(); renderSite(); renderRotate(); return true; }
    if (siteUrls().length && pickSiteImage()) { stampWallpaperDay(); applyBackground(); renderSite(); renderRotate(); return true; }
    toast('No wallpapers yet — open Settings → Wallpaper site, paste a site link like https://4kwallpapers.com/, tap Fetch, then Rotate.', { ms: 7000 });
    return false;
  }
  /* ---------- Wallpaper picker (dashboard) ----------
     ONE place to see what is actually available: your own list, or the site /
     keyword gallery that is playing. Click a tile to jump to it, ‹ Previous
     walks back through the last 20 wallpapers you had, and ⤓ Save current
     adds the image on screen to your own list without opening Settings. */
  var HISTORY_MAX = 20;
  var lastBg = null, lastBgKey = '';
  function bgKey(bg) { bg = bg || {}; return (bg.type || '') + '|' + (bg.url || '') + '|' + (bg.id || ''); }
  function cloneBg(bg) { return JSON.parse(JSON.stringify(bg || {})); }
  // Every wallpaper change funnels through applyBackground(), so history has a
  // single insertion point and cannot miss a rotate, a search or a preset.
  // Uploaded images are data: URLs — megabytes each — so they are not copied
  // into history; Previous simply returns to the wallpaper before them.
  function recordBackground(bg) {
    var key = bgKey(bg);
    if (lastBgKey && lastBgKey !== key && lastBg && String(lastBg.url || '').indexOf('data:') !== 0) {
      state.bgHistory = (state.bgHistory || []).filter(function (b) { return b && (b.url || b.id); });
      state.bgHistory.push(cloneBg(lastBg));
      while (state.bgHistory.length > HISTORY_MAX) state.bgHistory.shift();
      saveSoon();
    }
    lastBg = cloneBg(bg);
    lastBgKey = key;
  }
  // What the picker offers: the list that is playing, or your own list when
  // rotation for it is switched off — a saved wallpaper is still pickable.
  // Hidden wallpapers are left out unless you asked to see them.
  var pickerShowHidden = false;
  function pickerAllUrls() {
    var src = rotationSource();
    if (src.kind === 'site') return (state.siteImages || []).filter(Boolean);
    var saved = savedUrls();
    if (saved.length) return saved;
    // Nothing saved: with every gallery image hidden, those are still the
    // tiles to show (and put back).
    if (src.kind === 'all-hidden') return (state.siteImages || []).filter(Boolean);
    return saved;
  }
  function pickerUrls() {
    var all = pickerAllUrls();
    return pickerShowHidden ? all : all.filter(function (u) { return !isHidden(u); });
  }
  function hiddenInPicker() { return pickerAllUrls().filter(isHidden).length; }
  function pickerSourceLabel() {
    var src = rotationSource();
    var hid = hiddenInPicker();
    var hidText = hid ? ' · ' + hid + ' hidden' : '';
    function n(k) { return k + ' wallpaper' + (k === 1 ? '' : 's'); }
    if (src.kind === 'list') return 'Your saved list · ' + n(src.own) + hidText;
    if (src.kind === 'site') {
      var where = state.wallpaperQuery ? '“' + state.wallpaperQuery + '”'
        : (function () { try { return new URL(state.siteUrl).hostname.replace(/^www\./, ''); } catch (e) { return 'this site'; } })();
      return where + ' · ' + n(src.site) + hidText;
    }
    if (src.kind === 'list-off') return 'Your saved list · ' + n(src.own) + ' · rotation is off' + hidText;
    if (src.kind === 'all-hidden') return 'All ' + n(src.saved) + ' in your list are hidden';
    return 'No wallpapers saved yet.';
  }
  function refreshPickerSelection() {
    var bg = state.background || {};
    var cur = bg.url || '';
    var saved = state.rotateUrls || [];
    var grid = $('pickerGrid');
    if (grid) {
      Array.prototype.forEach.call(grid.querySelectorAll('.picker-tile'), function (tile) {
        var on = !!cur && tile.dataset.url === cur;
        tile.classList.toggle('active', on);
        tile.classList.toggle('saved', saved.indexOf(tile.dataset.url) !== -1);
        if (on) tile.setAttribute('aria-current', 'true');
        else tile.removeAttribute('aria-current');
      });
      // The grid is one Tab stop: whatever the cursor is on, else the wallpaper
      // being shown, else the first tile. Arrow keys move inside it.
      var focused = document.activeElement;
      var cell = focused && focused.closest ? focused.closest('.picker-cell') : null;
      var stop = (cell && grid.contains(cell) ? cell.querySelector('.picker-tile') : null)
        || grid.querySelector('[aria-current="true"]')
        || grid.querySelector('.picker-tile');
      setGridStop(stop);
    }
    var src = listSource();
    $('pickerPrev').disabled = !(state.bgHistory || []).length;
    $('pickerSave').disabled = !((bg.type === 'url' || bg.type === 'image') && cur && cur.indexOf('data:') !== 0);
    $('pickerNext').disabled = !(src && src.urls.length);
  }
  // A tile used to read as "3" to a screen reader; give it a real name.
  function tileHost(u) {
    if (!u || u.indexOf('data:') === 0) return '';
    try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }
  function tileName(u, i, total) {
    var parts = ['Wallpaper ' + (i + 1) + ' of ' + total];
    if (isVideoUrl(u)) parts.push('video');
    if ((state.rotateUrls || []).indexOf(u) !== -1) parts.push('in your own list');
    var host = tileHost(u);
    if (host) parts.push('from ' + host);
    return parts.join(', ');
  }
  // One Tab stop for the whole grid: the tile the arrows are on, plus the Hide
  // button that belongs to that same tile. Tab from a tile lands on “Hide”.
  function setGridStop(tile) {
    Array.prototype.forEach.call($('pickerGrid').querySelectorAll('.picker-tile'), function (t) {
      var on = t === tile;
      t.tabIndex = on ? 0 : -1;
      var hide = t.parentNode && t.parentNode.querySelector ? t.parentNode.querySelector('.picker-hide') : null;
      if (hide) hide.tabIndex = on ? 0 : -1;
    });
  }
  function focusPickerTile(tile) {
    if (!tile) return;
    setGridStop(tile);
    tile.focus();
    if (tile.scrollIntoView) tile.scrollIntoView({ block: 'nearest' });
  }
  // ✕ hides one wallpaper from the rotation; ↺ is the same button once the
  // wallpaper is hidden, so the action is always reversible from the picker.
  function labelHideButton(btn, u, i, total) {
    var off = isHidden(u);
    btn.textContent = off ? '↺' : '✕';
    btn.classList.toggle('is-restore', off);
    btn.setAttribute('aria-label', off
      ? 'Put wallpaper ' + (i + 1) + ' of ' + total + ' back in rotation'
      : 'Hide wallpaper ' + (i + 1) + ' of ' + total + ' from rotation');
    btn.title = off ? 'Put this wallpaper back in rotation'
      : 'Hide this wallpaper from rotation — it stays in your list';
  }
  function toggleHidden(u) {
    if (!u) return;
    var list = state.hiddenWallpapers || [];
    var wasHidden = list.indexOf(u) !== -1;
    state.hiddenWallpapers = wasHidden ? list.filter(function (x) { return x !== u; }) : list.concat([u]);
    save(); renderRotate(); renderSite();
    var src = listSource();
    var playing = src ? src.urls.length : 0;
    renderPicker();
    $('pickerStatus').textContent = wasHidden
      ? 'Back in rotation — ' + playing + ' wallpaper' + (playing === 1 ? '' : 's') + ' playing.'
      : (playing
        ? 'Hidden from rotation — ' + playing + ' still playing. Say “Show hidden” to put it back.'
        : 'Hidden — nothing is playing now. Say “Show hidden” to put one back.');
    // The tile was just redrawn, so put the keyboard back where it was.
    var tiles = Array.prototype.slice.call($('pickerGrid').querySelectorAll('.picker-tile'));
    var same = tiles.filter(function (t) { return t.dataset.url === u; })[0];
    (same || $('pickerGrid').querySelector('[aria-current="true"]') || tiles[0] || $('pickerNext')).focus();
  }
  function renderPicker() {
    var urls = pickerUrls();
    var grid = $('pickerGrid');
    grid.innerHTML = '';
    urls.forEach(function (u, i) {
      // A cell holds the tile AND its Hide button — one button cannot contain
      // another, and both have to work with a mouse and a keyboard.
      var cell = document.createElement('div');
      cell.className = 'picker-cell';
      if (isHidden(u)) cell.classList.add('is-hidden');
      var tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'picker-tile';
      tile.dataset.url = u;
      tile.tabIndex = -1;
      var name = tileName(u, i, urls.length);
      if (isHidden(u)) name += ', hidden from rotation';
      tile.setAttribute('aria-label', name);
      tile.title = name;
      if (isVideoUrl(u)) {
        var v = document.createElement('span');
        v.className = 'picker-video'; v.textContent = '▶ video';
        v.setAttribute('aria-hidden', 'true');
        tile.appendChild(v);
      } else {
        var img = document.createElement('img');
        img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
        // A tile is small: the 480px preview is enough, and it is already local.
        img.src = previewFor(u) || u;
        tile.appendChild(img);
      }
      var idx = document.createElement('span');
      idx.className = 'picker-idx'; idx.textContent = String(i + 1);
      idx.setAttribute('aria-hidden', 'true');
      tile.appendChild(idx);
      var ok = document.createElement('span');
      ok.className = 'picker-saved'; ok.textContent = '✓'; ok.title = 'In your own list';
      ok.setAttribute('aria-hidden', 'true');
      tile.appendChild(ok);
      tile.addEventListener('click', function () { jumpToWallpaper(u); });
      var hide = document.createElement('button');
      hide.type = 'button';
      hide.className = 'picker-hide';
      hide.tabIndex = -1; // Tab reaches only the cell the arrow keys are on
      hide.dataset.url = u;
      labelHideButton(hide, u, i, urls.length);
      hide.addEventListener('click', function () { toggleHidden(u); });
      cell.appendChild(tile);
      cell.appendChild(hide);
      grid.appendChild(cell);
    });
    $('pickerSource').textContent = pickerSourceLabel();
    var hid = hiddenInPicker();
    var hiddenBtn = $('pickerHidden');
    hiddenBtn.classList.toggle('hidden', hid === 0 && !pickerShowHidden);
    hiddenBtn.textContent = pickerShowHidden ? 'Showing hidden (' + hid + ')' : 'Show hidden (' + hid + ')';
    hiddenBtn.setAttribute('aria-pressed', pickerShowHidden ? 'true' : 'false');
    grid.classList.toggle('hidden', urls.length === 0);
    $('pickerEmpty').textContent = hid
      ? 'Every wallpaper here is hidden — tap “Show hidden” to put one back in rotation.'
      : 'Nothing to pick yet — search a keyword (e.g. Gojo) or paste a site link in Settings → Wallpapers.';
    $('pickerEmpty').classList.toggle('hidden', urls.length > 0);
    $('pickerSettings').classList.toggle('hidden', urls.length > 0 || hid > 0);
    refreshPickerSelection();
  }
  function jumpToWallpaper(url) {
    if (!url) return false;
    if (url === ((state.background && state.background.url) || '')) return false;
    var src = listSource();
    var shown = '';
    if (src && src.urls.length) {
      var i = src.urls.indexOf(url);
      if (i >= 0) {
        // The next rotate continues after the one you picked, not from the old spot.
        var next = (i + 1) % src.urls.length;
        if (src.site) state.siteIndex = next; else state.rotateIndex = next;
        shown = 'Showing #' + (i + 1) + ' of ' + src.urls.length + '.';
      }
    }
    state.background = backgroundFromUrl(url);
    stampWallpaperDay();
    save(); applyBackground(); renderSite(); renderRotate();
    $('pickerStatus').textContent = shown || 'Showing this wallpaper.';
    return true;
  }
  function previousBackground() {
    var h = state.bgHistory || [];
    if (!h.length) { $('pickerStatus').textContent = 'No previous wallpaper yet.'; return false; }
    var prev = h.pop();
    state.background = prev;
    // The wallpaper we are leaving must not be pushed back onto the stack.
    lastBg = cloneBg(prev); lastBgKey = bgKey(prev);
    save(); applyBackground(); renderSite(); renderRotate();
    $('pickerStatus').textContent = h.length
      ? 'Back one wallpaper · ' + h.length + ' more step' + (h.length === 1 ? '' : 's') + ' back.'
      : 'Back to the previous wallpaper.';
    return true;
  }
  // Save the wallpaper you are looking at into your list (and fetch it now).
  // Returns the message so Settings and the dashboard picker can each print it
  // where the user is looking.
  function saveCurrentWallpaper() {
    var bg = state.background || {};
    var url = (bg.type === 'url' || bg.type === 'image') ? (bg.url || '') : '';
    var msg;
    if (!url) {
      msg = 'Nothing to save yet — set an image wallpaper (site wallpaper, image URL or upload) first.';
    } else if (url.indexOf('data:') === 0) {
      msg = 'Uploaded images are already stored locally — the list is for image links.';
    } else {
      var list = (state.rotateUrls || []).filter(Boolean);
      var already = list.indexOf(url) !== -1;
      if (!already) list.push(url);
      state.rotateUrls = list;
      // Saving a wallpaper is an explicit choice, so it comes back even if it
      // was hidden before.
      state.hiddenWallpapers = (state.hiddenWallpapers || []).filter(function (h) { return h !== url; });
      state.rotateEnabled = true; // a list nobody rotates through is just a text box
      save(); renderRotate(); renderSite(); // both status lines state who is playing
      downloadWallpaper(url);
      prefetchList();
      msg = (already ? 'Already in your list — ' : 'Saved — ') + list.length +
        ' wallpaper' + (list.length === 1 ? '' : 's') + ' in your list. ' + rotationSentence();
    }
    $('rotateCount').textContent = msg;
    return msg;
  }
  // Pick the next background from the rotation list (called once per new tab).
  // Next image from your own list. Returns false when the list is empty or off.
  function pickListImage() {
    if (!state.rotateEnabled) return false;
    var list = playableUrls();
    if (!list.length) return false;
    var idx = readyIndex(list);
    if (idx >= 0) {
      state.rotateIndex = (idx + 1) % list.length;
    } else if (state.rotateMode === 'random') {
      idx = Math.floor(Math.random() * list.length);
      // Avoid repeating the same one twice in a row when there is a choice.
      if (list.length > 1 && list[idx] === (state.background && state.background.url)) {
        idx = (idx + 1) % list.length;
      }
      state.rotateIndex = (idx + 1) % list.length;
    } else {
      idx = (state.rotateIndex || 0) % list.length;
      state.rotateIndex = (idx + 1) % list.length;
    }
    state.background = backgroundFromUrl(list[idx]);
    save();
    return true;
  }
  function todayStamp() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // Once a day: a new tab the same day keeps the wallpaper you already have.
  function stampWallpaperDay() {
    if (state.rotateCadence !== 'day') return;
    state.rotateDay = todayStamp();
    save();
  }
  function applyRotation() {
    // Your saved list first; the site gallery only when that list is empty and
    // the site is actually switched on (a switched-off site must not jump in).
    if (state.rotateCadence === 'day' && state.rotateDay === todayStamp()) return;
    if (pickListImage()) { stampWallpaperDay(); return; }
    if (state.siteEnabled && (state.siteImages || []).length) { pickSiteImage(); stampWallpaperDay(); }
  }
  function renderRotate() {
    // The text box keeps every link you saved, hidden ones included — hiding
    // is a rotation choice, not a deletion.
    var list = state.rotateUrls || [];
    var all = savedUrls();
    var playing = playableUrls().length;
    var hid = all.length - playing;
    $('rotateEnabled').checked = !!state.rotateEnabled;
    $('rotateMode').value = state.rotateMode || 'order';
    if ($('rotateUrls').value !== list.join('\n')) $('rotateUrls').value = list.join('\n');
    var next = playing ? ' • next: #' + (((state.rotateIndex || 0) % playing) + 1) : '';
    var count = all.length + ' link' + (all.length === 1 ? '' : 's') + ' in your own list' +
      (hid ? ' (' + hid + ' hidden)' : '') + next;
    if (!list.length) {
      $('rotateCount').textContent = rotationSource().kind === 'none' ? 'No list yet.' : 'No list yet. ' + rotationSentence();
    } else {
      $('rotateCount').textContent = count + '. ' + rotationSentence();
    }
  }
  function renderPresets() {
    var wrap = $('bgPresets'); wrap.innerHTML = '';
    PRESETS.forEach(function (p) {
      var b = document.createElement('button');
      b.className = 'bg-preset'; b.style.background = p.css; b.title = p.label; b.dataset.id = p.id;
      b.addEventListener('click', function () { state.background = { type: 'preset', id: p.id, css: p.css, url: '' }; save(); applyBackground(); });
      wrap.appendChild(b);
    });
  }

  /* ---------- Theme ---------- */
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    try { localStorage.setItem('glasstab-theme', state.theme); } catch (e) {}
    $('themeBtn').textContent = state.theme === 'dark' ? '☾' : '☀';
    $('themeSelect').value = state.theme;
    $('timeFormatSelect').value = state.timeFormat;
    $('tempUnitSelect').value = state.tempUnit;
    // Do not overwrite the field while someone is typing in it.
    if ($('nameInput') && document.activeElement !== $('nameInput')) $('nameInput').value = state.name || '';
    renderCityStatus();
    applyBackdrop();
    applyDensity();
  }

  /* ---------- Layout density ----------
     A laptop screen is wide but short: at 1280×800 the third row of widgets
     sits below the fold. Auto keeps the comfortable layout on tall screens and
     tightens it on short ones; the two fixed choices are there when auto is
     wrong for your window. */
  function applyDensity() {
    var mode = state.density || 'auto';
    // Auto goes compact on a short window AND on a 1080p window at normal
    // zoom: the comfortable layout needs three card rows there, which is more
    // than one screen holds, so two full rows of four is the honest fit.
    var compact = mode === 'compact' || (mode === 'auto' && window.innerHeight <= 1100);
    document.body.classList.toggle('compact', compact);
    if ($('densitySelect')) $('densitySelect').value = mode;
  }

  /* ---------- Focus timer ----------
     The deadline is saved, so closing the tab or opening a new one does not
     cancel a sprint, and a session that ends while you are elsewhere still
     reaches you: a toast plus a short flash in the tab title (the one signal
     that shows while the dashboard is in the background). */
  var FOCUS_SECONDS = 25 * 60;
  var focusTimer = null, titleTimer = null;
  var baseTitle = document.title;
  function focusRemaining() {
    if (state.focusEndsAt) return Math.max(0, Math.round((state.focusEndsAt - Date.now()) / 1000));
    return Math.max(0, Math.min(FOCUS_SECONDS, Math.round(Number(state.focusLeft) || 0)));
  }
  function fmtFocus(s) { return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
  function renderFocus() { $('focusTimer').textContent = fmtFocus(focusRemaining()); }
  function flashTitle() {
    clearInterval(titleTimer);
    var left = 6, on = false;
    titleTimer = setInterval(function () {
      on = !on;
      document.title = on ? '⏰ Focus done — GlassTab' : baseTitle;
      left -= 1;
      if (left <= 0) { clearInterval(titleTimer); document.title = baseTitle; }
    }, 1500);
  }
  function stopFocusTick() {
    clearInterval(focusTimer); focusTimer = null;
    $('focusStart').textContent = 'Start 25 min';
  }
  function tickFocus() {
    var left = focusRemaining();
    $('focusTimer').textContent = fmtFocus(left);
    if (left > 0) return;
    stopFocusTick();
    state.focusEndsAt = 0;
    state.focusLeft = FOCUS_SECONDS;
    save();
    renderFocus();
    $('focusStatus').textContent = 'Done! Take a 5-minute break.';
    toast('Focus session done — take a 5-minute break.', { ms: 12000 });
    flashTitle();
  }
  function startFocusTick() {
    clearInterval(focusTimer);
    focusTimer = setInterval(tickFocus, 250);
    $('focusStart').textContent = 'Pause';
  }
  // Adopt the saved deadline: this tab opened mid-sprint, or another tab
  // started, paused or reset it.
  function resumeFocus() {
    var left = focusRemaining();
    if (state.focusEndsAt && left > 0) {
      renderFocus(); startFocusTick();
      $('focusStatus').textContent = 'Focusing… no tabs, just this task.';
      return;
    }
    if (state.focusEndsAt) {
      state.focusEndsAt = 0;
      state.focusLeft = FOCUS_SECONDS;
      save();
      renderFocus(); stopFocusTick();
      $('focusStatus').textContent = 'That session finished while you were away.';
      flashTitle();
      return;
    }
    stopFocusTick();
    renderFocus();
    $('focusStatus').textContent = left > 0 && left < FOCUS_SECONDS
      ? 'Paused at ' + fmtFocus(left) + '.'
      : 'Ready when you are.';
  }

  /* ---------- Hide UI — left tab, auto-hide, wallpaper only ----------
     Hide is SAVED: if you hide it, every new tab opens hidden too.
     The tab itself is fully hidden and ONLY appears when the cursor
     goes to the far left edge (clientX < 32). */
  var hideTimer = null;
  function applyUiHidden(hidden) {
    document.body.classList.toggle('ui-hidden', !!hidden);
    $('hideTabIcon').textContent = hidden ? '▶' : '◀';
    $('hideTabLabel').textContent = hidden ? 'Show' : 'Hide';
    $('hideUiTab').title = hidden
      ? 'Move mouse to the left edge to show this button — Show everything again (or press Esc)'
      : 'Move mouse to the left edge to show this button — Hide everything, show only wallpaper (Esc to bring back)';
  }
  function setUiHidden(hidden) {
    state.uiHidden = !!hidden;
    applyUiHidden(hidden);
    save();
    scheduleTabHide();
  }
  function scheduleTabHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () { $('hideUiTab').classList.add('auto-hidden'); }, 2500);
  }
  function revealTab() {
    if (!$('hideUiTab').classList.contains('auto-hidden')) return;
    $('hideUiTab').classList.remove('auto-hidden');
    scheduleTabHide();
  }

  // Re-draw every surface from state — used by Reset, Undo reset and Import.
  function renderEverything() {
    applyUiHidden(!!state.uiHidden);
    applyTheme(); applyBackground(); renderPresets(); renderRotate(); renderSite();
    applyWidgets(); renderFavs(); renderTasks(); renderNotes(); renderBookmarks(); renderRecent();
    fetchWeather(); resumeFocus();
  }

  /* ---------- Backup: one JSON file you keep ----------
     Everything GlassTab stores goes into one file, and the same file puts it
     back. It is the only backup story a local-first extension can honestly
     offer: no account, no sync. Import replaces the dashboard, so it is
     undoable like every other destructive action here. */
  function exportBackup() {
    var payload = {
      app: 'GlassTab',
      schemaVersion: state.schemaVersion || SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: state
    };
    try {
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'glasstab-backup-' + todayStamp() + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      $('backupStatus').textContent = 'Backup downloaded — ' + Math.max(1, Math.round(blob.size / 1024)) +
        ' KB: one JSON file with your favorites, tasks, notes, wallpapers and settings.';
    } catch (e) {
      $('backupStatus').textContent = 'Could not build the backup file (' +
        (e && e.message ? e.message : 'unknown error') + ').';
    }
  }
  function replaceAllState(next, message) {
    var before = clone(state);
    state = next;
    lastBg = cloneBg(state.background || {});
    lastBgKey = bgKey(state.background || {});
    // The whole blob is written, so keys the imported file dropped do not
    // linger in storage from the previous dashboard.
    writePatch(clone(state), function (ok) {
      baseline = clone(state);
      renderEverything();
      if (!ok) {
        $('backupStatus').textContent = 'The browser refused the write — nothing was changed.';
        return;
      }
      $('backupStatus').textContent = message;
      toast(message, {
        action: { label: 'Undo', run: function () {
          var back = clone(before);
          state = back;
          lastBg = cloneBg(state.background || {});
          lastBgKey = bgKey(state.background || {});
          writePatch(clone(state), function () {
            baseline = clone(state);
            renderEverything();
            toast('Back to what you had.');
          });
        } }
      });
    });
  }
  function importBackup(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var raw = null;
      try { raw = JSON.parse(String(reader.result || '')); } catch (e) { raw = null; }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        $('backupStatus').textContent = 'That file is not a GlassTab backup — it is not JSON.';
        return;
      }
      var data = (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) ? raw.data : raw;
      var looksRight = ('schemaVersion' in data) || ('tasks' in data) || ('favorites' in data) || ('notes' in data);
      if (!looksRight) {
        $('backupStatus').textContent = 'That JSON does not look like a GlassTab backup — none of its fields are GlassTab\u2019s.';
        return;
      }
      // The same repair a stored blob gets, so a file from an older build
      // imports cleanly instead of bringing its old shape along.
      var m = migrate(data);
      var next = Object.assign(clone(DEFAULTS), m.state);
      next.schemaVersion = SCHEMA_VERSION;
      var favs = (next.favorites || []).length, tasks = (next.tasks || []).length;
      replaceAllState(next, 'Backup restored — ' + favs + ' favorite' + (favs === 1 ? '' : 's') +
        ', ' + tasks + ' task' + (tasks === 1 ? '' : 's') + ' and your settings are back.');
    };
    reader.onerror = function () { $('backupStatus').textContent = 'Could not read that file.'; };
    reader.readAsText(file);
  }

  /* ---------- Quick capture (Alt+Shift+T) ----------
     The service worker opens this page with ?capture=task; land in the task
     field instead of on the search box, and flash it so it is obvious. */
  function focusCapturedTask() {
    if (!/[?&]capture=task\b/.test(location.search)) return;
    var input = $('taskInput');
    if (!input) return;
    if (input.scrollIntoView) input.scrollIntoView({ block: 'center' });
    input.focus();
    $('taskForm').classList.add('capturing');
    setTimeout(function () { $('taskForm').classList.remove('capturing'); }, 1800);
    // The capture has been handed over; drop the query so a reload is a normal
    // new tab and the URL bar reads the same as any other.
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
  }

  /* ---------- What's new after an update ----------
     js/background.js writes one small note when Chrome installs a new version.
     It is shown once, then removed, so an updated dashboard says so instead of
     changing under the user without a word. */
  function showUpdateNotice() {
    var note = state.updateNotice;
    if (!note || !note.version) return;
    state.updateNotice = null;
    save(); // the note is spent: show it once, then forget it
    toast('GlassTab updated to ' + note.version + '. Your tasks, notes and settings are unchanged.', { ms: 9000 });
  }

  /* ---------- Init ---------- */
  function init() {
    applyRotation();
    applyTheme(); applyBackground(); renderPresets(); renderRotate(); renderSite(); applyWidgets();
    applyDensity();
    renderFavs(); renderTasks(); renderNotes(); renderBookmarks(); renderRecent(); fetchWeather();
    resumeFocus();
    setNoteStatus('Saved', false); // it came out of storage, so it is stored
    tickClock(); setInterval(tickClock, 1000);
    maybeRefreshSiteImages();
    showUpdateNotice();

    // Hide-UI tab: click toggles wallpaper-only mode, and the choice is
    // SAVED — every new tab opens the same way (hidden stays hidden).
    // The tab is fully hidden and ONLY appears when the cursor goes to
    // the far left edge. After 2.5s it hides again.
    applyUiHidden(!!state.uiHidden);
    $('hideUiTab').classList.add('auto-hidden');
    $('hideUiTab').addEventListener('click', function () {
      setUiHidden(!document.body.classList.contains('ui-hidden'));
    });
    document.addEventListener('mousemove', function (e) {
      if (e.clientX < 32) revealTab();
    });
    $('hideUiTab').addEventListener('mouseenter', revealTab);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('setupOverlay').classList.contains('hidden')) skipSetup();
      else if (!$('pickerOverlay').classList.contains('hidden')) closePicker();
      else if (document.body.classList.contains('ui-hidden')) setUiHidden(false);
      else if (!$('settingsDrawer').classList.contains('hidden')) closeSettings();
    });

    // Rotate button on the dashboard (top bar ↻): next wallpaper from your site.
    $('rotateBgBtn').addEventListener('click', function () { nextBackground(); });

    // Wallpaper picker: see every fetched wallpaper, jump, go back, save.
    // It is a dialog like Settings: trapped focus, locked page, arrows in the grid.
    var pickerReturnFocus = null;
    function openPicker() {
      pickerReturnFocus = document.activeElement;
      renderPicker();
      $('pickerStatus').textContent = '';
      $('pickerOverlay').classList.remove('hidden');
      lockBackground(true);
      var stop = $('pickerGrid').querySelector('[aria-current="true"]') || $('pickerGrid').querySelector('.picker-tile');
      (stop || $('pickerClose')).focus();
    }
    function closePicker() {
      if ($('pickerOverlay').classList.contains('hidden')) return;
      $('pickerOverlay').classList.add('hidden');
      lockBackground(false);
      var back = pickerReturnFocus;
      pickerReturnFocus = null;
      // Back to the tile or button that opened it, if it is still on the page.
      if (back && document.contains(back) && back.offsetParent !== null) back.focus();
      else $('pickerBtn').focus();
    }
    trapDialogFocus($('pickerOverlay'));
    $('pickerGrid').addEventListener('keydown', function (e) {
      var tiles = Array.prototype.slice.call($('pickerGrid').querySelectorAll('.picker-tile'));
      var active = document.activeElement;
      var i = tiles.indexOf(active);
      // Arrows keep working while focus sits on a tile's Hide button.
      if (i < 0 && active && active.classList.contains('picker-hide')) {
        var own = active.parentNode && active.parentNode.querySelector ? active.parentNode.querySelector('.picker-tile') : null;
        i = tiles.indexOf(own);
      }
      if (i < 0) return;
      var cols = (getComputedStyle($('pickerGrid')).gridTemplateColumns || '').split(' ').filter(Boolean).length || 1;
      var next = -1;
      if (e.key === 'ArrowRight') next = i + 1;
      else if (e.key === 'ArrowLeft') next = i - 1;
      else if (e.key === 'ArrowDown') next = i + cols;
      else if (e.key === 'ArrowUp') next = i - cols;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tiles.length - 1;
      else return;
      e.preventDefault();
      if (next < 0 || next >= tiles.length) return;
      focusPickerTile(tiles[next]);
    });
    $('pickerBtn').addEventListener('click', openPicker);
    $('pickerClose').addEventListener('click', closePicker);
    $('pickerBackdrop').addEventListener('click', closePicker);
    $('pickerPrev').addEventListener('click', function () { previousBackground(); });
    $('pickerNext').addEventListener('click', function () { nextBackground(); });
    $('pickerSave').addEventListener('click', function () {
      // The grid stays as it was opened; the message says who rotates now.
      $('pickerStatus').textContent = saveCurrentWallpaper();
      refreshPickerSelection();
    });
    $('pickerHidden').addEventListener('click', function () {
      pickerShowHidden = !pickerShowHidden;
      renderPicker();
      $('pickerStatus').textContent = pickerShowHidden
        ? 'Hidden wallpapers are shown — ↺ puts one back in rotation.'
        : 'Hidden wallpapers are not shown.';
      ($('pickerGrid').querySelector('.picker-tile') || $('pickerClose')).focus();
    });
    $('pickerSettings').addEventListener('click', function () {
      closePicker();
      settingsSection = 'wallpapers';
      openSettings();
    });

    // Search
    $('searchForm').addEventListener('submit', function (e) { e.preventDefault(); doSearch($('searchInput').value); });

    // Theme + settings
    $('themeBtn').addEventListener('click', function () { state.theme = state.theme === 'dark' ? 'light' : 'dark'; save(); applyTheme(); });
    // The drawer is a dialog: four sections, focus stays inside it, and it
    // hands focus back to the gear when it closes.
    var drawerEl = $('settingsDrawer');
    var settingsSection = 'appearance';
    function showSettingsSection(name, focusTab) {
      settingsSection = name;
      Array.prototype.forEach.call(drawerEl.querySelectorAll('.drawer-tab'), function (tab) {
        var on = tab.getAttribute('data-panel') === name;
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
        tab.tabIndex = on ? 0 : -1;
        tab.classList.toggle('active', on);
        if (on && focusTab) tab.focus();
      });
      Array.prototype.forEach.call(drawerEl.querySelectorAll('.drawer-panel'), function (panel) {
        panel.classList.toggle('hidden', panel.id !== 'panel-' + name);
      });
      $('drawerPanels').scrollTop = 0;
    }
    Array.prototype.forEach.call(drawerEl.querySelectorAll('.drawer-tab'), function (tab) {
      tab.addEventListener('click', function () { showSettingsSection(tab.getAttribute('data-panel')); });
      tab.addEventListener('keydown', function (e) {
        var tabs = Array.prototype.slice.call(drawerEl.querySelectorAll('.drawer-tab'));
        var i = tabs.indexOf(tab), next = -1;
        if (e.key === 'ArrowRight') next = i + 1;
        else if (e.key === 'ArrowLeft') next = i - 1;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next < 0) return;
        e.preventDefault();
        showSettingsSection(tabs[(next + tabs.length) % tabs.length].getAttribute('data-panel'), true);
      });
    });
    function openSettings() {
      drawerEl.classList.remove('hidden');
      $('scrim').classList.remove('hidden');
      lockBackground(true);
      showSettingsSection(settingsSection);
      drawerEl.focus();
    }
    function closeSettings() {
      if (drawerEl.classList.contains('hidden')) return;
      drawerEl.classList.add('hidden');
      $('scrim').classList.add('hidden');
      lockBackground(false);
      $('settingsBtn').focus();
    }
    // Keep Tab and Shift+Tab inside the open drawer.
    trapDialogFocus(drawerEl);
    $('settingsBtn').addEventListener('click', openSettings);
    $('closeSettings').addEventListener('click', closeSettings);
    $('scrim').addEventListener('click', closeSettings);

    // First run: name, city, theme, and — in the extension — the sites you
    // actually visit instead of eight shortcuts this build guessed. Skip (or
    // Esc, or the backdrop) marks it done so it does not return every tab.
    var setupEl = $('setupOverlay');
    var setupReturnFocus = null;
    function openSetup() {
      setupReturnFocus = document.activeElement;
      $('setupName').value = state.name || '';
      $('setupCity').value = '';
      $('setupCityStatus').textContent = (state.lat == null || state.lon == null)
        ? 'Search a city, or use my location.'
        : 'Currently ' + (state.place || 'your location') + '.';
      Array.prototype.forEach.call(setupEl.querySelectorAll('input[name="setupTheme"]'), function (r) {
        r.checked = (r.value === state.theme);
      });
      var seed = $('setupSeed');
      if (topSitesAvailable()) {
        seed.disabled = false;
        seed.checked = !(state.favorites || []).length;
        $('setupSeedNote').textContent = 'Uses the sites Chrome already lists as most visited. You can change them any time.';
      } else {
        seed.disabled = true; seed.checked = false;
        $('setupSeedNote').textContent = 'Most-visited sites are only available in the installed extension.';
      }
      setupEl.classList.remove('hidden');
      lockBackground(true);
      $('setupName').focus();
    }
    function closeSetup() {
      if (setupEl.classList.contains('hidden')) return;
      setupEl.classList.add('hidden');
      lockBackground(false);
      var back = setupReturnFocus;
      setupReturnFocus = null;
      if (back && document.contains(back) && back.offsetParent !== null) back.focus();
      else $('searchInput').focus();
    }
    function skipSetup() {
      state.onboarded = true;
      save();
      closeSetup();
    }
    function finishSetup() {
      state.onboarded = true;
      save();
      applyTheme(); // syncs the name + city status Settings shows
      clockStamp = '';
      tickClock();
      closeSetup();
      toast(state.name ? 'All set — hello, ' + state.name + '.' : 'All set.');
    }
    // The theme is previewed live; the name is applied on Start so a half-typed
    // name is never saved.
    Array.prototype.forEach.call(setupEl.querySelectorAll('input[name="setupTheme"]'), function (r) {
      r.addEventListener('change', function () {
        if (!r.checked) return;
        state.theme = r.value; save(); applyTheme();
      });
    });
    $('setupLocate').addEventListener('click', function () {
      if (!navigator.geolocation) { $('setupCityStatus').textContent = 'Geolocation is not available in this browser.'; return; }
      $('setupCityStatus').textContent = 'Waiting for your location…';
      navigator.geolocation.getCurrentPosition(function (pos) {
        state.lat = pos.coords.latitude; state.lon = pos.coords.longitude;
        state.place = 'Your location'; state.useLocation = true;
        save(); fetchWeather();
        $('setupCityStatus').textContent = 'Weather set to your location.';
      }, function () {
        $('setupCityStatus').textContent = 'Location was denied — type a city instead.';
      });
    });
    $('setupForm').addEventListener('submit', function (e) {
      e.preventDefault();
      state.name = $('setupName').value.trim().slice(0, 24);
      var afterCity = function () {
        var seed = $('setupSeed');
        if (seed && !seed.disabled && seed.checked) {
          seedFavoritesFromTopSites(function (ok, why) {
            if (!ok && why) toast(why, { ms: 7000 });
            finishSetup();
          });
        } else finishSetup();
      };
      var city = $('setupCity').value.trim();
      if (!city) { afterCity(); return; }
      $('setupDone').disabled = true;
      $('setupCityStatus').textContent = 'Looking up “' + city + '”…';
      findCity(city, function (err, hit) {
        $('setupDone').disabled = false;
        if (err) { $('setupCityStatus').textContent = err; return; }
        applyCity(hit);
        $('setupCityStatus').textContent = 'Weather set to ' + hit.place + '.';
        afterCity();
      });
    });
    $('setupSkip').addEventListener('click', skipSetup);
    $('setupBackdrop').addEventListener('click', skipSetup);
    trapDialogFocus(setupEl);
    $('themeSelect').addEventListener('change', function (e) { state.theme = e.target.value; save(); applyTheme(); });
    $('dimRange').addEventListener('input', function (e) {
      state.bgDim = clampNum(e.target.value, 0, 80);
      applyBackdrop(); saveSoon();
    });
    $('blurRange').addEventListener('input', function (e) {
      state.bgBlur = clampNum(e.target.value, 0, 24);
      applyBackdrop(); saveSoon();
    });
    $('timeFormatSelect').addEventListener('change', function (e) { state.timeFormat = e.target.value; save(); tickClock(); });
    $('tempUnitSelect').addEventListener('change', function (e) { state.tempUnit = e.target.value; save(); fetchWeather(); });
    $('nameInput').addEventListener('input', function (e) {
      state.name = e.target.value.slice(0, 24);
      clockStamp = '';
      tickClock();
      saveSoon();
    });
    $('cityApply').addEventListener('click', function () {
      var city = $('cityInput').value.trim();
      if (!city) { $('cityStatus').textContent = 'Type a city name first.'; return; }
      $('cityStatus').textContent = 'Looking up “' + city + '”…';
      findCity(city, function (err, hit) {
        if (err) { $('cityStatus').textContent = err; return; }
        applyCity(hit);
        $('cityStatus').textContent = 'Weather shows ' + hit.place + '.';
        $('cityInput').value = '';
      });
    });

    // Favorites form
    $('addFavBtn').addEventListener('click', function () { openFavForm(); });
    $('favCancel').addEventListener('click', closeFavForm);
    $('favForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var url = normaliseUrl($('favUrl').value);
      if (!url) { toast('Type a web address first — e.g. youtube.com'); return; }
      if (!/^https?:\/\/[^\s/]+/i.test(url)) { toast('That does not look like a web address.'); return; }
      var name = $('favName').value.trim();
      if (!name) { try { name = new URL(url).hostname.replace(/^www\./, ''); } catch (err) { name = url; } }
      name = name.slice(0, 24);
      var key = favKey(url);
      // The same site typed twice updates the existing tile instead of adding
      // a second one — the URL is the identity of a favorite.
      var duplicate = state.favorites.findIndex(function (f, i) {
        return i !== favEditing && favKey(f.url) === key;
      });
      if (favEditing >= 0 && favEditing < state.favorites.length) {
        // closeFavForm() resets favEditing, so the undo has to remember the
        // slot itself — otherwise it would write to favorites[-1].
        var editIndex = favEditing;
        var beforeEdit = clone(state.favorites[editIndex]);
        state.favorites[editIndex] = { name: name, url: url };
        save(); renderFavs(); closeFavForm();
        toast('Favorite updated.', {
          action: { label: 'Undo', run: function () {
            var slot = Math.min(editIndex, state.favorites.length);
            state.favorites[slot] = beforeEdit;
            save(); renderFavs();
          } }
        });
      } else if (duplicate >= 0) {
        var beforeName = state.favorites[duplicate].name;
        state.favorites[duplicate].name = name;
        save(); renderFavs(); closeFavForm();
        toast('Already in your favorites — the name was updated.', {
          action: { label: 'Undo', run: function () { state.favorites[duplicate].name = beforeName; save(); renderFavs(); } }
        });
      } else {
        state.favorites.push({ name: name, url: url });
        save(); renderFavs(); closeFavForm();
      }
    });

    // Tasks
    $('taskForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = $('taskInput').value.trim(); if (!v) return;
      state.tasks.push({ text: v, done: false });
      $('taskInput').value = ''; save(); renderTasks();
    });
    $('clearDone').addEventListener('click', function () {
      var done = state.tasks.filter(function (t) { return t.done; });
      if (!done.length) { toast('No completed tasks to clear.'); return; }
      var before = state.tasks.slice();
      state.tasks = state.tasks.filter(function (t) { return !t.done; });
      save(); renderTasks();
      toast('Cleared ' + done.length + ' completed task' + (done.length === 1 ? '' : 's') + '.', {
        action: { label: 'Undo', run: function () { state.tasks = before; save(); renderTasks(); } }
      });
    });

    // Notes
    $('notesArea').addEventListener('input', function () {
      var note = activeNote();
      if (!note) return;
      note.text = $('notesArea').value;
      $('noteCount').textContent = note.text.length + ' characters';
      refreshNoteLabel();
      saveNotesSoon();
    });
    $('clearNotes').addEventListener('click', function () {
      var note = activeNote();
      if (!note || !note.text) { toast('This note is already empty.'); return; }
      var prev = note.text;
      note.text = '';
      save(function (ok) { setNoteStatus(ok ? 'Saved' : 'Not saved', !ok); });
      renderNotes();
      toast('Note cleared.', {
        action: { label: 'Undo', run: function () {
          var now = activeNote();
          if (!now) return;
          now.text = prev;
          save(function (ok) { setNoteStatus(ok ? 'Saved' : 'Not saved', !ok); });
          renderNotes();
        } }
      });
    });

    // Weather
    $('weatherBtn').addEventListener('click', fetchWeather);
    $('useLocationBtn').addEventListener('click', function () {
      if (!navigator.geolocation) { toast('Geolocation is not available in this browser.'); return; }
      navigator.geolocation.getCurrentPosition(function (pos) {
        state.lat = pos.coords.latitude; state.lon = pos.coords.longitude; state.place = 'Your location'; state.useLocation = true;
        save(); fetchWeather(); renderCityStatus();
      }, function () {
        toast(state.place
          ? 'Location permission was denied — still showing ' + state.place + '.'
          : 'Location permission was denied — add a city in Settings → Appearance.');
      });
    });

    // Background: image URL + upload (video has its own section below)
    $('applyBgUrl').addEventListener('click', function () {
      var u = $('bgUrlInput').value.trim(); if (!u) return;
      state.background = backgroundFromUrl(normaliseUrl(u)); save(); applyBackground();
    });
    $('bgUpload').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0]; if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          // Compress to max 1600px wide JPEG so chrome.storage stays under quota.
          var scale = Math.min(1, 1600 / img.width);
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          state.background = { type: 'image', id: '', css: '', url: canvas.toDataURL('image/jpeg', 0.82) };
          save(); applyBackground();
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
    // Video background — upload OR link only. Never auto-picked from a site.
    $('applyBgVideoUrl').addEventListener('click', function () {
      var u = normaliseUrl($('bgVideoUrlInput').value); if (!u) return;
      if (!isVideoUrl(u)) { toast('That does not look like a video link — use a direct .mp4 or .webm link.'); return; }
      state.background = { type: 'videoUrl', id: '', css: '', url: u }; save(); applyBackground();
    });
    $('bgVideoUpload').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0]; if (!file) return;
      // A video upload is stored inside the dashboard blob as a data URL (about
      // a third bigger than the file), and every new tab reads that blob back,
      // so the cap is a balance: big enough for a short 4K loop, not so big that
      // a new tab has to load tens of MB. A video link skips all of it.
      var MAX_VIDEO_BYTES = 32 * 1024 * 1024;
      if (file.size > MAX_VIDEO_BYTES) {
        toast('That video is ' + (file.size / 1024 / 1024).toFixed(1) + ' MB — too big to save (limit 32 MB). Use a video link or a smaller file.', { ms: 8000 });
        e.target.value = '';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        state.background = { type: 'video', id: '', css: '', url: reader.result };
        save(); applyBackground();
      };
      reader.readAsDataURL(file);
    });
    $('resetBg').addEventListener('click', function () { state.background = { type: 'preset', id: PRESETS[0].id, css: PRESETS[0].css, url: '' }; $('bgUrlInput').value = ''; save(); applyBackground(); });

    // Auto-rotate backgrounds
    $('rotateEnabled').addEventListener('change', function (e) {
      state.rotateEnabled = e.target.checked;
      if (state.rotateEnabled && !(state.rotateUrls || []).length) {
        toast('Rotation is on, but your list is empty — paste 2 or more image links below and tap Save list.', { ms: 7000 });
      }
      save(); renderRotate(); renderSite();
    });
    $('rotateMode').addEventListener('change', function (e) { state.rotateMode = e.target.value; save(); renderRotate(); });
    $('saveRotate').addEventListener('click', function () {
      var list = $('rotateUrls').value.split('\n').map(function (u) { return normaliseUrl(u); }).filter(Boolean);
      // De-duplicate, keep order.
      list = list.filter(function (u, i) { return list.indexOf(u) === i; });
      state.rotateUrls = list;
      state.rotateIndex = 0;
      pruneHidden(); // a link you removed must not come back hidden later
      save(); renderRotate(); renderSite();
      prefetchList(); // download the list now, not when you open the next tab
      var hid = savedUrls().length - playableUrls().length;
      $('rotateCount').textContent = list.length
        ? 'Saved — ' + list.length + ' backgrounds' + (hid ? ' (' + hid + ' hidden)' : '') + '. Open a new tab to see the first one.'
        : 'No rotation list yet.';
    });
    $('saveCurrentBg').addEventListener('click', saveCurrentWallpaper);
    $('nextBgBtn').addEventListener('click', function () { nextBackground(); });
    $('clearRotate').addEventListener('click', function () {
      var prevList = (state.rotateUrls || []).slice();
      if (!prevList.length) { toast('Your wallpaper list is already empty.'); return; }
      var prevIndex = state.rotateIndex || 0;
      state.rotateUrls = []; state.rotateIndex = 0;
      save(); renderRotate(); renderSite(); refreshPickerSelection();
      toast('Wallpaper list cleared — ' + prevList.length + ' link' + (prevList.length === 1 ? '' : 's') + ' removed.', {
        action: { label: 'Undo', run: function () {
          state.rotateUrls = prevList; state.rotateIndex = prevIndex;
          save(); renderRotate(); renderSite(); refreshPickerSelection();
        } }
      });
    });

    // Auto-pick wallpapers from ONE site
    $('siteEnabled').addEventListener('change', function (e) {
      state.siteEnabled = e.target.checked;
      if (state.siteEnabled && !(state.siteImages || []).length) {
        if (state.siteUrl) {
          requestSiteAccess(state.siteUrl, function (granted) {
            if (granted) { fetchSiteImages(true); return; }
            $('siteStatus').textContent = 'GlassTab needs your permission to read ' + siteName(state.siteUrl) +
              '. Paste the link again and press Allow in the Chrome prompt.';
          });
        } else toast('Paste a site link first, then tap “Fetch wallpapers from this site”.');
      }
      save(); renderSite(); renderRotate();
    });
    $('fetchSiteBtn').addEventListener('click', function () {
      var u = normaliseUrl($('siteUrlInput').value);
      if (!u) { toast('Paste a gallery/category page link first — e.g. https://wallpapercave.com/gojo-4k-laptop-wallpapers'); return; }
      // Ask for the site's access first, while the click still counts as a user
      // gesture. Wallhaven and HDWallpapers never prompt: they are required.
      requestSiteAccess(u, function (granted) {
        if (!granted) {
          $('siteStatus').textContent = 'No access to ' + siteName(u) +
            ' — Chrome did not allow it, so that page cannot be read. Paste direct image links in your wallpapers list instead, or try a site that needs no permission (wallhaven.cc, hdwallpapers.in).';
          toast('GlassTab needs permission for that site to read its wallpapers.');
          return;
        }
        state.siteUrl = u; state.wallpaperQuery = ''; state.siteEnabled = true; save(); renderSite();
        fetchSiteImages(true, function (ok) { if (ok) { state.background = backgroundFromUrl(state.siteImages[0]); state.siteIndex = 1; save(); applyBackground(); } });
      });
    });
    // Keyword wallpapers: one word instead of a link.
    $('keywordFetchBtn').addEventListener('click', function () { searchWallpapers($('keywordInput').value); });
    $('keywordInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); searchWallpapers($('keywordInput').value); }
    });
    $('siteNextBtn').addEventListener('click', function () { nextBackground(); });
    $('siteRefreshBtn').addEventListener('click', function () {
      requestSiteAccess(state.siteUrl || $('siteUrlInput').value, function (granted) {
        if (!granted) {
          $('siteStatus').textContent = 'GlassTab needs your permission to read ' + siteName(state.siteUrl) +
            '. Paste the link again and press Allow in the Chrome prompt.';
          return;
        }
        fetchSiteImages(true);
      });
    });
    $('clearSiteBtn').addEventListener('click', function () {
      var prev = {
        siteEnabled: state.siteEnabled, siteUrl: state.siteUrl, wallpaperQuery: state.wallpaperQuery,
        siteImages: state.siteImages, siteIndex: state.siteIndex, siteFetchedAt: state.siteFetchedAt
      };
      var had = (state.siteImages || []).length;
      state.siteEnabled = false; state.siteUrl = ''; state.wallpaperQuery = ''; state.siteImages = []; state.siteIndex = 0; state.siteFetchedAt = 0;
      $('siteUrlInput').value = ''; $('keywordInput').value = '';
      save(); renderSite(); renderRotate(); refreshPickerSelection();
      toast(had ? 'Site gallery turned off — ' + had + ' wallpapers forgotten.' : 'Site gallery turned off.', {
        action: { label: 'Undo', run: function () {
          state.siteEnabled = prev.siteEnabled; state.siteUrl = prev.siteUrl; state.wallpaperQuery = prev.wallpaperQuery;
          state.siteImages = prev.siteImages; state.siteIndex = prev.siteIndex; state.siteFetchedAt = prev.siteFetchedAt;
          save(); renderSite(); renderRotate(); refreshPickerSelection();
        } }
      });
    });

    // Widget visibility toggles
    document.querySelectorAll('[data-toggle-widget]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var id = cb.dataset.toggleWidget;
        if (cb.checked) state.hidden = state.hidden.filter(function (x) { return x !== id; });
        else if (state.hidden.indexOf(id) === -1) state.hidden.push(id);
        save(); applyWidgets();
      });
    });

    // Reset all
    $('resetAll').addEventListener('click', function () {
      var before = JSON.parse(JSON.stringify(state));
      state = JSON.parse(JSON.stringify(DEFAULTS));
      lastBg = null; lastBgKey = ''; // a fresh history must not inherit the old one
      cacheClear(); clearReady();
      $('keywordInput').value = '';
      save(function (ok) { setNoteStatus(ok ? 'Saved' : 'Not saved', !ok); });
      renderEverything();
      toast('GlassTab reset on this device.', {
        action: { label: 'Undo reset', run: function () {
          state = before;
          lastBg = null; lastBgKey = '';
          save(function (ok) { setNoteStatus(ok ? 'Saved' : 'Not saved', !ok); });
          renderEverything();
          toast('Reset undone.');
        } },
        ms: 10000
      });
    });

    // Drag to rearrange widgets
    var dragEl = null;
    document.querySelectorAll('.widget').forEach(function (card) {
      // Only the ⠿ handle starts a drag. With the whole card draggable, typing
      // in Notes or ticking a task could pick the card up instead of selecting.
      card.draggable = false;
      card.addEventListener('mousedown', function (e) {
        card.draggable = !!(e.target.closest && e.target.closest('.drag'));
      });
      card.addEventListener('dragstart', function () { dragEl = card; card.classList.add('dragging'); });
      card.addEventListener('dragend', function () {
        card.draggable = false;
        card.classList.remove('dragging');
        state.widgets = Array.prototype.slice.call(document.querySelectorAll('.widget')).map(function (c) { return c.dataset.widget; });
        save();
      });
      card.addEventListener('dragover', function (e) { e.preventDefault(); });
      card.addEventListener('drop', function (e) {
        e.preventDefault();
        if (dragEl && dragEl !== card) {
          var container = $('widgets');
          var rect = card.getBoundingClientRect();
          var after = (e.clientY - rect.top) > rect.height / 2;
          if (after) container.insertBefore(dragEl, card.nextSibling); else container.insertBefore(dragEl, card);
        }
      });
    });

    // Focus timer
    $('focusStart').addEventListener('click', function () {
      if (focusTimer) {
        // Pause: keep the remaining seconds, drop the deadline, save both.
        state.focusLeft = focusRemaining();
        state.focusEndsAt = 0;
        save();
        stopFocusTick();
        renderFocus();
        $('focusStatus').textContent = 'Paused at ' + fmtFocus(state.focusLeft) + '.';
        return;
      }
      var left = focusRemaining();
      if (left <= 0) left = FOCUS_SECONDS;
      state.focusLeft = left;
      // A real deadline, not a tick counter: Chrome throttles timers in hidden
      // tabs, and the deadline is what lets the sprint survive a reload.
      state.focusEndsAt = Date.now() + left * 1000;
      save();
      startFocusTick();
      renderFocus();
      $('focusStatus').textContent = 'Focusing… no tabs, just this task.';
    });
    $('focusReset').addEventListener('click', function () {
      state.focusLeft = FOCUS_SECONDS;
      state.focusEndsAt = 0;
      save();
      stopFocusTick();
      renderFocus();
      $('focusStatus').textContent = 'Ready when you are.';
    });

    // A background tab must not keep the video wallpaper playing.
    watchVideoVisibility();

    // Layout: auto goes compact on a short screen, and follows a resized window.
    $('densitySelect').addEventListener('change', function (e) {
      state.density = e.target.value;
      save(); applyDensity();
    });
    window.addEventListener('resize', debounce(applyDensity, 150));

    // Wallpaper cadence: on every new tab, or once a day.
    $('rotateCadence').addEventListener('change', function (e) {
      state.rotateCadence = e.target.value;
      if (state.rotateCadence === 'day') state.rotateDay = todayStamp();
      save();
    });

    // Notes: add, switch, delete.
    $('noteSelect').addEventListener('change', function (e) {
      state.activeNoteId = e.target.value;
      save(); renderNotes();
      setNoteStatus('Saved', false);
    });
    $('noteNew').addEventListener('click', addNote);
    $('noteDelete').addEventListener('click', deleteNote);

    // Backup file: export downloads it, import reads it back.
    $('exportBackupBtn').addEventListener('click', exportBackup);
    $('importBackupBtn').addEventListener('click', function () { $('backupFile').click(); });
    $('backupFile').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = ''; // choosing the same file again must still work
      importBackup(file);
    });

    // Most-visited sites change as you browse; refresh when you come back.
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) renderRecent();
    });

    // Alt+Shift+T lands here with the task field ready.
    focusCapturedTask();

    // The first run asks instead of assuming: no favorites, no city yet.
    if (!state.onboarded) openSetup();
    // Every other new tab writes here too; follow them instead of clobbering.
    watchStorage();
  }

  load(function () {
  // Old builds kept the wallpapers in local storage; move them once, then show
  // the dashboard. The move does not block the first paint.
  migrateOldCache();
  init();
});
})();
