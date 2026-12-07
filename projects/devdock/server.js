import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(path.join(root, 'data'), { recursive: true });
const db = new DatabaseSync(process.env.DB_PATH || path.join(root, 'data/devdock.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, priority TEXT NOT NULL, type TEXT NOT NULL, project TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), text TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rules(user_id INTEGER PRIMARY KEY REFERENCES users(id), critical_review INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS focus(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), minutes INTEGER NOT NULL, created TEXT NOT NULL);`);
const statuses = ['backlog', 'progress', 'review', 'done'];
const priorities = ['low', 'medium', 'high', 'critical'];
const types = ['feature', 'bug', 'chore'];
const stamp = () => new Date().toISOString();
const addActivity = (id, text) => db.prepare('INSERT INTO activity(user_id,text,created) VALUES(?,?,?)').run(id, text, stamp());
const hash = password => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`; };
function verify(password, stored) { const [salt, key] = stored.split(':'); return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(key, 'hex')); }
function seed(user) {
  db.prepare('INSERT INTO rules(user_id) VALUES(?)').run(user);
  const samples = [
    ['Build command palette', 'Add keyboard-first navigation for projects and issues.', 'progress', 'high', 'feature', 'DevDock'],
    ['Fix session expiry handling', 'Show a clear sign-in screen when a session expires.', 'review', 'critical', 'bug', 'API Gateway'],
    ['Design empty states', 'Create useful empty states for new workspaces.', 'backlog', 'medium', 'feature', 'DevDock'],
    ['Add request validation', 'Validate payloads and return consistent errors.', 'done', 'high', 'chore', 'API Gateway'],
    ['Keyboard navigation audit', 'Check focus order and accessible labels.', 'backlog', 'low', 'chore', 'Design System'],
    ['Build reusable toast component', 'Provide accessible feedback after mutations.', 'progress', 'medium', 'feature', 'Design System'],
    ['Document API endpoints', 'Add request and response examples to the README.', 'done', 'medium', 'chore', 'API Gateway'],
    ['Add dark theme tokens', 'Define a consistent palette for the interface.', 'review', 'low', 'feature', 'Design System']
  ];
  const stmt = db.prepare('INSERT INTO tasks(user_id,title,description,status,priority,type,project,created,updated) VALUES(?,?,?,?,?,?,?,?,?)');
  for (const sample of samples) stmt.run(user, ...sample, stamp(), stamp());
  addActivity(user, 'Workspace created with sample issues. Edit or delete them to make it yours.');
}
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
function assert(condition, status, message) { if (!condition) throw new ApiError(status, message); }
function validateTask(body) {
  assert(typeof body.title === 'string' && body.title.trim().length > 0 && body.title.length <= 160, 400, 'Title must contain 1–160 characters.');
  assert(typeof body.description === 'string' && body.description.length <= 5000, 400, 'Description must be at most 5000 characters.');
  assert(statuses.includes(body.status) && priorities.includes(body.priority) && types.includes(body.type), 400, 'Invalid status, priority, or issue type.');
  assert(typeof body.project === 'string' && body.project.trim().length > 0 && body.project.length <= 60, 400, 'Project must contain 1–60 characters.');
  return { ...body, title: body.title.trim(), project: body.project.trim() };
}
async function body(req) {
  let text = ''; for await (const chunk of req) { text += chunk; assert(Buffer.byteLength(text) <= 20000, 413, 'Request too large.'); }
  try { return JSON.parse(text || '{}'); } catch { throw new ApiError(400, 'Invalid JSON.'); }
}
const attempts = new Map();
function rateLimit(req) {
  const key = req.socket.remoteAddress, now = Date.now();
  if (attempts.size > 1000) for (const [k,v] of attempts) if (v.reset < now) attempts.delete(k);
  const item = attempts.get(key) || { count: 0, reset: now + 60000 };
  if (item.reset < now) { item.count = 0; item.reset = now + 60000; }
  item.count++; attempts.set(key, item); assert(item.count <= 20, 429, 'Too many sign-in attempts. Try again in a minute.');
}
const files = { '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/style.css': ['style.css','text/css'], '/favicon.svg': ['favicon.svg','image/svg+xml'] };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const headers = { 'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'same-origin', 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'" };
  const send = (status, data, extra={}) => { res.writeHead(status, { ...headers, 'Content-Type':'application/json', 'Cache-Control':'no-store', ...extra }); res.end(JSON.stringify(data)); };
  try {
    if (!url.pathname.startsWith('/api/')) {
      const file = files[url.pathname]; assert(file && req.method === 'GET', 404, 'Not found.');
      res.writeHead(200, { ...headers, 'Content-Type':file[1] }); res.end(readFileSync(path.join(root,'public',file[0]))); return;
    }
    if (url.pathname === '/api/health' && req.method === 'GET') return send(200,{status:'ok'});
    // Mutating requests require JSON and reject cross-origin browser requests.
    if (['POST','PATCH','DELETE'].includes(req.method)) {
      assert(!req.headers.origin || req.headers.origin === `${process.env.COOKIE_SECURE === 'true' ? 'https' : 'http'}://${req.headers.host}`,403,'Cross-origin request rejected.');
      assert((req.headers['content-type'] || '').startsWith('application/json'),415,'Use application/json.');
    }
    if (['/api/auth/register','/api/auth/login'].includes(url.pathname) && req.method === 'POST') {
      rateLimit(req); const b = await body(req);
      assert(typeof b.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) && b.email.length <= 254,400,'Enter a valid email.');
      assert(typeof b.password === 'string' && b.password.length >= 8 && b.password.length <= 128,400,'Password must contain 8–128 characters.');
      const email = b.email.toLowerCase().trim(); let user;
      if (url.pathname.endsWith('register')) {
        assert(typeof b.name === 'string' && b.name.trim().length && b.name.length <= 60,400,'Enter your name (up to 60 characters).');
        assert(!db.prepare('SELECT id FROM users WHERE email=?').get(email),409,'This email is already registered.');
        db.exec('BEGIN');
        try { const result = db.prepare('INSERT INTO users(name,email,password) VALUES(?,?,?)').run(b.name.trim(),email,hash(b.password)); seed(Number(result.lastInsertRowid)); db.exec('COMMIT'); user = db.prepare('SELECT * FROM users WHERE id=?').get(result.lastInsertRowid); } catch(e) { db.exec('ROLLBACK'); throw e; }
      } else { user = db.prepare('SELECT * FROM users WHERE email=?').get(email); assert(user && verify(b.password,user.password),401,'Incorrect email or password.'); }
      db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
      const token = randomBytes(32).toString('hex'); db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token,user.id,Date.now()+7*86400000);
      return send(200,{id:user.id,name:user.name,email:user.email},{'Set-Cookie':`session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${process.env.COOKIE_SECURE==='true'?'; Secure':''}`});
    }
    const token = (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith('session='))?.slice(8);
    const user = db.prepare('SELECT u.id,u.name,u.email FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?').get(token || '',Date.now());
    assert(user,401,'Sign in to continue.');
    if(url.pathname === '/api/auth/me' && req.method === 'GET') return send(200,user);
    if(url.pathname === '/api/auth/logout' && req.method === 'POST') { db.prepare('DELETE FROM sessions WHERE token=?').run(token); return send(200,{ok:true},{'Set-Cookie':'session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'}); }
    if(url.pathname === '/api/workspace' && req.method === 'GET') {
      const tasks = db.prepare('SELECT * FROM tasks WHERE user_id=? ORDER BY id DESC').all(user.id).map(({user_id,...t})=>t);
      const activity = db.prepare('SELECT id,text,created FROM activity WHERE user_id=? ORDER BY id DESC LIMIT 30').all(user.id);
      const focus = db.prepare('SELECT COALESCE(SUM(minutes),0) AS total_minutes,COUNT(*) AS sessions FROM focus WHERE user_id=?').get(user.id);
      return send(200,{tasks,activity,focus,rules:{critical_review:Boolean(db.prepare('SELECT critical_review FROM rules WHERE user_id=?').get(user.id).critical_review)}});
    }
    if(url.pathname === '/api/tasks' && req.method === 'POST') {
      const b=validateTask(await body(req)); const now=stamp();
      assert(!(b.status==='done' && b.priority==='critical' && db.prepare('SELECT critical_review FROM rules WHERE user_id=?').get(user.id).critical_review),409,'Automation: create critical issues in review before marking them done.');
      const result=db.prepare('INSERT INTO tasks(user_id,title,description,status,priority,type,project,created,updated) VALUES(?,?,?,?,?,?,?,?,?)').run(user.id,b.title,b.description,b.status,b.priority,b.type,b.project,now,now);
      addActivity(user.id,`Created DD-${result.lastInsertRowid}: ${b.title}`); return send(201,{id:Number(result.lastInsertRowid)});
    }
    const match=url.pathname.match(/^\/api\/tasks\/(\d+)$/);
    if(match && ['PATCH','DELETE'].includes(req.method)) {
      const task=db.prepare('SELECT * FROM tasks WHERE id=? AND user_id=?').get(Number(match[1]),user.id); assert(task,404,'Issue not found.');
      if(req.method==='DELETE') { db.prepare('DELETE FROM tasks WHERE id=? AND user_id=?').run(task.id,user.id); addActivity(user.id,`Deleted DD-${task.id}: ${task.title}`); return send(200,{ok:true}); }
      const changes=await body(req); const allowed=['title','description','status','priority','type','project'];
      assert(Object.keys(changes).every(k=>allowed.includes(k)),400,'Unknown issue field.');
      const b=validateTask({...task,...changes});
      if(b.status==='done' && task.status!=='done' && task.status!=='review' && b.priority==='critical' && db.prepare('SELECT critical_review FROM rules WHERE user_id=?').get(user.id).critical_review) throw new ApiError(409,'Automation: critical issues must pass through review before completion.');
      db.prepare('UPDATE tasks SET title=?,description=?,status=?,priority=?,type=?,project=?,updated=? WHERE id=? AND user_id=?').run(b.title,b.description,b.status,b.priority,b.type,b.project,stamp(),task.id,user.id);
      addActivity(user.id,`Updated DD-${task.id}: ${b.title}${task.status!==b.status?` → ${b.status}`:''}`); return send(200,{ok:true});
    }
    if(url.pathname==='/api/rules' && req.method==='PATCH') { const b=await body(req); assert(typeof b.critical_review==='boolean',400,'Rule value must be a boolean.'); db.prepare('UPDATE rules SET critical_review=? WHERE user_id=?').run(Number(b.critical_review),user.id); addActivity(user.id,`Critical-issue review rule ${b.critical_review?'enabled':'disabled'}.`); return send(200,{ok:true}); }
    if(url.pathname==='/api/focus' && req.method==='POST') { const b=await body(req); assert(Number.isInteger(b.minutes) && b.minutes>=1 && b.minutes<=120,400,'Minutes must be between 1 and 120.'); db.prepare('INSERT INTO focus(user_id,minutes,created) VALUES(?,?,?)').run(user.id,b.minutes,stamp()); addActivity(user.id,`Logged a ${b.minutes}-minute focus session.`); return send(201,{ok:true}); }
    throw new ApiError(404,'Not found.');
  } catch(e) { if(!e.status) console.error(e); send(e.status || 500,{error:e.status?e.message:'Something went wrong.'}); }
});
server.listen(Number(process.env.PORT || 3000),process.env.HOST || '127.0.0.1',()=>console.log(`DevDock running at http://${process.env.HOST || '127.0.0.1'}:${process.env.PORT || 3000}`));
function stop() { server.close(()=>{db.close();process.exit(0);}); }
process.on('SIGTERM',stop); process.on('SIGINT',stop);
