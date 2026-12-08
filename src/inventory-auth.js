import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { isJson, readBody, send } from './http.js';

const SESSION_AGE = 7 * 24 * 60 * 60;
const GOOGLE_FLOW_AGE = 10 * 60;
const CALLBACK = '/api/auth/google/callback';
const INVENTORY = '/inventory.html';
const ATTEMPT_WINDOW = 60_000;
const deriveKey = promisify(scrypt);
const token = () => randomBytes(32).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest('base64url');
const loopback = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const publicAccount = ({ id, email }) => ({ id, email });

function cookieValue(req, name) {
  const entry = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry?.slice(name.length + 1);
}

function passwordKey(password, salt) {
  return deriveKey(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
}

export function configureInventoryAuth(store, env = process.env) {
  const { APP_ORIGIN, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = env;
  const origin = APP_ORIGIN ? new URL(APP_ORIGIN) : null;
  if (origin && (!['https:', 'http:'].includes(origin.protocol) ||
      (!loopback(origin) && origin.protocol !== 'https:') ||
      origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password)) {
    throw new Error('APP_ORIGIN must be an HTTPS origin, or an HTTP origin on localhost.');
  }
  if (origin && !loopback(origin) && !env.APP_PASSWORD) {
    throw new Error('Set APP_PASSWORD to protect the portfolio when using a public APP_ORIGIN.');
  }
  if ((GOOGLE_CLIENT_ID || GOOGLE_CLIENT_SECRET) && !(origin && GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET)) {
    throw new Error('Set APP_ORIGIN, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET together to enable Google sign-in.');
  }
  const google = GOOGLE_CLIENT_ID && new OAuth2Client({
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    redirectUri: origin.origin + CALLBACK,
  });
  return createInventoryAuth(store, { origin, google, googleClientId: GOOGLE_CLIENT_ID });
}

export function createInventoryAuth(store, { origin, google, googleClientId }) {
  const { accounts } = store.db;
  const sessions = new Map();
  const googleFlows = new Map();
  const attempts = new Map();
  const dummySalt = token();
  const dummyKey = randomBytes(32);
  let totalAttempts = 0;
  let windowStart = Date.now();
  const secure = origin?.protocol === 'https:';
  const sessionCookie = secure ? '__Host-inventory-session' : 'inventory-session';
  const flowCookie = secure ? '__Host-inventory-google' : 'inventory-google';

  setInterval(() => {
    const now = Date.now();
    for (const entries of [sessions, googleFlows]) {
      for (const [key, entry] of entries) {
        if (entry.expires <= now) entries.delete(key);
      }
    }
  }, ATTEMPT_WINDOW).unref();

  function expectedOrigin(req) {
    if (origin) return origin.origin;
    try {
      const local = new URL(`http://${req.headers.host}`);
      if (loopback(local)) return local.origin;
    } catch {
      return null;
    }
    return null;
  }

  function sameOrigin(req) {
    return Boolean(req.headers.origin) && req.headers.origin === expectedOrigin(req);
  }

  function limitAttempts(req, res) {
    const now = Date.now();
    if (now - windowStart >= ATTEMPT_WINDOW) {
      windowStart = now;
      attempts.clear();
      totalAttempts = 0;
    }
    const address = req.socket.remoteAddress;
    const count = attempts.get(address) || 0;
    if (count >= 20 || totalAttempts >= 120) {
      res.setHeader('Retry-After', String(Math.ceil((windowStart + ATTEMPT_WINDOW - now) / 1000)));
      send(res, 429, { error: 'Too many attempts. Wait a minute and try again.' });
      return false;
    }
    attempts.set(address, count + 1);
    totalAttempts++;
    return true;
  }

  function setCookie(res, name, value, age) {
    const cookie = `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
    res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), cookie]);
  }

  function accountFor(req) {
    const session = sessions.get(cookieValue(req, sessionCookie));
    if (session?.expires > Date.now()) return session.account;
    return null;
  }

  function signIn(req, res, account) {
    sessions.delete(cookieValue(req, sessionCookie));
    const value = token();
    sessions.set(value, { account, expires: Date.now() + SESSION_AGE * 1000 });
    setCookie(res, sessionCookie, value, SESSION_AGE);
  }

  function addAccount(fields) {
    const account = { id: randomUUID(), ...fields };
    accounts.push(account);
    try {
      store.flush();
    } catch (err) {
      accounts.pop();
      throw err;
    }
    return account;
  }

  async function emailAuth(req, res, register) {
    if (!isJson(req)) return send(res, 415, { error: 'Send credentials as JSON.' });
    if (!limitAttempts(req, res)) return;
    let body;
    try {
      body = await readBody(req, 8192);
    } catch {
      return send(res, 400, { error: 'Enter a valid email address and password.' });
    }
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = body?.password;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
        typeof password !== 'string' || password.length < 1 || password.length > 128) {
      return send(res, 400, { error: 'Enter a valid email address and password.' });
    }
    const findAccount = () => accounts.find((account) => account.salt && account.email === email);

    let account;
    if (register) {
      if (password.length < 12) return send(res, 400, { error: 'Use at least 12 characters for your password.' });
      const salt = token();
      const key = await passwordKey(password, salt);
      if (findAccount()) return send(res, 409, { error: 'An email account already exists. Sign in instead.' });
      account = addAccount({ email, salt, key: key.toString('base64url') });
    } else {
      account = findAccount();
      const key = await passwordKey(password, account?.salt || dummySalt);
      const stored = account ? Buffer.from(account.key, 'base64url') : dummyKey;
      if (!timingSafeEqual(key, stored) || !account) {
        return send(res, 401, { error: 'Email or password is incorrect.' });
      }
    }
    signIn(req, res, account);
    send(res, register ? 201 : 200, { account: publicAccount(account) });
  }

  function redirect(res, location) {
    res.writeHead(303, { Location: location });
    res.end();
  }

  function startGoogle(req, res) {
    if (!google) return send(res, 404, { error: 'Google sign-in is unavailable.' });
    if (!limitAttempts(req, res)) return;
    googleFlows.delete(cookieValue(req, flowCookie));
    const state = token();
    const nonce = token();
    const verifier = token();
    googleFlows.set(state, { nonce, verifier, expires: Date.now() + GOOGLE_FLOW_AGE * 1000 });
    setCookie(res, flowCookie, state, GOOGLE_FLOW_AGE);
    redirect(res, google.generateAuthUrl({
      scope: ['openid', 'email'],
      state,
      nonce,
      code_challenge: digest(verifier),
      code_challenge_method: CodeChallengeMethod.S256,
      prompt: 'select_account',
    }));
  }

  async function finishGoogle(req, res, url) {
    const failed = `${INVENTORY}#google-error`;
    const state = url.searchParams.get('state');
    const flow = googleFlows.get(state);
    if (!google || state !== cookieValue(req, flowCookie) || !flow || flow.expires <= Date.now()) {
      return redirect(res, failed);
    }
    googleFlows.delete(state);
    setCookie(res, flowCookie, '', 0);
    const code = url.searchParams.get('code');
    if (!code || url.searchParams.has('error')) return redirect(res, failed);

    try {
      const { tokens } = await google.getToken({ code, codeVerifier: flow.verifier });
      const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: googleClientId });
      const profile = ticket.getPayload();
      if (profile?.nonce !== flow.nonce || !profile.sub || !profile.email || profile.email_verified !== true) {
        return redirect(res, failed);
      }
      const email = profile.email.toLowerCase();
      const account = accounts.find((item) => item.googleId === profile.sub)
        || addAccount({ googleId: profile.sub, email });
      signIn(req, res, account);
      return redirect(res, INVENTORY);
    } catch {
      return redirect(res, failed);
    }
  }

  async function handle(req, res, url) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'GET') {
      if (url.pathname === '/api/auth/session') {
        const account = accountFor(req);
        return send(res, 200, { account: account && publicAccount(account), googleAvailable: Boolean(google) });
      }
      if (url.pathname === '/api/auth/google') return startGoogle(req, res);
      if (url.pathname === CALLBACK) return finishGoogle(req, res, url);
    }
    if (req.method === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, { error: 'Request origin is not allowed.' });
      if (['/api/auth/register', '/api/auth/login'].includes(url.pathname)) {
        try {
          return await emailAuth(req, res, url.pathname === '/api/auth/register');
        } catch (err) {
          console.error('Could not process email sign-in:', err.message);
          return send(res, 500, { error: 'Could not sign you in. Try again.' });
        }
      }
      if (url.pathname === '/api/auth/logout') {
        sessions.delete(cookieValue(req, sessionCookie));
        setCookie(res, sessionCookie, '', 0);
        return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { error: 'Not found.' });
  }

  return { accountFor, handle, sameOrigin };
}
