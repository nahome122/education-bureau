const STAGING_PROJECT_REF = 'oyscgclbthmkvqyaybff';
const PRODUCTION_PROJECT_REF = 'itqaukmshfcafrunpbjl';
const STAGING_SUPABASE_HOST = `${STAGING_PROJECT_REF}.supabase.co`;
const DEFAULT_TEST_ATTENDANCE_DATE = '2026-12-12';
const CONFIRMATION_PHRASE = 'CLEANUP STAGING E2E';
const STORAGE_OBJECT_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.secure$/i;
const DELETE_BATCH_SIZE = 100;

const cleanupError = (message, status = 403) =>
  Object.assign(new Error(message), { status });

const isValidDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const normalizeDateValue = (value) => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string') return value.slice(0, 10);
  return '';
};

const normalizeEnvValue = (value) =>
  typeof value === 'string'
    ? value.replace(/\\r\\n|\\n|\\r/g, '').trim()
    : '';

const dbUrlTargetsProject = (rawUrl, projectRef) => {
  try {
    const parsed = new URL(rawUrl);
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) return false;
    const username = decodeURIComponent(parsed.username || '');
    const hostname = parsed.hostname || '';
    return username.includes(projectRef) || hostname.includes(projectRef);
  } catch {
    return false;
  }
};

const assertStagingCleanupEnvironment = (env = process.env) => {
  const vercelEnv = normalizeEnvValue(env.VERCEL_ENV).toLowerCase();
  const isVercel = Boolean(normalizeEnvValue(env.VERCEL)) || Boolean(vercelEnv);
  const nodeEnv = normalizeEnvValue(env.NODE_ENV).toLowerCase();

  if (vercelEnv === 'production') {
    throw cleanupError('Staging cleanup is disabled in Production.', 403);
  }

  const supabaseUrl = normalizeEnvValue(env.SUPABASE_URL);
  const dbUrl = normalizeEnvValue(env.SUPABASE_DB_URL) || normalizeEnvValue(env.DATABASE_URL);
  const clientUrl = normalizeEnvValue(env.CLIENT_URL);

  for (const candidate of [supabaseUrl, dbUrl, clientUrl]) {
    if (candidate && candidate.includes(PRODUCTION_PROJECT_REF)) {
      throw cleanupError('Staging cleanup cannot target the Production Supabase project.', 403);
    }
  }

  if (isVercel || nodeEnv === 'production') {
    if (vercelEnv !== 'preview') {
      throw cleanupError('Staging cleanup is restricted to Staging Preview deployments.', 403);
    }
    let parsedSupabase;
    try {
      parsedSupabase = new URL(supabaseUrl);
    } catch {
      throw cleanupError('Staging Supabase Storage target is not configured for Preview.', 403);
    }
    if (parsedSupabase.protocol !== 'https:' || parsedSupabase.hostname !== STAGING_SUPABASE_HOST) {
      throw cleanupError('Staging cleanup requires the authorized Staging Supabase project.', 403);
    }
    if (!dbUrl || !dbUrlTargetsProject(dbUrl, STAGING_PROJECT_REF)) {
      throw cleanupError('Staging cleanup requires the authorized Staging PostgreSQL database.', 403);
    }
  } else {
    if (supabaseUrl) {
      let parsedSupabase;
      try {
        parsedSupabase = new URL(supabaseUrl);
      } catch {
        throw cleanupError('Invalid Supabase Storage URL configuration.', 403);
      }
      if (parsedSupabase.hostname !== STAGING_SUPABASE_HOST) {
        throw cleanupError('Staging cleanup requires the authorized Staging Supabase project.', 403);
      }
    }
    if (dbUrl && !dbUrlTargetsProject(dbUrl, STAGING_PROJECT_REF)) {
      throw cleanupError('Staging cleanup requires the authorized Staging PostgreSQL database.', 403);
    }
  }

  return {
    environment: vercelEnv || nodeEnv || 'local',
    stagingProjectRef: STAGING_PROJECT_REF,
  };
};

const isProtectedLegitimateSchool = (school) => {
  const code = String(school?.code || '').trim().toLowerCase();
  const name = String(school?.name || '').trim().toLowerCase();
  return code === 'sc001' || name === 'adama';
};

const isDisposableTestSchool = (school) => {
  if (!school || isProtectedLegitimateSchool(school)) return false;
  const code = String(school.code || '').trim();
  const name = String(school.name || '').trim();
  return /^E2E-[A-Za-z0-9-]+$/i.test(code) && /^E2E_TEST_[A-Za-z0-9 _-]+$/.test(name);
};

const isDisposableTestTeacher = (teacher) => {
  if (!teacher) return false;
  const tid = String(teacher.tid || '').trim();
  const name = String(teacher.name || '').trim();
  return /^E2E-[A-Za-z0-9-]+$/i.test(tid) && /^E2E_TEST_[A-Za-z0-9 _-]+$/.test(name);
};

const isDisposableTestStaff = (member) => {
  if (!member) return false;
  const sid = String(member.sid || '').trim();
  const name = String(member.name || '').trim();
  return /^E2E-[A-Za-z0-9-]+$/i.test(sid) && /^E2E_TEST_[A-Za-z0-9 _-]+$/.test(name);
};

const isDisposableTestUser = (user, actorUserId) => {
  if (!user) return false;
  if (user.role_name === 'Administrator') return false;
  if (actorUserId != null && Number(user.id) === Number(actorUserId)) return false;

  const username = String(user.username || '').trim();
  const fullName = String(user.full_name || '').trim();
  const email = String(user.email || '').trim();
  if (username.toLowerCase() === 'bureau.admin') return false;

  return /^e2e\.(?:mgr|officer|user)\.[a-z0-9._-]+$/i.test(username) &&
    /^E2E_TEST_[A-Za-z0-9 _-]+$/.test(fullName) &&
    /@test\.invalid$/i.test(email);
};

const isDisposableTestReport = (report, matchedSchoolIds, matchedUserIds) => {
  if (!report) return false;
  const title = String(report.title || '').trim();
  if (!/^E2E_TEST_Report_[A-Za-z0-9 _-]+$/.test(title)) return false;
  return matchedSchoolIds.has(Number(report.school_id)) ||
    matchedUserIds.has(Number(report.submitted_by));
};

const isDisposableTestAttendance = (
  row,
  targetDate,
  matchedSchoolIds,
  matchedTeacherIds,
  matchedStaffIds,
  protectedSchoolIds
) => {
  if (!row) return false;
  if (normalizeDateValue(row.date) !== targetDate) return false;
  const schoolId = row.school_id == null ? null : Number(row.school_id);
  if (schoolId != null && protectedSchoolIds.has(schoolId)) return false;

  if (schoolId != null && matchedSchoolIds.has(schoolId)) return true;
  const employeeId = Number(row.employee_id);
  if (row.employee_type === 'teacher' && matchedTeacherIds.has(employeeId)) return true;
  if (row.employee_type === 'staff' && matchedStaffIds.has(employeeId)) return true;
  return false;
};

const placeholders = (values) => values.map(() => '?').join(',');

const buildCleanupPlan = ({
  schools = [],
  users = [],
  teachers = [],
  staff = [],
  reports = [],
  attendanceRows = [],
  assignments = [],
  actorUserId,
  attendanceDate = DEFAULT_TEST_ATTENDANCE_DATE,
}) => {
  const matchedSchools = schools.filter(isDisposableTestSchool);
  const matchedSchoolIds = new Set(matchedSchools.map((s) => Number(s.id)));
  const protectedSchoolIds = new Set(
    schools.filter((s) => !matchedSchoolIds.has(Number(s.id))).map((s) => Number(s.id))
  );

  const matchedUsers = users.filter((u) => isDisposableTestUser(u, actorUserId));
  const matchedUserIds = new Set(matchedUsers.map((u) => Number(u.id)));

  const matchedTeachers = teachers.filter(isDisposableTestTeacher);
  const matchedTeacherIds = new Set(matchedTeachers.map((t) => Number(t.id)));

  const matchedStaff = staff.filter(isDisposableTestStaff);
  const matchedStaffIds = new Set(matchedStaff.map((s) => Number(s.id)));

  const matchedReports = reports.filter((r) =>
    isDisposableTestReport(r, matchedSchoolIds, matchedUserIds)
  );
  const matchedReportIds = new Set(matchedReports.map((r) => Number(r.id)));

  const matchedAttendance = attendanceRows.filter((row) =>
    isDisposableTestAttendance(
      row,
      attendanceDate,
      matchedSchoolIds,
      matchedTeacherIds,
      matchedStaffIds,
      protectedSchoolIds
    )
  );

  // Respect foreign-key restrictions: refuse deleting any test user or test school
  // still referenced by any non-test record (reports, assignments, employees, users).
  const blockedUserIds = new Set();
  const blockedSchoolIds = new Set();

  for (const report of reports) {
    if (!matchedReportIds.has(Number(report.id))) {
      if (matchedUserIds.has(Number(report.submitted_by))) blockedUserIds.add(Number(report.submitted_by));
      if (matchedSchoolIds.has(Number(report.school_id))) blockedSchoolIds.add(Number(report.school_id));
    }
  }
  for (const assignment of assignments) {
    const uid = Number(assignment.user_id);
    const sid = Number(assignment.school_id);
    if (matchedSchoolIds.has(sid) && !matchedUserIds.has(uid)) {
      blockedSchoolIds.add(sid);
    }
  }
  for (const teacher of teachers) {
    if (!matchedTeacherIds.has(Number(teacher.id)) && matchedSchoolIds.has(Number(teacher.school_id))) {
      blockedSchoolIds.add(Number(teacher.school_id));
    }
  }
  for (const member of staff) {
    if (!matchedStaffIds.has(Number(member.id)) && matchedSchoolIds.has(Number(member.school_id))) {
      blockedSchoolIds.add(Number(member.school_id));
    }
  }
  for (const user of users) {
    if (!matchedUserIds.has(Number(user.id)) && matchedSchoolIds.has(Number(user.school_id))) {
      blockedSchoolIds.add(Number(user.school_id));
    }
  }

  const deletableUsers = matchedUsers.filter((u) => !blockedUserIds.has(Number(u.id)));
  const deletableSchools = matchedSchools.filter((s) => !blockedSchoolIds.has(Number(s.id)));

  const deletableAssignments = assignments.filter(
    (a) => matchedUserIds.has(Number(a.user_id)) && !blockedUserIds.has(Number(a.user_id))
  );

  const storagePaths = [...new Set(
    matchedReports
      .map((r) => String(r.attachment_storage_name || '').trim())
      .filter((name) => STORAGE_OBJECT_PATTERN.test(name))
  )];

  return {
    attendanceDate,
    teachers: matchedTeachers,
    staff: matchedStaff,
    reports: matchedReports,
    attendance: matchedAttendance,
    assignments: deletableAssignments,
    users: deletableUsers,
    schools: deletableSchools,
    storagePaths,
    skippedDueToReferences: {
      userIds: [...blockedUserIds],
      schoolIds: [...blockedSchoolIds],
    },
  };
};

const summarizePlan = (plan) => ({
  attendanceDate: plan.attendanceDate,
  counts: {
    teachers: plan.teachers.length,
    staff: plan.staff.length,
    reports: plan.reports.length,
    storageObjects: plan.storagePaths.length,
    attendance: plan.attendance.length,
    managerAssignments: plan.assignments.length,
    users: plan.users.length,
    schools: plan.schools.length,
  },
  targets: {
    teachers: plan.teachers.map((t) => ({ id: t.id, tid: t.tid, name: t.name })),
    staff: plan.staff.map((s) => ({ id: s.id, sid: s.sid, name: s.name })),
    reports: plan.reports.map((r) => ({
      id: r.id,
      title: r.title,
      hasStorageObject: STORAGE_OBJECT_PATTERN.test(String(r.attachment_storage_name || '').trim()),
    })),
    attendanceIds: plan.attendance.map((a) => a.id),
    users: plan.users.map((u) => ({ id: u.id, username: u.username, full_name: u.full_name, status: u.status })),
    schools: plan.schools.map((s) => ({ id: s.id, code: s.code, name: s.name, status: s.status })),
  },
  skippedDueToReferences: plan.skippedDueToReferences,
});

const fetchSnapshot = async (executor, attendanceDate, lockRows = false) => {
  const lockClause = lockRows ? ' FOR UPDATE' : '';
  const [schools] = await executor.query(
    `SELECT id, code, name, status FROM schools ORDER BY id ASC${lockClause}`
  );
  const [users] = await executor.query(
    `SELECT u.id, u.full_name, u.username, u.email, u.school_id, u.status, r.name AS role_name
     FROM users u JOIN roles r ON r.id = u.role_id
     ORDER BY u.id ASC${lockRows ? ' FOR UPDATE OF u' : ''}`
  );
  const [teachers] = await executor.query(
    `SELECT id, tid, name, school_id, custom_username FROM teachers ORDER BY id ASC${lockClause}`
  );
  const [staff] = await executor.query(
    `SELECT id, sid, name, school_id, custom_username FROM staff ORDER BY id ASC${lockClause}`
  );
  const [reports] = await executor.query(
    `SELECT id, school_id, submitted_by, title, attachment_storage_name
     FROM school_reports ORDER BY id ASC${lockClause}`
  );
  const [attendanceRows] = await executor.query(
    `SELECT id, employee_id, employee_type, school_id, date
     FROM attendance WHERE date = ? ORDER BY id ASC${lockClause}`,
    [attendanceDate]
  );
  const [assignments] = await executor.query(
    `SELECT id, user_id, school_id, status FROM school_manager_assignments ORDER BY id ASC${lockClause}`
  );

  return { schools, users, teachers, staff, reports, attendanceRows, assignments };
};

const previewStagingE2ECleanup = async ({
  pool,
  actorUser,
  attendanceDate = DEFAULT_TEST_ATTENDANCE_DATE,
  env = process.env,
}) => {
  assertStagingCleanupEnvironment(env);
  if (!isValidDate(attendanceDate)) {
    throw cleanupError('attendance_date must be a valid YYYY-MM-DD value.', 422);
  }
  const snapshot = await fetchSnapshot(pool, attendanceDate, false);
  const plan = buildCleanupPlan({
    ...snapshot,
    actorUserId: actorUser?.id,
    attendanceDate,
  });
  return summarizePlan(plan);
};

const removeStorageObjects = async (storage, storagePaths) => {
  if (!storagePaths.length) return 0;
  if (!storage) {
    throw cleanupError('Supabase Storage is not configured for report attachment cleanup.', 503);
  }
  let removed = 0;
  for (let index = 0; index < storagePaths.length; index += DELETE_BATCH_SIZE) {
    const batch = storagePaths.slice(index, index + DELETE_BATCH_SIZE);
    const { data, error } = await storage.remove(batch);
    if (error) {
      throw cleanupError(`Could not remove test report storage objects: ${error.message}`, 503);
    }
    if (!Array.isArray(data)) {
      throw cleanupError('Supabase Storage returned an invalid deletion result.', 503);
    }
    removed += data.length;
  }
  return removed;
};

const executeStagingE2ECleanup = async ({
  pool,
  storage,
  actorUser,
  attendanceDate = DEFAULT_TEST_ATTENDANCE_DATE,
  env = process.env,
}) => {
  const envInfo = assertStagingCleanupEnvironment(env);
  if (!isValidDate(attendanceDate)) {
    throw cleanupError('attendance_date must be a valid YYYY-MM-DD value.', 422);
  }

  let connection;
  let plan;
  const deleted = {
    reportEvents: 0,
    reports: 0,
    storageObjects: 0,
    attendance: 0,
    transferHistoryClears: 0,
    transfers: 0,
    employeeCredentials: 0,
    accountUsernames: 0,
    teachers: 0,
    staff: 0,
    managerAssignments: 0,
    loginLogs: 0,
    users: 0,
    schools: 0,
  };

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const snapshot = await fetchSnapshot(connection, attendanceDate, true);
    plan = buildCleanupPlan({
      ...snapshot,
      actorUserId: actorUser?.id,
      attendanceDate,
    });

    if (plan.storagePaths.length > 0) {
      deleted.storageObjects = await removeStorageObjects(storage, plan.storagePaths);
    }

    const reportIds = plan.reports.map((r) => r.id);
    if (reportIds.length) {
      const [evRes] = await connection.query(
        `DELETE FROM school_report_events WHERE report_id IN (${placeholders(reportIds)})`,
        reportIds
      );
      deleted.reportEvents = evRes.affectedRows || 0;

      const [repRes] = await connection.query(
        `DELETE FROM school_reports WHERE id IN (${placeholders(reportIds)})`,
        reportIds
      );
      deleted.reports = repRes.affectedRows || 0;
    }

    const attendanceIds = plan.attendance.map((a) => a.id);
    if (attendanceIds.length) {
      const [attRes] = await connection.query(
        `DELETE FROM attendance WHERE id IN (${placeholders(attendanceIds)})`,
        attendanceIds
      );
      deleted.attendance = attRes.affectedRows || 0;
    }

    const teacherIds = plan.teachers.map((t) => t.id);
    const staffIds = plan.staff.map((s) => s.id);
    const userIds = plan.users.map((u) => u.id);

    if (teacherIds.length) {
      const [clrT] = await connection.query(
        `DELETE FROM employee_transfer_history_clears WHERE employee_type = 'teacher' AND employee_id IN (${placeholders(teacherIds)})`,
        teacherIds
      );
      deleted.transferHistoryClears += clrT.affectedRows || 0;

      const [trT] = await connection.query(
        `DELETE FROM transfers WHERE teacher_id IN (${placeholders(teacherIds)})`,
        teacherIds
      );
      deleted.transfers += trT.affectedRows || 0;

      const [ecT] = await connection.query(
        `DELETE FROM employee_credentials WHERE teacher_id IN (${placeholders(teacherIds)})`,
        teacherIds
      );
      deleted.employeeCredentials += ecT.affectedRows || 0;

      const [auT] = await connection.query(
        `DELETE FROM account_usernames WHERE teacher_id IN (${placeholders(teacherIds)})`,
        teacherIds
      );
      deleted.accountUsernames += auT.affectedRows || 0;

      const [tRes] = await connection.query(
        `DELETE FROM teachers WHERE id IN (${placeholders(teacherIds)})`,
        teacherIds
      );
      deleted.teachers = tRes.affectedRows || 0;
    }

    if (staffIds.length) {
      const [clrS] = await connection.query(
        `DELETE FROM employee_transfer_history_clears WHERE employee_type = 'staff' AND employee_id IN (${placeholders(staffIds)})`,
        staffIds
      );
      deleted.transferHistoryClears += clrS.affectedRows || 0;

      const [trS] = await connection.query(
        `DELETE FROM transfers WHERE staff_id IN (${placeholders(staffIds)})`,
        staffIds
      );
      deleted.transfers += trS.affectedRows || 0;

      const [ecS] = await connection.query(
        `DELETE FROM employee_credentials WHERE staff_id IN (${placeholders(staffIds)})`,
        staffIds
      );
      deleted.employeeCredentials += ecS.affectedRows || 0;

      const [auS] = await connection.query(
        `DELETE FROM account_usernames WHERE staff_id IN (${placeholders(staffIds)})`,
        staffIds
      );
      deleted.accountUsernames += auS.affectedRows || 0;

      const [sRes] = await connection.query(
        `DELETE FROM staff WHERE id IN (${placeholders(staffIds)})`,
        staffIds
      );
      deleted.staff = sRes.affectedRows || 0;
    }

    if (userIds.length) {
      const [asgnRes] = await connection.query(
        `DELETE FROM school_manager_assignments WHERE user_id IN (${placeholders(userIds)})`,
        userIds
      );
      deleted.managerAssignments = asgnRes.affectedRows || 0;

      const [auU] = await connection.query(
        `DELETE FROM account_usernames WHERE user_id IN (${placeholders(userIds)})`,
        userIds
      );
      deleted.accountUsernames += auU.affectedRows || 0;

      const usernames = [...new Set(
        plan.users.map((u) => String(u.username || '').trim().toLowerCase()).filter(Boolean)
      )];
      const [logRes] = await connection.query(
        usernames.length
          ? `DELETE FROM login_logs WHERE user_id IN (${placeholders(userIds)}) OR LOWER(username) IN (${placeholders(usernames)})`
          : `DELETE FROM login_logs WHERE user_id IN (${placeholders(userIds)})`,
        usernames.length ? [...userIds, ...usernames] : userIds
      );
      deleted.loginLogs = logRes.affectedRows || 0;

      const [uRes] = await connection.query(
        `DELETE FROM users WHERE id IN (${placeholders(userIds)})`,
        userIds
      );
      deleted.users = uRes.affectedRows || 0;
    }

    const schoolIds = plan.schools.map((s) => s.id);
    if (schoolIds.length) {
      const [schRes] = await connection.query(
        `DELETE FROM schools WHERE id IN (${placeholders(schoolIds)})`,
        schoolIds
      );
      deleted.schools = schRes.affectedRows || 0;
    }

    await connection.commit();
  } catch (err) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error('Staging cleanup rollback failed:', rollbackError.message);
      }
    }
    throw err;
  } finally {
    if (connection) connection.release();
  }

  const auditRecord = {
    event: 'staging_e2e_cleanup',
    timestamp: new Date().toISOString(),
    environment: envInfo.environment,
    stagingProjectRef: envInfo.stagingProjectRef,
    actorUserId: actorUser?.id ?? null,
    actorUsername: actorUser?.username ?? null,
    attendanceDate,
    deleted,
    identifiers: {
      teacherTids: plan.teachers.map((t) => t.tid),
      staffSids: plan.staff.map((s) => s.sid),
      reportTitles: plan.reports.map((r) => r.title),
      usernames: plan.users.map((u) => u.username),
      schoolCodes: plan.schools.map((s) => s.code),
    },
    skippedDueToReferences: plan.skippedDueToReferences,
  };
  console.info('[AUDIT] staging_e2e_cleanup', JSON.stringify(auditRecord));

  return {
    deleted,
    identifiers: auditRecord.identifiers,
    skippedDueToReferences: plan.skippedDueToReferences,
  };
};

module.exports = {
  CONFIRMATION_PHRASE,
  DEFAULT_TEST_ATTENDANCE_DATE,
  PRODUCTION_PROJECT_REF,
  STAGING_PROJECT_REF,
  assertStagingCleanupEnvironment,
  buildCleanupPlan,
  executeStagingE2ECleanup,
  isDisposableTestAttendance,
  isDisposableTestReport,
  isDisposableTestSchool,
  isDisposableTestStaff,
  isDisposableTestTeacher,
  isDisposableTestUser,
  isProtectedLegitimateSchool,
  previewStagingE2ECleanup,
};
