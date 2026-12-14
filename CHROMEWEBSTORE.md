# Chrome Web Store Listing — GlassTab

> Last Updated: 2026-12-14

## Store Listing

**Extension Name** [REQUIRED]

GlassTab — New Tab Dashboard

<!-- Must match manifest.json "name". Max 75 characters. -->

**Short Description** [REQUIRED]

A glass new-tab dashboard: search, tasks, notes, weather, bookmarks and rotating wallpapers. Local-first and private.

<!-- 117 characters. Max 132. -->

**Detailed Description** [REQUIRED]

GlassTab turns your new tab into a quiet glass dashboard: the time and date, one search box, and the things you actually use every day.

What you get:
A search box that uses your own default search engine.
Favorites, tasks, notes, a weather card and your Chrome bookmark bar.
A wallpaper behind it all — choose a gradient, your own image, a video, or a gallery of wallpapers you pick from a wallpaper site.
A Rotate button that moves to the next wallpaper, and a Hide tab that leaves only the wallpaper on screen.
Dim and blur sliders, dark or light glass, and widgets you can drag into your own order or hide.

First time you open it, a short card asks your name, your city for the weather, and whether you want light or dark glass. It can also fill your Favorites with the sites you visit most. Nothing is saved until you press Start, and you can Skip.

How to use it:
Install, open a new tab, and answer the first-run card. Type in the search box to search or go straight to a URL. Use the top bar to pick a wallpaper, rotate it, open your wallpaper gallery or Settings. Right-click any page and choose "Add this page to GlassTab Favorites" to save it, or press Alt+Shift+T to open the dashboard with the task box ready. Settings → Data exports a backup file you keep, and imports it back.

Privacy:
Your tasks, notes, favorites and settings are stored in Chrome on this device. There is no account, no sync server and no analytics. Your city name is turned into coordinates and the weather is read from Open-Meteo; nothing else leaves your browser. Location is used only if you press "Use my location".

Feedback:
Found a wallpaper site that will not load, or something that looks wrong? Report it wherever this listing says to.

<!-- No implementation details: no API names, frameworks, or code patterns. -->

**Category** [REQUIRED]

Productivity

**Single Purpose** [REQUIRED]

Replaces the new tab page with a personal dashboard of small widgets over a rotatable wallpaper.

**Primary Language** [REQUIRED]

English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 | ✅ Ready | `../GlassTab-store-assets/01-dashboard.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 | ✅ Ready | `../GlassTab-store-assets/02-first-run.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 | ✅ Ready | `../GlassTab-store-assets/03-settings-appearance.png` |
| Screenshot 4 | 1280×800 | ✅ Ready | `../GlassTab-store-assets/04-wallpaper-picker.png` |
| Screenshot 5 | 1280×800 | ✅ Ready | `../GlassTab-store-assets/05-wallpaper-only.png` |
| Screenshot 6 (extra, optional) | 1280×800 | ✅ Ready | `../GlassTab-store-assets/06-light-dashboard.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 | ✅ Ready | `../GlassTab-store-assets/07-small-promo-tile-440x280.png` |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | |

### Screenshot Notes

Captured on 2026-12-14 from build 1.8.2 at exactly 1280×800 with sample content a new user can make in a minute (four favorites, three tasks, one note, the city Lahore for live weather). The files live in `Desktop/GlassTab-store-assets/`, beside the extension folder, so they never end up inside the submitted ZIP. Bookmarks and Recent are hidden in the shots: they read Chrome's own data, which a screenshot outside the store build cannot have.

1. `01-dashboard.png` — dark glass over a neon-city wallpaper: clock, date and greeting, search, Favorites (4 sites), Tasks (2 left), Notes, Weather (live, 11 °C, Lahore) and Focus. Every card sits inside one screen (the new fit layout).
2. `02-first-run.png` — the first-run card filled in: name, city, dark glass, and "Start Favorites with my most-visited sites" ticked, with Start and Skip visible.
3. `03-settings-appearance.png` — Settings → Appearance open beside the dashboard, Wallpaper dim at 35% and blur at 6 px applied, both sliders in view.
4. `04-wallpaper-picker.png` — the wallpaper picker: "Your saved list · 6 wallpapers", the current tile outlined with its ✕ Hide button, Previous / Next / Save current in the footer.
5. `05-wallpaper-only.png` — wallpaper-only mode, every piece of interface hidden.
6. `06-light-dashboard.png` — light glass theme with the same seven cards, weather loaded. The store accepts five screenshots, so choose either 5 or 6 for the last slot.

`07-small-promo-tile-440x280.png` is the small promo tile, not a screenshot crop: it is the dashboard's own look at exact tile size — the neon wallpaper behind a glass card, the ◐ brand and name, the gradient clock, the date and the line "new tab dashboard · local-first". Colours, radii and type sizes are taken from `styles.css`, and the wallpaper is an original image made for the listing.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Saves your tasks, notes, favorites, wallpaper history and settings in Chrome on this device so they are still there on the next new tab. |
| `activeTab` | permissions | The right-click "Add this page to GlassTab Favorites" item needs the address and title of the page you clicked. `activeTab` grants exactly that one page for that click; the broad `tabs` permission would read every tab and is not needed. |
| `unlimitedStorage` | permissions | Wallpapers you save or upload are kept on this device so the next new tab opens instantly instead of downloading again. Without this, Chrome's small default extension quota fills after a few images and saving stops. |
| `bookmarks` | permissions | The Bookmarks card lists your Chrome bookmark bar. It is read-only; GlassTab never creates, moves or deletes a bookmark. |
| `favicon` | permissions | Shows each favorite's real site icon from Chrome's local favicon cache. Without it the card would have to contact every site to fetch an icon, which would leak your favorite list to those sites. |
| `topSites` | permissions | The first-run card can fill Favorites from the sites you visit most, only when you tick that box. The list is read on this device and never uploaded. |
| `contextMenus` | permissions | Adds the "Add this page to GlassTab Favorites" item to the right-click menu on pages and links. |
| `search` | permissions | Runs the search box through Chrome's own default search engine. If the API is unavailable GlassTab falls back to a plain Google search URL; no other search service is contacted. |
| `commands` (manifest key, not a permission) | — | Declares the optional Alt+Shift+T shortcut, which only opens GlassTab's own page with the task field focused. A shortcut is not granted any extra access and can be changed or cleared at `chrome://extensions/shortcuts`. |
| `https://api.open-meteo.com/*` | host_permissions | Fetches the current temperature, condition, wind and humidity for the city you chose, from Open-Meteo's free weather API (no key, no account). |
| `https://geocoding-api.open-meteo.com/*` | host_permissions | Turns the city name you type into coordinates, once, so the weather can be fetched. Same provider as the weather API. |
| `https://wallhaven.cc/*` and `https://*.wallhaven.cc/*` | host_permissions | Required, because the keyword wallpaper search reads Wallhaven's public API before anyone pastes a link (also the wallpaper files of a pasted Wallhaven page). |
| `https://www.hdwallpapers.in/*` and `https://hdwallpapers.in/*` | host_permissions | Lets the keyword wallpaper search read HDWallpapers' server-rendered result pages and the wallpaper files on them. |
| `https://hdqwalls.com/*` and `https://*.hdqwalls.com/*` | optional_host_permissions | One of the wallpaper sites you can paste into Settings → Wallpaper site. Chrome asks for this site the first time you paste one of its links, and says no if you decline. |
| `https://pinterest.com/*` and `https://*.pinterest.com/*` | optional_host_permissions | Reads a Pinterest ideas page you paste into Settings → Wallpaper site, so its pins can rotate as wallpapers. Asked for on the paste. |
| `https://i.pinimg.com/*` and `https://*.pinimg.com/*` | optional_host_permissions | Downloads those Pinterest images so they can be resized and cached locally like every other wallpaper. Asked for with the Pinterest page. |
| `https://wallpapercave.com/*` and `https://*.wallpapercave.com/*` | optional_host_permissions | One of the wallpaper sites you can paste into Settings → Wallpaper site. Chrome asks for this site the first time you paste one of its links. |
| `https://4kwallpapers.com/*` and `https://*.4kwallpapers.com/*` | optional_host_permissions | One of the wallpaper sites you can paste into Settings → Wallpaper site. Chrome asks for this site the first time you paste one of its links. |
| `https://wallpaperaccess.com/*` and `https://*.wallpaperaccess.com/*` | optional_host_permissions | One of the wallpaper sites you can paste into Settings → Wallpaper site. Chrome asks for this site the first time you paste one of its links. |
| `https://wallpapers.com/*`, `https://*.wallpapers.com/*`, `https://www.wallpapers.com/*` | optional_host_permissions | One of the wallpaper sites you can paste into Settings → Wallpaper site. Chrome asks for this site the first time you paste one of its links. |

<!-- Every entry above is used by the code: SITE_HOSTS in js/newtab.js names the
     same wallpaper domains the manifest lists, and the wallpaper-site box only
     accepts those. No <all_urls>, no arbitrary-site access. The six paste-only
     sites are optional on purpose: a buyer who never pastes a link never grants
     them, and the keyword search does not need them (it uses Wallhaven and
     HDWallpapers, which stay in host_permissions). -->

## Privacy & Data Use

**Does the extension collect user data?** No — nothing is sent to the developer or any analytics service.

### Data Collection

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | No | No | — | No |
| Personal communications | No | No | — | No |
| Location | Yes, only if you set a city or press "Use my location" | Yes — city coordinates go to Open-Meteo (weather + city lookup) | Show weather for your city | No |
| Web history | No | No | The most-visited list is read locally for the first-run card and never sent | No |
| User activity | No | No | — | No |
| Website content | No | No | Wallpaper pages you paste are read locally to collect image links | No |

### Data Use Certification

- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]

https://itx-munawar.github.io/glasstab-privacy/

Published with GitHub Pages on 2026-12-14 and checked: it answers 200 and shows the whole policy. The page is generated from `../GlassTab-store-assets/privacy-policy.md`, and the generated page plus its builder live in the repository `Itx-Munawar/glasstab-privacy`. It states what stays in Chrome on the device, that the only off-device requests are Open-Meteo (weather + city lookup) and the wallpaper sites you paste or search, that bookmarks and the most-visited list are read locally only, and that no data is sold or shared.

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]

Munawar Hussain

<!-- This is the name buyers see on the listing. Change it here if you want a
     brand name instead (for example "Itx-Munawar"). -->

**Contact Email** [REQUIRED]

itsmemk117@gmail.com

<!-- Take from the Windows account's GitHub git config. It is shown publicly
     on the listing, and reviewers use it to reach you. -->

**Support URL / Email** [RECOMMENDED]

https://github.com/Itx-Munawar/glasstab-privacy/issues

<!-- The issue tracker of the repository that also hosts the privacy policy.
     It reaches the same address as the contact email. -->

**Homepage URL** [RECOMMENDED]

https://itx-munawar.github.io/glasstab-privacy/

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.8.2 | 2026-12-14 | Uploaded video wallpapers can be up to 32 MB (was 8 MB). A video link is still the lighter option, because an uploaded clip is stored inside the dashboard and read back on every new tab. Also: the dashboard is exactly one window tall at 1920×1080 with 100%, 125% or 150% scaling, so no card row sits below the fold; the weather card fits narrow windows; and wallpaper images moved from local storage (about 5 MB, which kept only one image) to IndexedDB, with a 480 px preview left in local storage for an instant first paint. The manifest description is now 106 characters. Only the weather API and the two keyword wallpaper sources (Wallhaven, HDWallpapers) are required host permissions now: the six sites that work only when you paste their link are optional, Chrome asks for one on the first paste, and a declined prompt shows a plain message instead of a failed fetch. And an update now says so: the first new tab after a version change shows one short note ("GlassTab updated to 1.8.2. Your tasks, notes and settings are unchanged.") and then forgets it. New icon set drawn at 16, 32, 48 and 128 px: the ◐ mark in white on the same pink-purple glass gradient as the dashboard, with a simpler two-tone mark at 16 px so it stays clear in the toolbar. The data repair moved to js/datashape.js and now has Node tests (9 cases: old blobs, broken values, mixed good and bad entries, and a blob from a newer build that must not be written down); they found one fix — a saved favorite with a `javascript:` link is now dropped instead of being turned into a dead https link. | Draft |
| 1.8.1 | 2026-12-04 | Pinterest ideas pages can be pasted into Settings → Wallpaper site; each pin is used once at its `/originals/` size and the sized copies are ignored. Wallpapers stay fitted with cover/center. | Draft |
| 1.8.0 | 2026-12-04 | Several notes with a switcher; focus timer survives a reload and reports a finished session; Recent sites card; backup export/import; search shortcuts; compact layout for laptop screens; once-a-day wallpaper; Alt+Shift+T quick capture; favorites can be edited and the same site is never added twice. | Draft |
| 1.7.0 | 2026-12-04 | First-run card (name, city, theme, optionally Favorites from most-visited sites); no more placeholder favorites or a guessed city; weather card says when no city is set; saved data is versioned and repaired on load; video wallpapers pause in background tabs; quick-add now works on ordinary pages and reports failures. | Draft |
| 1.6.0 | 2026-12-02 | Wallpaper picker with per-wallpaper hiding; undo instead of blocking dialogs; dim/blur sliders; instant wallpaper prefetch. | Draft |

## Review Notes

### Known Issues / Limitations

- Some wallpaper sites block automated page reads (WallpaperCave, 4KWallpapers, HDQwalls, WallpaperAccess, wallpapers.com answered 403 or JavaScript-only pages when tested). The keyword search therefore uses only Wallhaven and HDWallpapers; a pasted site that blocks reads shows an error message instead of failing silently.
- Wallpapers you save or upload are stored on the device and count against that device's disk, not against a server anywhere. "Reset all data" clears them.
- No accounts, no sync: a second computer starts with its own empty dashboard.
- The weather and wallpaper features need a network connection; everything else works offline.
- Alt+Shift+T is a suggestion: if another extension already owns it Chrome leaves it unassigned, and the user can pick another combination at `chrome://extensions/shortcuts`.
- The Recent sites card reads Chrome's own most-visited list on the device. It is empty until Chrome has some history, and it never leaves the browser.

### Rejection History

<!-- None yet. -->
