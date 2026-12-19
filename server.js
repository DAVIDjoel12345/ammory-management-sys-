import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { openDatabase } from './database.js';
import { catalogue, inScope, personnel, roles, trainingCategories, units } from './records.js';

const pages = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
const deny = (status, message) => Object.assign(new Error(message), { status });

async function input(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 8192) throw deny(413, 'Request too large');
  }
  try {
    const value = JSON.parse(body);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError();
    return value;
  } catch { throw deny(400, 'Expected a JSON object'); }
}

export async function makeServer(database, { secureCookie = false } = {}) {
  const sessions = new Map();
  return createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const send = (status, data, type = 'application/json') => {
      response.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
      response.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if (request.method === 'GET' && pages.has(url.pathname)) {
        const [file, type] = pages.get(url.pathname);
        return send(200, await readFile(new URL('./public/' + file, import.meta.url)), type);
      }
      if (request.method === 'POST' && request.headers['content-type'] !== 'application/json') {
        throw deny(415, 'Expected JSON');
      }
      const token = request.headers.cookie?.match(/(?:^|; )milams=([\w-]+)/)?.[1];
      const session = sessions.get(token);
      if (request.method === 'POST' && url.pathname === '/api/session') {
        const { role, unit, person } = await input(request);
        if (!Object.hasOwn(roles, role)) throw deny(400, 'Choose a demo role');
        const profile = personnel.find(row => row.id === person);
        const scope = role === 'Personnel' ? profile?.unit : unit;
        if (role !== 'Super Administrator' && !units.includes(scope)) throw deny(400, 'Choose a demo profile or unit');
        for (const [key, value] of sessions) if (value.expires <= Date.now()) sessions.delete(key);
        sessions.delete(token);
        const id = randomUUID();
        sessions.set(id, {
          role, unit: role === 'Super Administrator' ? null : scope,
          person: role === 'Personnel' ? profile.id : null, expires: Date.now() + 1800_000,
        });
        response.setHeader('Set-Cookie', 'milams=' + id + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800' + (secureCookie ? '; Secure' : ''));
        return send(200, { ok: true });
      }
      if (!session || session.expires <= Date.now()) throw deny(401, 'Choose a demo profile to continue');
      const permissions = roles[session.role];
      const requirePermission = permission => {
        if (!permissions.includes(permission)) throw deny(403, 'This demo role cannot perform that action');
      };
      if (request.method === 'GET' && url.pathname === '/api/stores') {
        const history = await database.read();
        const { assets, personnel } = catalogue(history);
        const events = history.filter(event => inScope(session, event));
        const reviews = new Map(events.filter(event => event.kind === 'Review').map(event => [event.target, event]));
        const rows = events.filter(event => ['Sign-out', 'Return'].includes(event.kind)).map(event => ({
          ...event, reconciliation: reviews.get(event.id)?.status ?? (event.condition === 'Inspection required' ? 'Pending' : 'Clear'),
        })).reverse();
        const visiblePersonnel = personnel.filter(row => inScope(session, row));
        return send(200, {
          role: session.role, permissions, rows, personnel: visiblePersonnel,
          scope: { unit: session.unit, person: session.person },
          revision: events.at(-1)?.id ?? null,
          assets: assets.filter(row => session.person ? rows.some(event => event.asset === row.id) : inScope(session, row)),
          units: session.unit ? [session.unit] : units,
          trainingCategories: permissions.includes('manageAssets') ? trainingCategories : [],
          activity: events.slice().reverse().slice(0, 8).map(({ id, kind, at, actor }) => ({ id, kind, at, actor })),
          verification: events.filter(event => event.kind === 'Identity check').reverse(),
        });
      }
      if (request.method === 'GET' && url.pathname === '/api/audit') {
        requirePermission('audit');
        return send(200, (await database.read()).filter(event => inScope(session, event)).reverse());
      }
      if (request.method === 'POST' && url.pathname === '/api/events') {
        const fields = await input(request);
        const permissionsByKind = new Map([
          ['Review', 'review'], ['Identity check', 'verify'], ['Sign-out', 'record'], ['Return', 'record'],
          ['Training asset registered', 'manageAssets'], ['Fictional personnel registered', 'managePersonnel'],
        ]);
        if (!permissionsByKind.has(fields.kind)) throw deny(400, 'Choose an event type');
        requirePermission(permissionsByKind.get(fields.kind));
        const [event] = await database.mutate(events => {
          const base = { id: 'REC-' + randomUUID().slice(0, 12), at: new Date().toISOString(), kind: fields.kind, actor: session.role + (session.unit ? ' · ' + session.unit : ' · Demo HQ') };
          const remarks = typeof fields.remarks === 'string' ? fields.remarks.trim().slice(0, 500) : '';
          if (fields.kind === 'Review') {
            const target = events.find(event => event.id === fields.target && ['Sign-out', 'Return'].includes(event.kind));
            if (!target || !inScope(session, target)) throw deny(404, 'Record not found');
            if (!['Pending', 'Resolved'].includes(fields.status) || !remarks) throw deny(400, 'Choose a status and enter review remarks');
            return [{ ...base, target: target.id, unit: target.unit, person: target.person, status: fields.status, remarks }];
          }
          if (['Training asset registered', 'Fictional personnel registered'].includes(fields.kind)) {
            const { unit, category } = fields;
            if (!units.includes(unit) || !inScope(session, { unit })) {
              throw deny(403, 'Choose a unit within your scope');
            }
            const name = typeof fields.name === 'string' ? fields.name.trim() : '';
            if (name.length < 2 || name.length > 80) throw deny(400, 'Enter a name between 2 and 80 characters');
            if (fields.kind === 'Fictional personnel registered') {
              return [{ ...base, unit, name, person: 'SIM-' + randomUUID() }];
            }
            if (!trainingCategories.includes(category)) throw deny(400, 'Choose an inert training category');
            return [{ ...base, unit, name, category, asset: 'TRN-' + randomUUID() }];
          }
          const { assets, personnel } = catalogue(events);
          const profile = personnel.find(row => row.id === fields.person);
          if (!profile || !inScope(session, profile)) throw deny(404, 'Demo personnel record not found');
          if (fields.kind === 'Identity check') {
            if (!['Simulated fingerprint', 'Demo ID card', 'Demo service number'].includes(fields.method) ||
                !['Verified', 'Failed'].includes(fields.status)) throw deny(400, 'Choose a simulated method and outcome');
            return [{ ...base, unit: profile.unit, person: profile.id, method: fields.method, status: fields.status }];
          }
          const asset = assets.find(row => row.id === fields.asset && row.unit === profile.unit);
          if (!asset || !inScope(session, asset)) throw deny(404, 'Training asset not found in the personnel unit');
          if (!['Serviceable', 'Inspection required', 'Maintenance'].includes(fields.condition) ||
              typeof fields.acknowledgement !== 'boolean') throw deny(400, 'Enter condition and acknowledgement');
          const check = events.findLast(row => row.kind === 'Identity check' && row.person === profile.id);
          return [{ ...base, unit: profile.unit, person: profile.id, asset: asset.id, condition: fields.condition,
            acknowledgement: fields.acknowledgement, remarks, verification: check?.status ?? 'Unverified',
            verificationAt: check?.at ?? null }];
        });
        return send(201, event);
      }
      throw deny(404, 'Page not found');
    } catch (error) {
      if (!error.status) console.error(error);
      send(error.status ?? 500, { error: error.status ? error.message : 'The service could not complete the request' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = await openDatabase({ url: process.env.DATABASE_URL, file: process.env.SQLITE_FILE });
  const server = await makeServer(database, { secureCookie: process.env.SECURE_COOKIE === '1' });
  const railway = Boolean(process.env.RAILWAY_PROJECT_ID);
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? (railway ? '0.0.0.0' : '127.0.0.1');
  server.listen(port, host, () => {
    console.log('MILAMS demonstration listening on ' + host + ':' + server.address().port);
  });
}
