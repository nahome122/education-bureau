const replacePlaceholders = (sql) => {
  let output = '';
  let index = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    const next = sql[i + 1];

    if (lineComment) {
      output += char;
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      output += char;
      if (char === '*' && next === '/') {
        output += next;
        i += 1;
        blockComment = false;
      }
      continue;
    }
    if (quote) {
      output += char === quote && quote === '`' ? '"' : char;
      if (char === quote && next === quote && quote !== '`') {
        output += next;
        i += 1;
      } else if (char === quote && sql[i - 1] !== '\\') {
        quote = null;
      }
      continue;
    }
    if (char === '-' && next === '-') {
      output += char + next;
      i += 1;
      lineComment = true;
    } else if (char === '/' && next === '*') {
      output += char + next;
      i += 1;
      blockComment = true;
    } else if (char === '\'' || char === '"' || char === '`') {
      quote = char;
      output += char === '`' ? '"' : char;
    } else if (char === '?') {
      index += 1;
      output += `$${index}`;
    } else {
      const before = sql[i - 1] || '';
      const tail = sql.slice(i);
      const functionMatch = tail.match(/^(DATABASE|CURDATE|NOW)\(\)/i);
      const aliasMatch = tail.match(/^AS\s+([a-z][a-zA-Z0-9]*)\b/i);
      if (functionMatch && !/[a-zA-Z0-9_$]/.test(before)) {
        const fn = functionMatch[1].toUpperCase();
        output += fn === 'DATABASE'
          ? 'current_database()'
          : fn === 'CURDATE' ? 'CURRENT_DATE' : 'CURRENT_TIMESTAMP';
        i += functionMatch[0].length - 1;
      } else if (aliasMatch && /[A-Z]/.test(aliasMatch[1])) {
        output += `AS "${aliasMatch[1]}"`;
        i += aliasMatch[0].length - 1;
      } else if (tail.slice(0, 4).toUpperCase() === 'LIKE' &&
                 !/[a-zA-Z0-9_$]/.test(before) &&
                 !/[a-zA-Z0-9_$]/.test(tail[4] || '')) {
        output += 'ILIKE';
        i += 3;
      } else {
        output += char;
      }
    }
  }

  return output;
};

const toPostgresSql = (sql) => {
  let query = replacePlaceholders(sql);

  if (/^\s*INSERT\s+INTO\b/i.test(query) &&
      !/\bRETURNING\b/i.test(query) &&
      !/^\s*INSERT\s+INTO\s+(?:employee_transfer_history_clears|account_usernames)\b/i.test(query)) {
    query = query.replace(/;\s*$/, '') + ' RETURNING id';
  }
  return query;
};

module.exports = { toPostgresSql };
