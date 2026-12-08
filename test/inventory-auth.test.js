import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInventoryAuth } from '../src/inventory-auth.js';
import { Store } from '../src/store.js';

const password = 'an-example-password';
const email = 'owner@example.test';
const cookie = (response) => response.headers.get('set-cookie').split(';')[0];

function requestAt(origin) {
  return (route, { method = 'GET', session, body, requestOrigin = origin } = {}) => {
    const headers = { Origin: requestOrigin };
    if (session) headers.Cookie = session;
    if (body) headers['Content-Type'] = 'application/json';
    return fetch(origin + route, { method, headers, body: JSON.stringify(body), redirect: 'manual' });
  };
}

async function startApp(db, directory, t) {
  const server = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      APP_ORIGIN: '',
      APP_PASSWORD: 'portfolio-password',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      DB_FILE: db,
      DATA_PROVIDER: 'mock',
      PORTFOLIO_CSV: path.join(directory, 'absent.csv'),
      HOST: '127.0.0.1',
      PORT: '0',
    },
  });
  const exited = once(server, 'exit');
  async function stop() {
    server.kill();
    await exited;
  }
  t.after(stop);
  let output = '';
  let errors = '';
  server.stderr.on('data', (data) => { errors += data; });
  const origin = await new Promise((resolve, reject) => {
    server.stdout.on('data', (data) => {
      output += data;
      const ready = output.match(/running at (http:\/\/127\.0\.0\.1:\d+)/);
      if (ready) resolve(ready[1]);
    });
    exited.then(() => reject(new Error(`App exited before listening: ${errors}`)), reject);
  });
  return { request: requestAt(origin), stop };
}

test('email accounts persist and only their owners can list and delete inventory items', { timeout: 15000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inventory-auth-'));
  try {
    const db = path.join(dir, 'db.json');
    await fs.writeFile(db, JSON.stringify({ inventory: [{ id: 'legacy', name: 'Lamp', quantity: 1 }] }));
    const app = await startApp(db, dir, t);
    const { request } = app;

    assert.equal((await request('/inventory.html')).status, 200);
    assert.equal((await request('/api/state')).status, 401);
    assert.equal((await request('/api/inventory')).status, 401);
    assert.equal((await request('/api/auth/google')).status, 404);
    const register = (address, phrase = password) =>
      request('/api/auth/register', { method: 'POST', body: { email: address, password: phrase } });
    assert.equal((await register(email, 'short')).status, 400);
    const registration = await register(email);
    assert.equal(registration.status, 201);
    assert.match(registration.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
    const owner = cookie(registration);
    const { account } = await registration.json();
    assert.deepEqual(Object.keys(account).sort(), ['email', 'id']);
    assert.equal((await register(email.toUpperCase())).status, 409);
    const second = await register('other@example.test');
    assert.equal(second.status, 201);
    const other = cookie(second);

    assert.deepEqual(await (await request('/api/inventory', { session: owner })).json(), []);
    const item = {
      name: 'Desk', quantity: 1, location: 'Office', ownerId: 'ignored',
      createdAt: '2000-01-01T00:00:00.000Z', addedBy: 'other@example.test',
    };
    const add = (requestOrigin) => request('/api/inventory', {
      method: 'POST', body: item, session: owner, requestOrigin,
    });
    assert.equal((await add('https://other.example.test')).status, 403);
    const beforeSave = Date.now();
    const created = await add();
    assert.equal(created.status, 201);
    const saved = await created.json();
    assert.equal(saved.ownerId, account.id);
    assert.equal(saved.addedBy, account.email);
    const timestamp = new Date(saved.createdAt);
    assert.equal(saved.createdAt, timestamp.toISOString());
    assert.ok(timestamp.getTime() >= beforeSave && timestamp.getTime() <= Date.now());
    assert.deepEqual(await (await request('/api/inventory', { session: other })).json(), []);
    const route = `/api/inventory/${saved.id}`;
    assert.equal((await request(route, { method: 'DELETE', session: other })).status, 404);
    assert.equal((await request('/api/auth/logout', { method: 'POST', session: owner })).status, 200);
    assert.equal((await request('/api/inventory', { session: owner })).status, 401);

    const stored = await fs.readFile(db, 'utf8');
    assert.ok(!stored.includes(password));
    assert.ok(JSON.parse(stored).inventory.some((entry) => entry.id === 'legacy'));
    await app.stop();
    const restarted = await startApp(db, dir, t);
    try {
      const login = (phrase) => restarted.request('/api/auth/login', {
        method: 'POST', body: { email, password: phrase },
      });
      assert.equal((await login('wrong-password')).status, 401);
      const loggedIn = await login(password);
      assert.equal(loggedIn.status, 200);
      const session = cookie(loggedIn);
      assert.deepEqual(await (await restarted.request('/api/inventory', { session })).json(), [saved]);
      assert.equal((await restarted.request(route, { method: 'DELETE', session })).status, 200);
    } finally {
      await restarted.stop();
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Google callback verifies browser state, PKCE, nonce and identity', async (t) => {
  const store = new Store();
  store.db.accounts.push({ id: 'email-owner', email, salt: 'existing-email-account' });
  let options;
  let verified = true;
  let exchanges = 0;
  const google = {
    generateAuthUrl(params) {
      options = params;
      return 'https://accounts.google.com/o/oauth2/v2/auth';
    },
    async getToken({ code, codeVerifier }) {
      exchanges++;
      assert.equal(code, 'provider-code');
      assert.equal(options.code_challenge_method, 'S256');
      assert.equal(options.code_challenge, createHash('sha256').update(codeVerifier).digest('base64url'));
      return { tokens: { id_token: 'test-id-token' } };
    },
    async verifyIdToken(args) {
      assert.deepEqual(args, { idToken: 'test-id-token', audience: 'test-client' });
      return {
        getPayload: () => ({ sub: 'google-subject', nonce: options.nonce, email, email_verified: verified }),
      };
    },
  };
  const auth = createInventoryAuth(store, {
    origin: new URL('https://inventory.example.test'), google, googleClientId: 'test-client',
  });
  const server = http.createServer((req, res) => auth.handle(req, res, new URL(req.url, 'http://localhost')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const request = requestAt(`http://127.0.0.1:${server.address().port}`);
  const start = () => request('/api/auth/google');
  const callback = () => `/api/auth/google/callback?state=${options.state}&code=provider-code`;

  const first = await start();
  assert.equal(first.status, 303);
  assert.match(first.headers.get('set-cookie'), /^__Host-inventory-google=.*; Secure$/);
  const signedOut = await request(callback());
  assert.match(signedOut.headers.get('location'), /#google-error$/);
  assert.equal(exchanges, 0);

  const result = await request(callback(), { session: cookie(first) });
  assert.equal(result.headers.get('location'), '/inventory.html');
  const session = result.headers.get('set-cookie').match(/__Host-inventory-session=[^;]+/)[0];
  const readSession = await request('/api/auth/session', { session });
  const { account } = await readSession.json();
  assert.equal(account.email, email);
  assert.notEqual(account.id, 'email-owner');
  assert.match((await request(callback(), { session: cookie(first) })).headers.get('location'), /#google-error$/);
  assert.equal(exchanges, 1);

  const again = await start();
  await request(callback(), { session: cookie(again) });
  assert.equal(store.db.accounts.length, 2);

  verified = false;
  const unverified = await start();
  const rejected = await request(callback(), { session: cookie(unverified) });
  assert.match(rejected.headers.get('location'), /#google-error$/);
  assert.ok(!rejected.headers.get('set-cookie').includes('inventory-session'));
});
