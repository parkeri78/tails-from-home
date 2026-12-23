/**
 * Tails From Home: reviews from past clients (review.html)
 *
 * A review arrives as a few words. It is saved PRIVATELY in the Drive folder
 * "Tails From Home - Reviews to approve". Nothing shows on the website by itself.
 * The team gets an email with a "Post this review" button. It opens approve.html, where one of us adds
 * the pet photo and taps Post. The link holds a secret key, so only people with the email can post.
 * To say no: ignore the email.
 */

const MAX_WAITING_REVIEWS = 30;   // stops a stranger from filling up Drive

function review_(d) {
  const pet = noLinks_(d.pet).replace(/[^\p{L}\p{N} &',-]/gu, '').trim().slice(0, 60);
  const name = noLinks_(d.name).trim().slice(0, 30);
  const words = noLinks_(d.words).trim().slice(0, 250);
  if (d.ok !== true) return json_({ ok: false, error: 'no permission' });
  if (!pet || !name || !words) return json_({ ok: false, error: 'missing details' });

  const folder = reviewFolder_();
  let waiting = 0;
  const files = folder.getFiles();
  while (files.hasNext()) { if (files.next().getDescription()) waiting++; }
  if (waiting >= MAX_WAITING_REVIEWS) return json_({ ok: false, error: 'full' });

  const review = words + ' — ' + name;
  const file = folder.createFile(pet + '.txt', review);
  const key = Utilities.getUuid();
  file.setDescription(JSON.stringify({ key: key, pet: pet }));

  try {
    sendTeam_({
      to: NOTIFY_EMAILS || Session.getEffectiveUser().getEmail(),
      subject: 'New review to approve: ' + pet,
      body: [
        'Pet: ' + pet + '\nReview: ' + review,
        'Tap the button, add a photo of ' + pet + ', then tap Post. To say no, ignore this email.',
        'https://tailsfromhomecare.com/approve.html#id=' + file.getId() + '&k=' + key
      ].join('\n\n')
    });
  } catch (err) { console.error('review email: ' + err); }
  return json_({ ok: true });
}

/** approve.html: show a waiting review, or post it with the pet photo. The secret key in the email link is the password. */
function reviewAdmin_(d) {
  let file, info;
  try {
    file = DriveApp.getFileById(String(d.id || ''));
    info = JSON.parse(file.getDescription());
  } catch (e) { return json_({ ok: false, error: 'gone' }); }
  if (!info || !info.key || info.key !== d.key) return json_({ ok: false, error: 'gone' });
  const review = file.getBlob().getDataAsString();
  if (d.task !== 'post') return json_({ ok: true, pet: info.pet, review: review });

  const photo = String(d.photo || '');
  if (photo.indexOf('/9j/') !== 0 || photo.length > 3000000 || !/^[A-Za-z0-9+\/]+=*$/.test(photo)) return json_({ ok: false, error: 'bad photo' });
  const id = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID');
  if (!id) return json_({ ok: false, error: 'no folder' });
  // file name = the pet (becomes the caption), Description = the review (shows under the photo)
  const shown = DriveApp.getFolderById(id).createFile(Utilities.newBlob(Utilities.base64Decode(photo), 'image/jpeg', info.pet + '.jpg'));
  shown.setDescription(review);
  file.setDescription('');   // the link now stops working, so it can't post twice
  CacheService.getScriptCache().remove('photos-v3');
  return json_({ ok: true });
}

function reviewFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('REVIEW_FOLDER_ID');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const folder = DriveApp.createFolder('Tails From Home - Reviews to approve');
  props.setProperty('REVIEW_FOLDER_ID', folder.getId());
  return folder;
}
