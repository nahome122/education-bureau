const LIST_PAGE_SIZE = 100;
const DELETE_BATCH_SIZE = 100;
const MAX_DELETE_CANDIDATES = 1000;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const USER_FOLDER_PATTERN = /^[1-9]\d*$/;
const PENDING_FILE_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.secure$/i;

const forEachEntry = async (storage, path, visit) => {
  for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
    const { data, error } = await storage.list(path, {
      limit: LIST_PAGE_SIZE,
      offset,
    });
    if (error) throw error;
    if (!Array.isArray(data)) {
      throw new Error('Supabase Storage returned an invalid object listing.');
    }

    for (const entry of data) {
      if (visit(entry) === false) return;
    }
    if (data.length < LIST_PAGE_SIZE) return;
  }
};

const cleanupStalePendingUploads = async (storage, now = new Date()) => {
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(nowMs)) throw new Error('Invalid cleanup clock value.');
  const cutoff = nowMs - STALE_AFTER_MS;
  const userFolders = [];
  const pathsToRemove = [];
  let scanned = 0;

  await forEachEntry(storage, 'pending', (entry) => {
    if (entry.id === null && USER_FOLDER_PATTERN.test(entry.name)) {
      userFolders.push(entry.name);
    }
  });

  for (const userFolder of userFolders) {
    await forEachEntry(storage, `pending/${userFolder}`, (entry) => {
      if (entry.id === null) return;
      scanned += 1;
      if (!PENDING_FILE_PATTERN.test(entry.name)) return;

      const createdAt = Date.parse(entry.created_at || '');
      if (Number.isFinite(createdAt) && createdAt < cutoff) {
        pathsToRemove.push(`pending/${userFolder}/${entry.name}`);
        if (pathsToRemove.length === MAX_DELETE_CANDIDATES) return false;
      }
    });
    if (pathsToRemove.length === MAX_DELETE_CANDIDATES) break;
  }

  let deleted = 0;
  for (let index = 0; index < pathsToRemove.length; index += DELETE_BATCH_SIZE) {
    const batch = pathsToRemove.slice(index, index + DELETE_BATCH_SIZE);
    const { data, error } = await storage.remove(batch);
    if (error) throw error;
    if (!Array.isArray(data)) {
      throw new Error('Supabase Storage returned an invalid deletion result.');
    }
    deleted += data.length;
  }

  return {
    scanned,
    candidates: pathsToRemove.length,
    deleted,
    limitReached: pathsToRemove.length === MAX_DELETE_CANDIDATES,
  };
};

module.exports = { cleanupStalePendingUploads };
