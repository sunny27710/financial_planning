import { createHash, randomBytes } from 'node:crypto';
import { isJson, readBody, send } from './http.js';

const INVITE_AGE = 7 * 24 * 60 * 60 * 1000;
const inviteDigest = (token) => createHash('sha256').update(token).digest('base64url');

export const householdId = (account) => account.householdId ?? account.id;
export const itemHouseholdId = (item) => item.householdId ?? item.ownerId;

export function configureHousehold(store, auth) {
  const { accounts, inventory } = store.db;

  return async function householdApi(req, res, url) {
    res.setHeader('Cache-Control', 'no-store');
    const account = auth.accountFor(req);
    if (!account) return send(res, 401, { error: 'Sign in to access your household.' });
    const isHead = householdId(account) === account.id;

    if (req.method === 'GET' && url.pathname === '/api/household') {
      const head = accounts.find((person) => person.id === householdId(account));
      const members = isHead
        ? accounts.filter((person) => person.householdId === account.id).map(({ email }) => email)
        : [];
      return send(res, 200, { isHead, headEmail: head.email, members });
    }
    if (req.method !== 'POST') return send(res, 404, { error: 'Not found.' });
    if (!auth.sameOrigin(req)) return send(res, 403, { error: 'Request origin is not allowed.' });

    if (url.pathname === '/api/household/invitations') {
      if (!isHead) return send(res, 403, { error: 'Only the head of household can invite members.' });
      const token = randomBytes(32).toString('base64url');
      const now = Date.now();
      const previous = store.db.householdInvitations;
      store.db.householdInvitations = [
        ...previous.filter((invite) => invite.expires > now),
        { digest: inviteDigest(token), householdId: account.id, expires: now + INVITE_AGE },
      ];
      try {
        store.flush();
      } catch (err) {
        store.db.householdInvitations = previous;
        console.error('Could not save household invitation:', err.message);
        return send(res, 500, { error: 'Could not create the invite. Try again.' });
      }
      return send(res, 201, { token });
    }

    if (url.pathname === '/api/household/join') {
      if (!isJson(req)) return send(res, 415, { error: 'Send the invite as JSON.' });
      const { token } = (await readBody(req, 8192)) ?? {};
      if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) {
        return send(res, 400, { error: 'This invite link is invalid.' });
      }

      const invitations = store.db.householdInvitations;
      const digest = inviteDigest(token);
      const index = invitations.findIndex((invite) => invite.digest === digest && invite.expires > Date.now());
      if (index < 0) return send(res, 404, { error: 'This invite has expired or already been used.' });
      const invite = invitations[index];
      const head = accounts.find((person) => person.id === invite.householdId);
      if (!head || householdId(head) !== head.id) {
        return send(res, 404, { error: 'This household is no longer available.' });
      }
      if (head === account || householdId(account) === head.id) {
        return send(res, 409, { error: 'You already belong to this household.' });
      }
      if (householdId(account) !== account.id ||
          inventory.some((item) => itemHouseholdId(item) === account.id) ||
          accounts.some((person) => person.householdId === account.id)) {
        return send(res, 409, { error: 'Use an account with no items or other members to join.' });
      }

      account.householdId = head.id;
      invitations.splice(index, 1);
      try {
        store.flush();
      } catch (err) {
        delete account.householdId;
        invitations.splice(index, 0, invite);
        console.error('Could not save household membership:', err.message);
        return send(res, 500, { error: 'Could not join the household. Try again.' });
      }
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: 'Not found.' });
  };
}
