const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openInventory } = require('../src/inventory/store');
const express = require('express');
const { createDeviceRouter } = require('../src/routes/devices');

const [major, minor] = process.versions.node.split('.').map(Number);
const supported = major > 24 || (major === 24 && minor >= 15);

test('device identities and manual associations survive updates, missing snapshots and restart', { skip: !supported }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ip-watch-devices-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'inventory.sqlite');
  let store = openInventory(path);
  const host = { hostname: 'Original name', addresses: ['192.0.2.1'], macAddress: '02:00:00:00:00:01', reportedActive: false };
  store.synchronizeDevices({ observedAt: '2026-01-01T00:00:00Z', hosts: [host] });
  const first = store.devices()[0];
  assert.equal(first.routerName, 'Original name');
  assert.equal(first.reportedActive, false);
  store.setDeviceName(first.id, { localName: 'Local name' });
  const manual = store.createDevice({ name: 'Manual', address: '192.0.2.3' });
  store.setAssignments('patch', '1', [first.id, manual.id]);
  store.synchronizeDevices({
    observedAt: '2026-01-02T00:00:00Z',
    hosts: [{ ...host, hostname: 'Renamed', addresses: ['192.0.2.2'], reportedActive: true }]
  });
  store.synchronizeDevices({ observedAt: '2026-01-03T00:00:00Z', hosts: [] });
  store.close();
  store = openInventory(path);
  const updated = store.devices().find((device) => device.id === first.id);
  assert.equal(updated.routerName, 'Renamed');
  assert.equal(updated.localName, 'Local name');
  assert.deepEqual(updated.addresses, ['192.0.2.2']);
  assert.equal(updated.reportedActive, true);
  assert.deepEqual(new Set(store.assignments('patch', '1').map((entry) => entry.deviceId)), new Set([first.id, manual.id]));
  assert.throws(() => store.setAssignments('patch', '1', [first.id, 'missing']));
  assert.equal(store.assignments('patch', '1').length, 2);
  store.close();
});

test('upgrades a version 1 inventory without changing the existing mapping', { skip: !supported }, (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'ip-watch-migration-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'inventory.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE inventory (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL);
    INSERT INTO inventory VALUES (1, 7);
    CREATE TABLE patch_port (position INTEGER PRIMARY KEY, label TEXT NOT NULL, room TEXT NOT NULL,
      outlet TEXT NOT NULL, notes TEXT NOT NULL, switch_port INTEGER, verified INTEGER NOT NULL);
    INSERT INTO patch_port VALUES (1, 'Existing', 'Room', 'Outlet', '', 3, 1);
    PRAGMA user_version=1;`);
  old.close();
  const store = openInventory(path);
  assert.equal(store.get().revision, 7);
  assert.equal(store.get().ports[0].label, 'Existing');
  assert.equal(store.get().ports[0].switchPort, 3);
  assert.deepEqual(store.devices(), []);
  store.close();
});

test('rejects concurrent assignment edits across database handles', { skip: !supported }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ip-watch-assignments-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'inventory.sqlite');
  const first = openInventory(path);
  const second = openInventory(path);
  const device = first.createDevice({ name: 'Manual', address: '' });
  assert.deepEqual(first.assignments('patch', '1'), []);
  second.setAssignments('patch', '1', [device.id], []);
  assert.throws(() => first.setAssignments('patch', '1', [], []), { status: 409, code: 'REVISION_CONFLICT' });
  assert.deepEqual(first.assignments('patch', '1').map((entry) => ({ ...entry })), [{ deviceId: device.id, source: 'manual' }]);
  first.setAssignments('patch', '1', [], [device.id]);
  first.close();
  second.close();
});

test('device API authenticates and validates assignment writes', { skip: !supported }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ip-watch-devices-api-'));
  const store = openInventory(join(dir, 'inventory.sqlite'));
  const app = express();
  app.use('/api/v1/devices', createDeviceRouter(store, 'fixture-token'));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    resolve();
  })));
  const url = `http://127.0.0.1:${server.address().port}/api/v1/devices`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: 'Bearer fixture-token', 'Content-Type': 'application/json' };
  const created = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ name: 'Manual', address: '192.0.2.3' }) });
  assert.equal(created.status, 201);
  const device = (await created.json()).data;
  const mapping = `${url}/assignments/patch/1`;
  assert.equal((await fetch(mapping, { method: 'PUT', headers, body: JSON.stringify({ deviceIds: [device.id], expectedDeviceIds: [] }) })).status, 200);
  assert.equal((await fetch(mapping, { method: 'PUT', headers, body: JSON.stringify({ deviceIds: [], expectedDeviceIds: [] }) })).status, 409);
  assert.equal((await fetch(mapping, { method: 'PUT', headers, body: JSON.stringify({ deviceIds: ['invalid'] }) })).status, 422);
  assert.deepEqual((await (await fetch(mapping, { headers })).json()).data, [{ deviceId: device.id, source: 'manual' }]);
});
