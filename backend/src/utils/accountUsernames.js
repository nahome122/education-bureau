const accountOwnerColumns = {
  system: 'user_id',
  teacher: 'teacher_id',
  staff: 'staff_id',
};

const normalizeAccountUsername = (username) => {
  if (typeof username !== 'string') {
    throw new TypeError('Username must be a string.');
  }
  const normalized = username.trim().toLowerCase();
  if (normalized.length < 3 || normalized.length > 80) {
    throw new Error('Username must be between 3 and 80 characters.');
  }
  return normalized;
};

const reserveAccountUsername = async (connection, username, ownerType, ownerId) => {
  const ownerColumn = accountOwnerColumns[ownerType];
  if (!ownerColumn || !Number.isSafeInteger(Number(ownerId)) || Number(ownerId) < 1) {
    throw new Error('Invalid account username owner.');
  }

  const normalizedUsername = normalizeAccountUsername(username);
  const [[existing]] = await connection.query(
    `SELECT username_normalized FROM account_usernames WHERE ${ownerColumn} = ? FOR UPDATE`,
    [ownerId]
  );
  if (existing) {
    if (existing.username_normalized !== normalizedUsername) {
      await connection.query(
        `UPDATE account_usernames SET username_normalized = ? WHERE ${ownerColumn} = ?`,
        [normalizedUsername, ownerId]
      );
    }
    return normalizedUsername;
  }

  await connection.query(
    `INSERT INTO account_usernames (username_normalized, ${ownerColumn}) VALUES (?, ?)`,
    [normalizedUsername, ownerId]
  );
  return normalizedUsername;
};

module.exports = { normalizeAccountUsername, reserveAccountUsername };
