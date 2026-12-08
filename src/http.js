export function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export async function readBody(req, limit = 1e6) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw new Error('body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

export function isJson(req) {
  return req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json';
}
