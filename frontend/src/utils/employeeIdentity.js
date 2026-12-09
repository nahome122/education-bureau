export const normalizeEmployeeIdentity = (user) => {
  if (!user || typeof user !== 'object') return user;

  const employeeType = user.employee_type ?? user.emp_type;
  const employeeId = user.employee_id ?? user.emp_id;
  const employeeCode = user.employee_code ?? user.emp_code;

  if (employeeType == null && employeeId == null && employeeCode == null) return user;

  return {
    ...user,
    ...(employeeType != null && { employee_type: employeeType, emp_type: employeeType }),
    ...(employeeId != null && { employee_id: employeeId, emp_id: employeeId }),
    ...(employeeCode != null && { employee_code: employeeCode, emp_code: employeeCode }),
  };
};
