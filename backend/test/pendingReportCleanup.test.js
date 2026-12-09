const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { cleanupStalePendingUploads } = require('../src/utils/pendingReportCleanup');

const folderEntry = (name) => ({
  name,
  id: null,
  created_at: null,
  metadata: null,
});

const fileEntry = (name, created_at) => ({
  name,
  id: `id-${name}`,
  created_at,
  metadata: { size: 12 },
});

const makeStorage = (entriesByPath) => {
  const removed = [];
  const listings = [];
  return {
    removed,
    listings,
    async list(path, { limit, offset }) {
      listings.push(path);
      return {
        data: (entriesByPath[path] || []).slice(offset, offset + limit),
        error: null,
      };
    },
    async remove(paths) {
      removed.push(...paths);
      return { data: paths.map((path) => ({ name: path.split('/').pop() })), error: null };
    },
  };
};

test('cleanup deletes only old UUID objects inside numeric pending user folders', async () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  const old = '2026-12-07T11:59:59.000Z';
  const atCutoff = '2026-12-07T12:00:00.000Z';
  const fresh = '2026-12-08T11:59:59.000Z';
  const oldId = '12345678-1234-1234-1234-123456789abc.secure';
  const cutoffId = '12345678-1234-1234-1234-123456789abe.secure';
  const freshId = '12345678-1234-1234-1234-123456789abd.secure';
  const storage = makeStorage({
    pending: [folderEntry('42'), folderEntry('../42'), fileEntry(oldId, old)],
    'pending/42': [
      fileEntry(oldId, old),
      fileEntry(cutoffId, atCutoff),
      fileEntry(freshId, fresh),
      fileEntry('12345678-1234-1234-1234-123456789abf.secure', 'invalid'),
      fileEntry('not-a-server-generated-name.secure', old),
      folderEntry('nested'),
    ],
  });

  const result = await cleanupStalePendingUploads(storage, now);

  assert.deepEqual(storage.removed, [`pending/42/${oldId}`]);
  assert.deepEqual(storage.listings, ['pending', 'pending/42']);
  assert.deepEqual(result, {
    scanned: 5,
    candidates: 1,
    deleted: 1,
    limitReached: false,
  });
  assert.ok(storage.removed.every((path) =>
    /^pending\/\d+\/[a-f0-9-]{36}\.secure$/i.test(path)
  ));
});

test('cleanup paginates storage listings and batches deletions', async () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  const staleObjects = Array.from({ length: 101 }, (_, index) =>
    fileEntry(
      `${String(index).padStart(8, '0')}-1234-1234-1234-123456789abc.secure`,
      '2026-12-01T00:00:00.000Z'
    )
  );
  const storage = makeStorage({
    pending: [folderEntry('7')],
    'pending/7': staleObjects,
  });

  const result = await cleanupStalePendingUploads(storage, now);

  assert.equal(storage.removed.length, 101);
  assert.deepEqual(result, {
    scanned: 101,
    candidates: 101,
    deleted: 101,
    limitReached: false,
  });
});

test('cleanup stops without deletion when a storage listing fails', async () => {
  let removeCalled = false;
  const storage = {
    async list() {
      return { data: null, error: new Error('Storage unavailable.') };
    },
    async remove() {
      removeCalled = true;
      return { data: [], error: null };
    },
  };

  await assert.rejects(
    cleanupStalePendingUploads(storage),
    /Storage unavailable/
  );
  assert.equal(removeCalled, false);
});

test('scheduled cleanup route requires its server-only bearer secret', async (t) => {
  const storage = makeStorage({ pending: [] });
  const reportStoragePath = require.resolve('../src/config/reportStorage');
  const previousStorageModule = require.cache[reportStoragePath];
  require.cache[reportStoragePath] = {
    id: reportStoragePath,
    filename: reportStoragePath,
    loaded: true,
    exports: { configured: true, getStorage: () => storage },
  };
  const routePath = require.resolve('../src/routes/maintenance');
  delete require.cache[routePath];
  const router = require(routePath);
  const app = express();
  app.use('/api/maintenance', router);
  const server = app.listen(0, '127.0.0.1');
  const originalSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-cleanup-secret-not-for-production';

  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/maintenance/cleanup-pending-uploads`;
    const denied = await fetch(url);
    assert.equal(denied.status, 401);

    process.env.CRON_SECRET = 'too-short';
    const misconfigured = await fetch(url, {
      headers: { Authorization: 'Bearer too-short' },
    });
    assert.equal(misconfigured.status, 503);
    assert.deepEqual(storage.listings, []);

    process.env.CRON_SECRET = 'test-cleanup-secret-not-for-production';
    const accepted = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), {
      success: true,
      data: { scanned: 0, candidates: 0, deleted: 0, limitReached: false },
    });
    assert.deepEqual(storage.listings, ['pending']);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
    delete require.cache[routePath];
    if (previousStorageModule) require.cache[reportStoragePath] = previousStorageModule;
    else delete require.cache[reportStoragePath];
  }
});
