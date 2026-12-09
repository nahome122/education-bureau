import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldUseMockFallback } from '../src/utils/apiMode.js';
import { normalizeEmployeeIdentity } from '../src/utils/employeeIdentity.js';

test('mock fallback is limited to network failures in development', () => {
  const networkError = { code: 'ERR_NETWORK' };

  assert.equal(shouldUseMockFallback(networkError, true), true);
  assert.equal(shouldUseMockFallback(networkError, false), false);
  assert.equal(shouldUseMockFallback({ ...networkError, response: { status: 401 } }, true), false);
  assert.equal(shouldUseMockFallback({ code: 'ERR_BAD_REQUEST' }, true), false);
});

test('employee identities expose canonical and legacy field names', () => {
  const normalized = normalizeEmployeeIdentity({
    employee_type: 'teacher',
    employee_id: 7,
    employee_code: 'T-007',
  });

  assert.equal(normalized.emp_type, 'teacher');
  assert.equal(normalized.emp_id, 7);
  assert.equal(normalized.emp_code, 'T-007');
  assert.equal(normalizeEmployeeIdentity({ emp_type: 'staff', emp_id: 4 }).employee_id, 4);
  assert.deepEqual(normalizeEmployeeIdentity({ id: 2, role_name: 'Administrator' }), {
    id: 2,
    role_name: 'Administrator',
  });
});
