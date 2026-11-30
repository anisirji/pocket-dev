// The page a shared invitation link opens on the inviting computer. The invitation stays in the URL fragment, which no
// server receives. This page calls no API and sets nothing: joining happens in Pocket Dev on the recipient's computer.
import { decodeInvitation } from '/room-invite.js';

const $ = (id) => document.getElementById(id);
const payload = new URLSearchParams(location.hash.slice(1)).get('i') || '';
const invitation = decodeInvitation(payload);
// Admin listens on the main port plus one, 7778 by default.
const ADMIN = 'http://localhost:7778';

if (!invitation) $('broken').hidden = false;
else if (invitation.expiresAt !== null && invitation.expiresAt <= Date.now()) {
  $('expired').hidden = false;
  $('expiredText').textContent = `Ask ${invitation.name || 'the person who sent it'} for a new invitation. Each one lasts 10 minutes.`;
} else {
  const name = invitation.name || 'Someone';
  $('invite').hidden = false;
  $('avatar').textContent = [...name][0].toUpperCase();
  $('title').textContent = `${name} invited you`;
  $('lede').textContent = `Connect your computer to ${name}’s ${invitation.os ? `${invitation.os} computer` : 'computer'}.`;
  $('open').href = `${ADMIN}/#join=${payload}`;
  $('note').textContent = 'Opens Pocket Dev Admin on this computer (localhost:7778). On a phone, copy the link and paste it into Pocket Dev.';
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      $('copied').textContent = 'Invitation link copied.';
    } catch {
      const field = $('link');
      field.value = location.href; field.hidden = false; field.focus(); field.select();
      $('copied').textContent = 'Select and copy the link above.';
    }
  };
}
