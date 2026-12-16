/**
 * Tails From Home: spam check (Cloudflare Turnstile)
 *
 * The booking form sends a one-time "ticket". We ask Cloudflare if it is real before saving the booking.
 * The secret key lives in Project Settings > Script Properties as TURNSTILE_SECRET (never in this code).
 * No secret saved = the check is off, so bookings keep working.
 */
function humanOk_(token) {
  const secret = PropertiesService.getScriptProperties().getProperty('TURNSTILE_SECRET');
  if (!secret) return true;
  if (!token || String(token).length > 2048) return false;
  try {
    return askCloudflare_(secret, token).success === true;
  } catch (err) {   // Cloudflare unreachable: better to take the booking than lose a customer
    console.error('turnstile: ' + err);
    return true;
  }
}

function askCloudflare_(secret, token) {
  const res = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',
    { method: 'post', payload: { secret: secret.trim(), response: String(token) } });
  return JSON.parse(res.getContentText());
}

/** Run this ONCE in the editor (Run button) and click Allow. The log says if the secret is saved and correct. */
function turnstileSetup() {
  const secret = PropertiesService.getScriptProperties().getProperty('TURNSTILE_SECRET');
  const codes = askCloudflare_(secret || 'none', 'test')['error-codes'] || [];
  Logger.log(!secret ? 'TURNSTILE_SECRET is NOT saved yet.' : codes.indexOf('invalid-input-secret') >= 0 ? 'The secret is WRONG. Paste it again.' : 'Spam check is ready.');
}
