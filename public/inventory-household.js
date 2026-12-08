const byId = (id) => document.getElementById(id);
const signInHint = byId('inviteSignIn');
const joinPage = byId('joinPage');
const joinButton = byId('joinHousehold');
const dismissButton = byId('dismissInvite');
const members = byId('householdMembers');
const role = byId('householdRole');
const invites = byId('householdInvites');
const createButton = byId('createInvite');
const inviteLink = byId('inviteLink');
const feedback = byId('inviteFeedback');
const inviteKey = 'household-invitation';

if (location.hash.startsWith('#invite=')) {
  sessionStorage.setItem(inviteKey, location.hash.slice('#invite='.length));
  history.replaceState(null, '', location.pathname);
}
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#invite=')) location.reload();
});
signInHint.hidden = !sessionStorage.getItem(inviteKey);

async function householdRequest(route, options) {
  const response = await fetch('/api/household' + route, options);
  if (response.status === 401) location.replace('/inventory.html');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function finishInvite() {
  sessionStorage.removeItem(inviteKey);
  location.replace('/inventory.html');
}

export function showPendingInvite(account) {
  if (!sessionStorage.getItem(inviteKey)) return false;
  byId('joinEmail').textContent = account.email;
  joinPage.hidden = false;
  byId('joinTitle').focus();
  return true;
}

joinButton.addEventListener('click', async () => {
  joinButton.disabled = dismissButton.disabled = true;
  const error = byId('joinError');
  error.textContent = '';
  try {
    await householdRequest('/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: sessionStorage.getItem(inviteKey) }),
    });
    finishInvite();
  } catch (err) {
    error.textContent = err instanceof TypeError ? 'Could not connect. Try again.' : err.message;
    joinButton.disabled = dismissButton.disabled = false;
  }
});
dismissButton.addEventListener('click', finishInvite);

export async function loadHousehold() {
  try {
    const household = await householdRequest('');
    role.textContent = household.isHead
      ? 'You are the head of this household.'
      : `Head of household: ${household.headEmail}`;
    invites.hidden = !household.isHead;
    members.replaceChildren(...household.members.map((email) => {
      const member = document.createElement('li');
      member.textContent = email;
      return member;
    }));
    members.hidden = household.members.length === 0;
  } catch {
    role.textContent = 'Could not load your household. Reload the page to try again.';
  }
}

createButton.addEventListener('click', async () => {
  createButton.disabled = true;
  feedback.textContent = '';
  try {
    const { token } = await householdRequest('/invitations', { method: 'POST' });
    inviteLink.value = `${location.origin}/inventory.html#invite=${token}`;
    byId('inviteLinkGroup').hidden = false;
    inviteLink.select();
    inviteLink.focus();
    feedback.textContent = 'Invite link created.';
  } catch (err) {
    feedback.textContent = err instanceof TypeError ? 'Could not connect. Try again.' : err.message;
  } finally {
    createButton.disabled = false;
  }
});

byId('copyInvite').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteLink.value);
    feedback.textContent = 'Invite link copied.';
  } catch {
    inviteLink.focus();
    inviteLink.select();
    feedback.textContent = 'Copy the selected link to share it.';
  }
});
