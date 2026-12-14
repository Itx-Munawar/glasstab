// GlassTab — service worker: quick-add current page as a Favorite via the
// toolbar icon / context menu.
// It keeps NO state of its own: the favorites list in chrome.storage.local,
// written by the dashboard, is the only copy (a service worker is shut down
// after ~30s idle, so anything held in a variable would be lost).
chrome.runtime.onInstalled.addListener(function (details) {
  // Recreate from scratch so an update never leaves a duplicate-id error.
  chrome.contextMenus.removeAll(function () {
    chrome.contextMenus.create({
      id: 'glasstab-add-fav',
      title: 'Add this page to GlassTab Favorites',
      contexts: ['page', 'link']
    });
  });
  // An update is worth one short note on the next new tab, so the change is not
  // silent. A first install needs none: the first-run card already explains it.
  if (details && details.reason === 'update') {
    chrome.storage.local.set({
      updateNotice: { version: chrome.runtime.getManifest().version, at: Date.now() }
    });
  }
});

// Say something happened: a context-menu click gives no other feedback.
async function flashBadge(text, color) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: color || '#7c5cff' });
    await chrome.action.setBadgeText({ text: text });
    setTimeout(function () { chrome.action.setBadgeText({ text: '' }); }, 2000);
  } catch (e) { /* the badge is cosmetic — never fail the save over it */ }
}

chrome.contextMenus.onClicked.addListener(async function (info, tab) {
  if (info.menuItemId !== 'glasstab-add-fav') return;
  // info.pageUrl is readable because the click itself grants activeTab for
  // that tab; tab.url would be undefined without a permission. linkUrl covers
  // a right-click on a link.
  var url = info.linkUrl || info.pageUrl || (tab && tab.url) || '';
  var title = (tab && tab.title) || url;
  if (!/^https?:\/\//i.test(url)) { await flashBadge('?', '#b42318'); return; }
  try {
    var items = await chrome.storage.local.get('favorites');
    var favs = Array.isArray(items.favorites) ? items.favorites : [];
    // The same site with and without a trailing slash is one favorite.
    var key = url.replace(/\/+$/, '').toLowerCase();
    if (favs.some(function (f) {
      return ((f && f.url) || '').replace(/\/+$/, '').toLowerCase() === key;
    })) { await flashBadge('\u2022'); return; }
    favs.push({ name: (title || url).slice(0, 24), url: url });
    await chrome.storage.local.set({ favorites: favs });
    await flashBadge('\u2713');
  } catch (e) {
    await flashBadge('!', '#b42318');
  }
});

// Alt+Shift+T: open the dashboard with the task field ready, so a thought can
// be captured without leaving the page you are reading. The query is read by
// focusCapturedTask() in js/newtab.js.
chrome.commands.onCommand.addListener(function (command) {
  if (command !== 'quick-capture') return;
  chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') + '?capture=task' });
});

// Clicking the toolbar icon opens the dashboard. Chrome refuses to let an
// extension navigate to chrome://newtab, so open the extension's own page.
chrome.action.onClicked.addListener(function () {
  chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') });
});
