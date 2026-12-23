/**
 * Tails From Home: website photos from a Google Drive folder
 *
 * Add this as a NEW file in Apps Script (name it Photos).
 * 1. Run setupPhotoFolder ONCE (Run button). Click Allow when Google asks about Drive.
 *    It makes a Drive folder "Tails From Home - Website Photos" and shows its link in the log.
 * 2. In Drive, share that folder with the family as Editors (so they can add photos).
 * 3. Anyone who drops a photo in the folder (or any folder inside it): it shows on the website, (the same first 12, in file-name order).
 *
 * Only the photo's Drive ID and a caption go to the website. Name a file "Luna.jpg" and the caption is "Luna".
 * Files named like camera numbers (IMG_1234.jpg) get no caption.
 */

const MAX_PHOTOS = 12;

function setupPhotoFolder() {
  const props = PropertiesService.getScriptProperties();
  let folder;
  const id = props.getProperty('PHOTO_FOLDER_ID');
  if (id) { try { folder = DriveApp.getFolderById(id); } catch (e) {} }
  if (!folder) folder = DriveApp.createFolder('Tails From Home - Website Photos');
  // "Anyone with the link can VIEW" is needed so the website can show the pictures.
  folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  props.setProperty('PHOTO_FOLDER_ID', folder.getId());
  Logger.log('Photo folder ready: ' + folder.getUrl());
}

function photoList_() {
  const id = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID');
  if (!id) return [];
  const cache = CacheService.getScriptCache();
  const hit = cache.get('photos-v3');
  if (hit) return pickRandom_(JSON.parse(hit));   // the Drive scan is saved for 5 minutes, but the pick is always the same set
  // Look in the main folder AND every folder inside it (one folder per client or pet is fine).
  const all = [];
  const todo = [DriveApp.getFolderById(id)];
  let folders = 0;
  while (todo.length && folders < 60 && all.length < 600) {
    const folder = todo.shift(); folders++;
    const subs = folder.getFolders();
    while (subs.hasNext()) { const s = subs.next(); if (!s.isTrashed()) todo.push(s); }
    const files = folder.getFiles();
    while (files.hasNext() && all.length < 600) {
      const f = files.next();
      if (f.isTrashed() || String(f.getMimeType()).indexOf('image/') !== 0) continue;
      const base = f.getName().replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const camera = /^(img|dsc|pxl|image|photo|screenshot|\d)/i.test(base);
      all.push({ id: f.getId(), name: f.getName(), caption: camera ? '' : base.slice(0, 40), review: String(f.getDescription() || '').slice(0, 300) });   // Drive "Description" = the owner's review
    }
  }
  cache.put('photos-v3', JSON.stringify(all), 300);   // 5 minutes, so the site stays fast
  return pickRandom_(all);
}

/** The same set every visit: the first MAX_PHOTOS photos in file-name order. To change the set, rename or add files. */
function pickRandom_(all) {   // (old name kept so nothing else breaks)
  return all.slice().sort((a, b) => (a.review ? 0 : 1) - (b.review ? 0 : 1) || String(a.name).localeCompare(String(b.name))).slice(0, MAX_PHOTOS);   // photos with a review come first
}

/** Family profiles (v2 site): one photo per person in the Drive folder "Tails From Home - Family".
 *  File name = the person's name (Mimi.jpg). The file's Description in Drive = the "about" text. */
const FAMILY_ORDER = ['mimi', 'grace', 'griffin', 'parker'];
function familyList_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('family4');
  if (hit) return JSON.parse(hit);
  const props = PropertiesService.getScriptProperties();
  let folder = null;
  const id = props.getProperty('FAMILY_FOLDER_ID');
  if (id) { try { folder = DriveApp.getFolderById(id); } catch (e) {} }
  if (!folder) {   // made the first time the site asks
    folder = DriveApp.createFolder('Tails From Home - Family');
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    props.setProperty('FAMILY_FOLDER_ID', folder.getId());
  }
  const people = [], files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (f.isTrashed() || String(f.getMimeType()).indexOf('image/') !== 0) continue;
    let name = f.getName().replace(/\.[^.]+$/, '').trim().slice(0, 30);
    const pet = name.toLowerCase().match(/ollie|benji/);   // "Ollie 2" or "Copy of Ollie" still counts
    if (pet) name = pet[0];
    const dog = ['ollie', 'benji'].indexOf(name.toLowerCase()) >= 0;
    if (!dog && FAMILY_ORDER.indexOf(name.toLowerCase()) < 0) continue;   // only the family shown on the site + our two dogs
    people.push({ dog: dog, id: f.getId(), name: name.charAt(0).toUpperCase() + name.slice(1).toLowerCase(), about: String(f.getDescription() || '').slice(0, 300) });
  }
  people.sort((a, b) => FAMILY_ORDER.indexOf(a.name.toLowerCase()) - FAMILY_ORDER.indexOf(b.name.toLowerCase()));
  cache.put('family4', JSON.stringify(people), 300);
  return people;
}


/** Drag-and-drop section photos (v2 site): Drive folder "Tails From Home - Section Photos" with folders
 *  "1 Top...", "2 About Us", "3 Services", "4 Booking". The newest photo in each folder shows in that spot. */
function sectionList_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('sections1');
  if (hit) return JSON.parse(hit);
  const out = {};
  const roots = DriveApp.getFoldersByName('Tails From Home - Section Photos');
  while (roots.hasNext()) {
    const root = roots.next();
    if (root.isTrashed()) continue;
    // "Anyone with the link can VIEW" is needed so the website can show the pictures.
    if (root.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) root.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    const subs = root.getFolders();
    while (subs.hasNext()) {
      const sub = subs.next(), slot = sub.getName().charAt(0), files = sub.getFiles();
      let best = null;
      while (files.hasNext()) {
        const f = files.next();
        if (f.isTrashed() || String(f.getMimeType()).indexOf('image/') !== 0) continue;
        if (!best || f.getLastUpdated() > best.getLastUpdated()) best = f;
      }
      if (best && '1234'.indexOf(slot) >= 0) out[slot] = best.getId();
    }
    break;
  }
  cache.put('sections1', JSON.stringify(out), 300);
  return out;
}
