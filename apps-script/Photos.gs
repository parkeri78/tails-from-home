/**
 * Tails From Home: website photos from a Google Drive folder
 *
 * Add this as a NEW file in Apps Script (name it Photos).
 * 1. Run setupPhotoFolder ONCE (Run button). Click Allow when Google asks about Drive.
 *    It makes a Drive folder "Tails From Home - Website Photos" and shows its link in the log.
 * 2. In Drive, share that folder with the family as Editors (so they can add photos).
 * 3. Anyone who drops a photo in the folder: it shows on the website (newest first).
 *
 * Only the photo's Drive ID and a caption go to the website. Name a file "Luna.jpg" and the caption is "Luna".
 * Files named like camera numbers (IMG_1234.jpg) get no caption.
 */

const MAX_PHOTOS = 24;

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
  const hit = cache.get('photos');
  if (hit) return JSON.parse(hit);
  const out = [];
  const files = DriveApp.getFolderById(id).getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (String(f.getMimeType()).indexOf('image/') !== 0) continue;
    const base = f.getName().replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    const camera = /^(img|dsc|pxl|image|photo|screenshot|\d)/i.test(base);
    out.push({ id: f.getId(), caption: camera ? '' : base.slice(0, 40), t: f.getDateCreated().getTime() });
  }
  out.sort((a, b) => b.t - a.t);
  const list = out.slice(0, MAX_PHOTOS).map(p => ({ id: p.id, caption: p.caption }));
  cache.put('photos', JSON.stringify(list), 300);   // 5 minutes, so the site stays fast
  return list;
}
