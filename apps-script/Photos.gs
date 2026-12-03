/**
 * Tails From Home: website photos from a Google Drive folder
 *
 * Add this as a NEW file in Apps Script (name it Photos).
 * 1. Run setupPhotoFolder ONCE (Run button). Click Allow when Google asks about Drive.
 *    It makes a Drive folder "Tails From Home - Website Photos" and shows its link in the log.
 * 2. In Drive, share that folder with the family as Editors (so they can add photos).
 * 3. Anyone who drops a photo in the folder (or any folder inside it): it shows on the website, in a mixed order.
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
  const hit = cache.get('photos-all');
  if (hit) return pickRandom_(JSON.parse(hit));   // the Drive scan is saved for 5 minutes, but the shuffle happens on EVERY visit
  // Look in the main folder AND every folder inside it (one folder per client or pet is fine).
  const all = [];
  const todo = [DriveApp.getFolderById(id)];
  let folders = 0;
  while (todo.length && folders < 60 && all.length < 600) {
    const folder = todo.shift(); folders++;
    const subs = folder.getFolders();
    while (subs.hasNext()) todo.push(subs.next());
    const files = folder.getFiles();
    while (files.hasNext() && all.length < 600) {
      const f = files.next();
      if (String(f.getMimeType()).indexOf('image/') !== 0) continue;
      const base = f.getName().replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const camera = /^(img|dsc|pxl|image|photo|screenshot|\d)/i.test(base);
      all.push({ id: f.getId(), caption: camera ? '' : base.slice(0, 40) });
    }
  }
  cache.put('photos-all', JSON.stringify(all), 300);   // 5 minutes, so the site stays fast
  return pickRandom_(all);
}

/** A fresh random mix of MAX_PHOTOS, so every pet gets a turn. */
function pickRandom_(all) {
  const list = all.slice();
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list.slice(0, MAX_PHOTOS);
}
