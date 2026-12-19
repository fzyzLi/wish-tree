const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { isIP } = require('node:net');
const { execFile } = require('node:child_process');
const { randomBytes, scrypt, createHash, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const { gunzipSync, gzipSync } = require('node:zlib');

const data = process.env.WISH_DATA || path.join(__dirname, 'data');
fs.mkdirSync(data, { recursive: true });
const databasePath = path.join(data, 'wishes.sqlite');
const migration = process.env.WISH_MIGRATION_SEED;
if (migration && !fs.existsSync(databasePath)) {
  const seed = gunzipSync(Buffer.from(migration, 'base64'), { maxOutputLength: 64 * 1024 * 1024 });
  if (seed.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') {
    throw new Error('Invalid migration database.');
  }
  const temporary = databasePath + '.' + randomBytes(8).toString('hex') + '.migration';
  fs.writeFileSync(temporary, seed, { flag: 'wx', mode: 0o600 });
  try {
    fs.linkSync(temporary, databasePath);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    fs.unlinkSync(temporary);
  }
}
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, password TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id), title TEXT NOT NULL,
    intro TEXT NOT NULL, theme TEXT NOT NULL, accent TEXT NOT NULL, background TEXT NOT NULL,
    image BLOB, image_type TEXT, opens INTEGER NOT NULL, created INTEGER NOT NULL,
    image_version TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS wishes (
    id INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), user INTEGER NOT NULL REFERENCES users(id),
    nickname TEXT NOT NULL, avatar INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(room, user)
  );
  CREATE INDEX IF NOT EXISTS rooms_by_owner ON rooms(owner, created DESC);
  CREATE INDEX IF NOT EXISTS wishes_by_user ON wishes(user, id DESC);
  CREATE TABLE IF NOT EXISTS guest_wishes (
    id INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id), guest TEXT NOT NULL,
    nickname TEXT NOT NULL, avatar INTEGER NOT NULL, body TEXT NOT NULL, UNIQUE(room, guest)
  );
`);
db.exec(`
  CREATE INDEX IF NOT EXISTS guest_wishes_by_room ON guest_wishes(room, id);
`);
if (!db.prepare('PRAGMA table_info(rooms)').all().some(column => column.name === 'image_version')) {
  db.exec("ALTER TABLE rooms ADD COLUMN image_version TEXT NOT NULL DEFAULT ''");
}

const run = promisify(scrypt);
const digest = value => createHash('sha256').update(value).digest('hex');
const id = () => randomBytes(16).toString('hex');
const secureCookie = process.env.WISH_SECURE_COOKIE === '1' ? '; Secure' : '';
const cloudflare = process.env.WISH_CLOUDFLARE === '1' || process.env.WISH_PROXY === '1';
const sessionTime = 30 * 24 * 60 * 60 * 1000;
const maxBody = 3 * 1024 * 1024;
const themes = ['tree', 'gift', 'stars', 'mail', 'custom'];
const attempts = new Map();
const assets = new Map([
  ['/app.js', ['text/javascript; charset=utf-8', 600]],
  ['/art.js', ['text/javascript; charset=utf-8', 600]],
  ['/style.css', ['text/css; charset=utf-8', 600]],
  ['/favicon.svg', ['image/svg+xml', 86400]],
  ['/share.jpg', ['image/jpeg', 86400]]
]);
const indexTemplate = fs.readFileSync(path.join(__dirname, 'site', 'index.html'), 'utf8');
const staticFiles = new Map([...assets].map(([url, [type, maxAge]]) => {
  const file = path.join(__dirname, 'site', url.slice(1));
  const body = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
  const compressible = /^(text\/|image\/svg)/.test(type);
  const compressed = compressible && body.length > 512 ? gzipSync(body, { level: 9 }) : null;
  return [url, [type, body, maxAge, compressed]];
}));

const buildId = createHash('sha1')
  .update(staticFiles.get('/app.js')[1])
  .update(staticFiles.get('/style.css')[1])
  .digest('hex')
  .slice(0, 8);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function send(res, status, type, content, maxAge = 0) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store'
  });
  res.end(res.headOnly ? undefined : content);
}

function json(res, status, value) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function isSecure(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' || Boolean(req.socket.encrypted);
}

function publicOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const scheme = proto === 'https' || proto === 'http' ? proto : (req.socket.encrypted ? 'https' : 'http');
  const forwarded = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const host = /^[a-z0-9.\-:[\]]{1,253}$/i.test(forwarded) ? forwarded : 'localhost';
  return scheme + '://' + host;
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function renderIndex(req, room) {
  const origin = publicOrigin(req);
  const ogTitle = room ? room.title : '冬日心愿 · 定时祝福';
  const pageTitle = room ? room.title + ' · 冬日心愿' : '冬日心愿 · 定时祝福';
  const description = room
    ? (room.intro || '把想说的话挂起来，等到那一天，我再一颗一颗拆开。')
    : '选一个主题，设好开放时间，把祝福挂起来。等到那一天，一起拆开。';
  const url = room ? `${origin}/r/${room.id}` : `${origin}/`;
  const image = room && room.image_type
    ? `${origin}/media/${room.id}?v=${encodeURIComponent(room.image_version)}`
    : `${origin}/share.jpg`;
  const meta = [
    ['description', description],
    ['og:site_name', '冬日心愿'],
    ['og:type', 'website'],
    ['og:title', ogTitle],
    ['og:description', description],
    ['og:url', url],
    ['og:image', image],
    ['og:locale', 'zh_CN'],
    ['twitter:card', 'summary_large_image'],
    ['twitter:title', ogTitle],
    ['twitter:description', description],
    ['twitter:image', image]
  ].map(([name, content]) => {
    const key = name.startsWith('og:') ? 'property' : 'name';
    return `<meta ${key}="${escapeHtml(name)}" content="${escapeHtml(content)}">`;
  }).join('\n  ');
  return indexTemplate
    .replace('{{TITLE}}', escapeHtml(pageTitle))
    .replace('<!--seo-->', meta)
    // 静态资源带版本号：改完脚本重启后，手机上缓存的旧 app.js 会立刻失效
    .replace('/style.css', '/style.css?v=' + buildId)
    .replace('/app.js', '/app.js?v=' + buildId);
}

function session(req, res, token, age) {
  const secure = secureCookie || isSecure(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `wish_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`);
}

function getSession(req) {
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (bearer) return digest(bearer[1]);
  const token = /(?:^|;\s*)wish_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return token ? digest(token[1]) : '';
}

function guestToken(req, roomId) {
  return new RegExp('(?:^|;\\s*)wish_guest_' + roomId + '=([a-f0-9]{64})(?:;|$)')
    .exec(req.headers.cookie || '')?.[1] || '';
}

function requireUser(user) {
  if (!user) fail(401, '请先登录。');
  return user;
}

function clientAddress(req) {
  if (cloudflare) {
    const edge = String(req.headers['cf-connecting-ip'] || '').trim();
    if (isIP(edge)) return edge;
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (isIP(forwarded)) return forwarded;
  }
  return req.socket.remoteAddress;
}

function rateLimit(req, action, limit, window) {
  const key = `${action}:${clientAddress(req)}`;
  const now = Date.now();
  const entry = attempts.get(key) || { count: 0, until: 0 };
  if (entry.until <= now) {
    entry.count = 0;
    entry.until = now + window;
  }
  if (entry.count >= limit) fail(429, '操作过于频繁，请稍后再试。');
  entry.count++;
  attempts.set(key, entry);
}

setInterval(() => {
  for (const [key, entry] of attempts) {
    if (entry.until <= Date.now()) attempts.delete(key);
  }
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
}, 60_000).unref();

async function readBody(req) {
  if (req.headers['x-wish-request'] !== '1' ||
      (req.headers['content-type'] || '').split(';')[0] !== 'application/json') {
    fail(415, '请求格式有误。');
  }
  if (Number(req.headers['content-length']) > maxBody) fail(413, '文件过大。');
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBody) {
      req.resume();
      fail(413, '文件过大。');
    }
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail(400, '请求格式有误。');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(400, '请求格式有误。');
  return value;
}

function field(value, min, max, label) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if ([...trimmed].length < min || [...trimmed].length > max) {
    fail(400, min ? `${label}须为 ${min}–${max} 个字符。` : `${label}最多 ${max} 个字符。`);
  }
  return trimmed;
}

async function authenticate(req, res, action) {
  rateLimit(req, action, action === 'register' ? 25 : 80, 15 * 60_000);
  const body = await readBody(req);
  const name = field(body.name, 3, 24, '账号').normalize('NFKC').toLowerCase();
  if (!/^[\p{L}\p{N}_-]{3,24}$/u.test(name)) fail(400, '账号可以包含文字、数字、下划线或连字符。');
  const password = body.password;
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    fail(400, '密码须为 8–128 个字符。');
  }
  let user = db.prepare('SELECT * FROM users WHERE name = ?').get(name);
  if (action === 'register') {
    const salt = id();
    const key = await run(password, salt, 64);
    const result = db.prepare('INSERT OR IGNORE INTO users(name, password) VALUES (?, ?)')
      .run(name, `${salt}:${key.toString('hex')}`);
    if (!result.changes) fail(409, '该账号已被使用。');
    user = { id: Number(result.lastInsertRowid), name };
  } else {
    const [salt, hash] = user ? user.password.split(':') : ['0'.repeat(32), '0'.repeat(128)];
    const key = await run(password, salt, 64);
    if (!timingSafeEqual(key, Buffer.from(hash, 'hex')) || !user) fail(401, '账号或密码有误。');
  }
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE token = ?').run(getSession(req));
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), user.id, Date.now() + sessionTime);
  if (req.headers['x-wish-client'] === 'wechat') return json(res, 200, { name: user.name, token });
  session(req, res, token, sessionTime / 1000);
  return json(res, 200, { name: user.name });
}

function withWrite(write) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function getRoom(roomId) {
  const room = db.prepare(`
    SELECT id, owner, title, intro, theme, accent, background, image_type, image_version, opens
    FROM rooms WHERE id = ?
  `).get(roomId);
  if (!room) fail(404, '这个活动不存在。');
  return room;
}

function imageFrom(value) {
  const match = typeof value === 'string' && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) fail(400, '请选择 PNG、JPEG 或 WebP 图片。');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > 2 * 1024 * 1024) fail(413, '主图最大为 2 MB。');
  const signatures = {
    png: bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    jpeg: bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
    webp: bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  };
  if (!signatures[match[1]]) fail(400, '图片内容与格式不符。');
  return [bytes, 'image/' + match[1]];
}

function saveRoom(user, input, roomId) {
  const title = field(input.title, 1, 36, '标题');
  const intro = field(input.intro, 0, 150, '介绍');
  const { theme, accent, background, opens } = input;
  if (!themes.includes(theme) || !/^#[a-f\d]{6}$/i.test(accent) || !/^#[a-f\d]{6}$/i.test(background)) {
    fail(400, '请选择有效的样式。');
  }
  if (!Number.isSafeInteger(opens) || opens > 253402271999999 || opens < 0) fail(400, '请选择有效的开放时间。');
  const picture = input.image ? imageFrom(input.image) : null;
  return withWrite(() => {
    const now = Date.now();
    const old = roomId && getRoom(roomId);
    if (old && old.owner !== user.id) fail(403, '只有创建者可以修改活动。');
    if (old && old.opens <= now && old.opens !== opens) fail(409, '祝福已开放，开放时间已锁定。');
    if ((!old || old.opens !== opens) && opens <= now) fail(400, '开放时间须晚于当前时间。');
    if (theme === 'custom' && !picture && !(old && old.image_type && !input.removeImage)) {
      fail(400, '自定义主题需要上传一张主图。');
    }
    if (!old) {
      const newId = id();
      db.prepare('INSERT INTO rooms VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(newId, user.id, title, intro, theme, accent, background, ...(picture || [null, null]), opens, now, picture ? id() : '');
      return newId;
    }
    db.prepare('UPDATE rooms SET title=?, intro=?, theme=?, accent=?, background=?, opens=? WHERE id=?')
      .run(title, intro, theme, accent, background, opens, roomId);
    if (picture || input.removeImage) {
      db.prepare('UPDATE rooms SET image=?, image_type=?, image_version=? WHERE id=?')
        .run(...(picture || [null, null]), picture ? id() : '', roomId);
    }
    return roomId;
  });
}

function roomState(room, user, guest) {
  const now = Date.now();
  const owner = user?.id === room.owner;
  const opened = now >= room.opens;
  const { id, title, intro, theme, accent, background, opens } = room;
  const marks = db.prepare('SELECT id FROM wishes WHERE room = ? ORDER BY id').all(id).concat(
    db.prepare("SELECT 'g' || id AS id FROM guest_wishes WHERE room = ? ORDER BY id").all(id)
  );
  const state = {
    id, title, intro, theme, accent, background, opens, now, owner, opened, marks,
    image: room.image_type ? `/media/${id}?v=${room.image_version}` : ''
  };
  if (!owner && !opened) {
    state.mine = (user
      ? db.prepare('SELECT nickname, avatar, body FROM wishes WHERE room = ? AND user = ?').get(id, user.id)
      : guest && db.prepare('SELECT nickname, avatar, body FROM guest_wishes WHERE room = ? AND guest = ?')
        .get(id, digest(guest))) || null;
  }
  if (owner && opened) {
    state.wishes = db.prepare('SELECT id, nickname, avatar, body FROM wishes WHERE room = ? ORDER BY id').all(id).concat(
      db.prepare("SELECT 'g' || id AS id, nickname, avatar, body FROM guest_wishes WHERE room = ? ORDER BY id").all(id)
    );
  }
  return state;
}

async function route(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  res.headOnly = req.method === 'HEAD';
  const method = res.headOnly ? 'GET' : req.method;
  if (method === 'GET' && pathname === '/healthz') {
    return json(res, 200, { ok: true });
  }
  if (method === 'GET' && staticFiles.has(pathname)) {
    const [type, body, maxAge, compressed] = staticFiles.get(pathname);
    if (!body.length) fail(404, '找不到这个文件。');
    if (compressed && compressed.length < body.length &&
        /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Encoding': 'gzip',
        'Cache-Control': `public, max-age=${maxAge}`,
        'Vary': 'Accept-Encoding'
      });
      return res.end(res.headOnly ? undefined : compressed);
    }
    return send(res, 200, type, body, maxAge);
  }
  if (method === 'GET' && (pathname === '/' || /^\/r\/[a-f0-9]{32}$/.test(pathname))) {
    const roomId = pathname === '/' ? '' : pathname.slice(3);
    const room = roomId
      ? db.prepare('SELECT id, title, intro, image_type, image_version FROM rooms WHERE id = ?').get(roomId)
      : null;
    return send(res, 200, 'text/html; charset=utf-8', renderIndex(req, room));
  }
  const media = /^\/media\/([a-f0-9]{32})$/.exec(pathname);
  if (method === 'GET' && media) {
    const picture = db.prepare('SELECT image, image_type FROM rooms WHERE id = ?').get(media[1]);
    if (!picture?.image) fail(404, '找不到图片。');
    return send(res, 200, picture.image_type, picture.image);
  }
  const miniMedia = /^\/api\/rooms\/([a-f0-9]{32})\/image$/.exec(pathname);
  if (method === 'GET' && miniMedia) {
    const picture = db.prepare('SELECT image, image_type FROM rooms WHERE id = ?').get(miniMedia[1]);
    if (!picture?.image) fail(404, '找不到图片。');
    return json(res, 200, { type: picture.image_type, base64: Buffer.from(picture.image).toString('base64') });
  }
  const auth = /^\/api\/(login|register)$/.exec(pathname);
  if (method === 'POST' && auth) return authenticate(req, res, auth[1]);
  const sessionKey = getSession(req);
  const user = sessionKey && db.prepare(`
    SELECT users.id, users.name FROM users JOIN sessions ON users.id = sessions.user
    WHERE sessions.token = ? AND sessions.expires > ?
  `).get(sessionKey, Date.now());
  if (method === 'GET' && pathname === '/api/me') return json(res, 200, { name: user?.name || '' });
  if (method === 'POST' && pathname === '/api/logout') {
    await readBody(req);
    db.prepare('DELETE FROM sessions WHERE token = ?').run(sessionKey);
    session(req, res, '', 0);
    return json(res, 200, {});
  }
  if (pathname === '/api/rooms' && method === 'GET') {
    requireUser(user);
    const rooms = db.prepare('SELECT id, title, theme, opens FROM rooms WHERE owner = ? ORDER BY created DESC').all(user.id);
    const joined = db.prepare(`
      SELECT rooms.id, rooms.title, rooms.theme, rooms.opens
      FROM wishes JOIN rooms ON rooms.id = wishes.room
      WHERE wishes.user = ?
      ORDER BY wishes.id DESC
    `).all(user.id);
    return json(res, 200, { rooms, joined, now: Date.now() });
  }
  if (pathname === '/api/rooms' && method === 'POST') {
    requireUser(user);
    return json(res, 201, { id: saveRoom(user, await readBody(req)) });
  }
  const target = /^\/api\/rooms\/([a-f0-9]{32})(\/wish)?$/.exec(pathname);
  if (target) {
    const [, roomId, wish] = target;
    const guest = user ? '' : guestToken(req, roomId);
    if (!wish && method === 'GET') return json(res, 200, roomState(getRoom(roomId), user, guest));
    if (!wish && method === 'PUT') {
      requireUser(user);
      return json(res, 200, { id: saveRoom(user, await readBody(req), roomId) });
    }
    if (wish && method === 'PUT') {
      if (!user && req.headers['x-wish-client'] === 'wechat') requireUser(user);
      if (!user) rateLimit(req, 'guest-wish', 35, 10 * 60_000);
      const input = await readBody(req);
      const nickname = field(input.nickname, 1, 24, '昵称');
      const body = field(input.body, 1, 500, '祝福');
      const avatar = input.avatar;
      if (!Number.isInteger(avatar) || avatar < 0 || avatar > 7) fail(400, '请选择一个头像。');
      const token = user ? '' : guest || randomBytes(32).toString('hex');
      withWrite(() => {
        const room = getRoom(roomId);
        if (Date.now() >= room.opens) fail(409, '留言时间已截止。');
        if (user?.id === room.owner) fail(403, '创建者可以邀请朋友来留言。');
        if (user) {
          db.prepare(`
            INSERT INTO wishes(room, user, nickname, avatar, body) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(room, user) DO UPDATE SET nickname=excluded.nickname, avatar=excluded.avatar, body=excluded.body
          `).run(roomId, user.id, nickname, avatar, body);
        } else {
          db.prepare(`
            INSERT INTO guest_wishes(room, guest, nickname, avatar, body) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(room, guest) DO UPDATE SET nickname=excluded.nickname, avatar=excluded.avatar, body=excluded.body
          `).run(roomId, digest(token), nickname, avatar, body);
        }
      });
      if (token) res.setHeader('Set-Cookie', `wish_guest_${roomId}=${token}; Path=/api/rooms/${roomId}; HttpOnly; SameSite=Lax; Max-Age=${sessionTime / 1000}${secureCookie || isSecure(req) ? '; Secure' : ''}`);
      return json(res, 200, {});
    }
  }
  fail(404, '找不到这个页面。');
}

// 公网隧道（serveo/cloudflared）在弱网下往返可能超过 20 秒，超时过早会直接把连接掐断，
// 浏览器只能收到一个空响应。这里把请求窗口放宽，并让长连接活得更久。
const server = http.createServer({ requestTimeout: 120_000, headersTimeout: 30_000, keepAliveTimeout: 65_000 }, (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "form-action 'self'", "img-src 'self' data:", "style-src 'self' 'unsafe-inline'"
  ].join('; '));
  route(req, res).catch(error => {
    if (res.headersSent || res.destroyed) return;
    if (!error.status) console.error(error);
    json(res, error.status || 500, { error: error.status ? error.message : '服务器暂时无法处理请求。' });
  });
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error('This port is already in use. If Wish Tree is running, open http://127.0.0.1:' + (process.env.PORT || 8765));
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});

server.on('clientError', (error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
});

server.listen(Number(process.env.PORT || 8765), process.env.WISH_HOST || '127.0.0.1', () => {
  const address = `http://127.0.0.1:${server.address().port}`;
  console.log(`Wish Tree: ${address}`);
  if (process.env.WISH_PUBLIC_URL) console.log(`Public: ${process.env.WISH_PUBLIC_URL}`);
  if (process.platform === 'win32' && process.argv.includes('--open-browser')) {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', address], { windowsHide: true }, error => {
      if (error) console.log(`Open this address in your browser: ${address}`);
    });
  }
});
