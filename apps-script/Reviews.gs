/**
 * Tails From Home: reviews from past clients (review.html)
 *
 * A review arrives as a few words (no photo: the family has photos from the stay). It is saved PRIVATELY
 * in the Drive folder "Tails From Home - Reviews to approve". Nothing shows on the website by itself.
 * To approve: upload our photo of the pet into "Tails From Home - Website Photos" (see Photos.gs),
 * name it after the pet, and paste the review into its Description.
 * To say no: do nothing.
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
  while (files.hasNext()) { files.next(); waiting++; }
  if (waiting >= MAX_WAITING_REVIEWS) return json_({ ok: false, error: 'full' });

  const review = words + ' — ' + name;
  const file = folder.createFile(pet + '.txt', review);

  try {
    sendTeam_({
      to: NOTIFY_EMAILS || Session.getEffectiveUser().getEmail(),
      subject: 'New review to approve: ' + pet,
      body: [
        'Pet: ' + pet,
        'Review (copy this):\n' + review,
        'To put it on the website: upload a photo of ' + pet + ' into "Tails From Home - Website Photos", name it after the pet, and paste the review into its Description. To say no, do nothing.',
        file.getUrl()
      ].join('\n\n')
    });
  } catch (err) { console.error('review email: ' + err); }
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
