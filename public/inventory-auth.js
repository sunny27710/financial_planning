import { loadInventory } from './inventory.js';
import { loadHousehold, showPendingInvite } from './inventory-household.js';

const byId = (id) => document.getElementById(id);
const form = byId('authForm');
const password = form.elements.password;
const authError = byId('authError');
const authSubmit = byId('authSubmit');
const authMode = byId('authMode');
let register = false;

function showInventory(account) {
  form.reset();
  byId('accountEmail').textContent = account.email;
  byId('accountPage').hidden = true;
  byId('inventoryAccount').hidden = false;
  if (showPendingInvite(account)) return;
  byId('inventoryPage').hidden = false;
  loadInventory();
  loadHousehold();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadHousehold();
  });
  byId('inventoryTitle').focus();
}

authMode.addEventListener('click', () => {
  register = !register;
  const action = register ? 'Create account' : 'Sign in';
  const title = byId('authTitle');
  title.textContent = action;
  byId('authDescription').textContent = register
    ? 'Create an account to start saving your household items.'
    : 'Sign in to view and manage your saved items.';
  authSubmit.textContent = action;
  byId('authQuestion').textContent = register ? 'Already have an account?' : 'New here?';
  authMode.textContent = register ? 'Sign in' : 'Create an account';
  password.autocomplete = register ? 'new-password' : 'current-password';
  password.minLength = register ? 12 : 1;
  password.value = '';
  byId('passwordHint').hidden = !register;
  authError.textContent = '';
  title.focus();
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (authSubmit.disabled) return;
  authSubmit.disabled = authMode.disabled = true;
  authError.textContent = '';
  try {
    const response = await fetch(register ? '/api/auth/register' : '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const result = await response.json();
    if (!response.ok) {
      authError.textContent = result.error;
      return;
    }
    showInventory(result.account);
  } catch {
    authError.textContent = 'Could not connect. Try again.';
  } finally {
    authSubmit.disabled = authMode.disabled = false;
  }
});

byId('signOut').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const error = byId('signOutError');
  button.disabled = true;
  error.textContent = '';
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok) throw new Error();
    location.replace('/inventory.html');
  } catch {
    error.textContent = 'Could not sign out. Try again.';
    button.disabled = false;
  }
});

window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});

async function loadSession() {
  const sessionStatus = byId('sessionStatus');
  try {
    const response = await fetch('/api/auth/session');
    if (!response.ok) throw new Error();
    const { account, googleAvailable } = await response.json();
    if (account) {
      showInventory(account);
    } else {
      byId('googleSignIn').hidden = byId('emailDivider').hidden = !googleAvailable;
      byId('googleUnavailable').hidden = googleAvailable;
      byId('authCard').hidden = false;
    }
    sessionStatus.hidden = true;
    if (location.hash === '#google-error') {
      authError.textContent = 'Google sign-in did not finish. Try again.';
      history.replaceState(null, '', location.pathname);
    }
  } catch {
    sessionStatus.textContent = 'Could not check your session. Reload the page to try again.';
  }
}

loadSession();
