import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase } from './database.js';
import { makeServer } from './server.js';

test('demo dashboard and role-scoped administrative history', async t => {
  const database = await openDatabase({ file: ':memory:' });
  const server = await makeServer(database);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await database.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (path, cookie = '') => fetch(base + path, { headers:{ cookie } });
  const post = (path, data, cookie = '') => fetch(base + path, {
    method:'POST', headers:{ cookie, 'Content-Type':'application/json' }, body:JSON.stringify(data),
  });
  async function login(role, unit = 'North Depot', person = 'SIM-101') {
    const response = await post('/api/session',{ role, unit, person });
    assert.equal(response.status,200);
    assert.match(response.headers.get('Set-Cookie'),/HttpOnly; SameSite=Strict/);
    return response.headers.get('Set-Cookie').split(';')[0];
  }

  assert.match(await (await get('/')).text(), /Demonstration environment/);
  assert.equal((await get('/api/stores')).status,401);
  assert.equal((await post('/api/session',{ role:'constructor' })).status,400);
  const admin = await login('Super Administrator');
  const stores = await (await get('/api/stores',admin)).json();
  assert.equal(stores.assets.length,250);
  assert.equal(stores.rows.length,50);

  const officer = await login('Stores Officer');
  assert.equal((await get('/api/audit',officer)).status,403);
  const scoped = await (await get('/api/stores',officer)).json();
  assert.ok(scoped.rows.length > 0);
  assert.ok(scoped.rows.every(row => row.unit === 'North Depot'));
  assert.equal((await post('/api/events',{
    kind:'Identity check',person:'SIM-103',method:'Simulated fingerprint',status:'Verified',
  },officer)).status,404);

  for (const status of ['Verified','Failed']) {
    assert.equal((await post('/api/events',{
      kind:'Identity check',person:'SIM-101',method:'Simulated fingerprint',status,
    },officer)).status,201);
  }
  const recordResponse = await post('/api/events',{
    kind:'Return',person:'SIM-101',asset:'TRN-0001',condition:'Inspection required',acknowledgement:true,
  },officer);
  assert.equal(recordResponse.status,201);
  const record = await recordResponse.json();
  assert.equal(record.verification,'Failed');
  assert.equal((await post('/api/events',{
    kind:'Review',target:record.id,status:'Resolved',remarks:'Fictional discrepancy reconciled',
  },officer)).status,403);

  const supervisor = await login('Supervising Officer');
  assert.equal((await post('/api/events',{
    kind:'Review',target:record.id,status:'Resolved',remarks:'Fictional discrepancy reconciled',
  },supervisor)).status,201);
  const audit = await (await get('/api/audit',admin)).json();
  assert.equal(audit.find(row => row.id === record.id).condition,'Inspection required');
  assert.equal(audit.find(row => row.target === record.id).status,'Resolved');

  const person = await login('Personnel');
  const own = await (await get('/api/stores',person)).json();
  assert.ok(own.rows.every(row => row.person === 'SIM-101'));
  assert.deepEqual(own.personnel.map(row => row.id),['SIM-101']);
  assert.equal(own.rows.find(row => row.id === record.id).reconciliation,'Resolved');

  const armoury = await login('Armoury Administrator');
  const newAsset = { kind:'Training asset registered', name:'Demo inspection case', category:'Training case', unit:'North Depot' };
  assert.equal((await post('/api/events',newAsset,officer)).status,403);
  assert.equal((await post('/api/events',{ ...newAsset, unit:'South Depot' },armoury)).status,403);
  assert.equal((await post('/api/events',{ ...newAsset, category:'Other' },armoury)).status,400);
  const addedAsset = await post('/api/events',newAsset,armoury);
  assert.equal(addedAsset.status,201);
  const { asset } = await addedAsset.json();
  const addedPerson = await post('/api/events',{
    kind:'Fictional personnel registered',name:'Fictional Trainee',unit:'North Depot',
  },armoury);
  assert.equal(addedPerson.status,201);
  const { person: trainee } = await addedPerson.json();

  const updated = await (await get('/api/stores',officer)).json();
  assert.equal(updated.assets.find(row => row.id === asset).name,newAsset.name);
  assert.equal(updated.personnel.find(row => row.id === trainee).name,'Fictional Trainee');
  const south = await login('Armoury Administrator','South Depot');
  const southStores = await (await get('/api/stores',south)).json();
  assert.ok(!southStores.assets.some(row => row.id === asset));
  assert.ok(!southStores.personnel.some(row => row.id === trainee));
  assert.equal((await post('/api/events',{
    kind:'Sign-out',person:trainee,asset,condition:'Serviceable',acknowledgement:true,
  },officer)).status,201);
  assert.ok((await (await get('/api/audit',admin)).json()).some(row => row.asset === asset && row.kind === newAsset.kind));
});

test('SQLite persists records and detects changed history', async () => {
  const directory = await mkdtemp(join(tmpdir(),'milams-test-'));
  const file = join(directory,'stores.sqlite');
  try {
    const database = await openDatabase({ file });
    await database.mutate(() => [{ id:'extra' }]);
    await database.close();
    const reopened = await openDatabase({ file });
    try {
      assert.equal((await reopened.read()).at(-1).id,'extra');
      const external = new DatabaseSync(file);
      external.exec("UPDATE events SET body = '{}' WHERE seq = 1");
      external.close();
      await assert.rejects(reopened.read(), /Ledger integrity check failed/);
    } finally { await reopened.close(); }
  } finally { await rm(directory,{ recursive:true, force:true }); }
});
