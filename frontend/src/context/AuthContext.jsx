import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authLogin as callLogin, changeEmployeePw, changeUsernameApi } from '../utils/apiCall';
import api from '../utils/api';
import { DEFAULT_PERMISSION_MATRIX } from '../utils/mockData';
import { normalizeEmployeeIdentity } from '../utils/employeeIdentity';

const AuthContext = createContext(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};

export const AuthProvider = ({ children }) => {
  const [user,    setUser]    = useState(null);
  const [token,   setToken]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [isMock,  setIsMock]  = useState(false);

  const applyEmpProfileOverride = useCallback((u) => {
    const normalizedUser = normalizeEmployeeIdentity(u);
    const empType = normalizedUser?.employee_type;
    const empId = normalizedUser?.employee_id;
    if (!empType || empId == null) return normalizedUser;
    try {
      const saved = localStorage.getItem(`tsms_emp_profile_${empType}_${empId}`);
      if (!saved) return normalizedUser;
      const override = JSON.parse(saved);
      const { full_name, phone, email, gender, dob, address, bio, username, school_id, school_name } = override;
      return {
        ...normalizedUser, full_name, phone, email, gender, dob, address, bio,
        ...(Object.hasOwn(override, 'school_id') ? { school_id } : {}),
        ...(Object.hasOwn(override, 'school_name') ? { school_name } : {}),
        ...(username ? { username } : {}),
      };
    } catch { return normalizedUser; }
  }, []);

  // Re-hydrate session on mount
  useEffect(() => {
    const storedToken = localStorage.getItem('tsms_token') || sessionStorage.getItem('tsms_token');
    const storedUser  = localStorage.getItem('tsms_user')  || sessionStorage.getItem('tsms_user');
    if (storedToken && storedUser) {
      try {
        setToken(storedToken);
        const parsed = applyEmpProfileOverride(JSON.parse(storedUser));
        setUser(parsed);
        if (storedToken.startsWith('mock-token-')) setIsMock(true);
      } catch { /* ignore corrupt data */ }
    }
    setLoading(false);
  }, [applyEmpProfileOverride]);

  const login = useCallback(async (username, password, remember = false) => {
    try {
      const response = await callLogin(username, password);
      const data = response.data;
      if (!data.success) return { success: false, message: data.message || 'Login failed.' };

      const storage = remember ? localStorage : sessionStorage;
      const hydratedUser = applyEmpProfileOverride(data.user);
      storage.setItem('tsms_token', data.token);
      storage.setItem('tsms_user',  JSON.stringify(hydratedUser));
      setToken(data.token);
      setUser(hydratedUser);
      setIsMock(data.token.startsWith('mock-token-'));
      return { success: true, user: hydratedUser };
    } catch (err) {
      return { success: false, message: err.response?.data?.message || 'Login failed. Please check your credentials.' };
    }
  }, [applyEmpProfileOverride]);

  const logout = useCallback(() => {
    const activeToken = token || localStorage.getItem('tsms_token') || sessionStorage.getItem('tsms_token');
    if (activeToken && !isMock) {
      api.post(
        '/auth/logout',
        {},
        { headers: { Authorization: `Bearer ${activeToken}` } }
      ).catch((err) => {
        console.error('Could not record logout:', err.response?.data?.message || err.message);
      });
    }
    setUser(null);
    setToken(null);
    setIsMock(false);
    localStorage.removeItem('tsms_token');
    localStorage.removeItem('tsms_user');
    sessionStorage.removeItem('tsms_token');
    sessionStorage.removeItem('tsms_user');
  }, [isMock, token]);

  const changePassword = useCallback(async (current_password, new_password) => {
    if (isMock) {
      try {
        const { data } = await changeEmployeePw(user?.username, current_password, new_password);
        if (data.success) {
          // Clear must_change_password from session
          const updated = { ...user, must_change_password: false };
          refreshUser(updated);
        }
        return data;
      } catch (err) {
        return { success: false, message: err.response?.data?.message || 'Failed to change password.' };
      }
    }
    try {
      const { data } = await api.post('/auth/change-password', { current_password, new_password });
      if (data.success) {
        const updated = { ...user, must_change_password: false };
        refreshUser(updated);
      }
      return data;
    } catch (err) {
      return { success: false, message: err.response?.data?.message || 'Server error.' };
    }
  }, [isMock, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshUser = useCallback((updatedUser) => {
    const normalizedUser = normalizeEmployeeIdentity(updatedUser);
    const inLocal   = !!localStorage.getItem('tsms_token');
    const inSession = !!sessionStorage.getItem('tsms_token');
    const json = JSON.stringify(normalizedUser);
    if (inLocal)   localStorage.setItem('tsms_user',   json);
    if (inSession) sessionStorage.setItem('tsms_user', json);
    const empType = normalizedUser?.employee_type;
    const empId   = normalizedUser?.employee_id;
    if (empType && empId != null) {
      localStorage.setItem(`tsms_emp_profile_${empType}_${empId}`, json);
    }
    setUser(normalizedUser);
  }, []);

  const changeUsername = useCallback(async (new_username) => {
    if (!new_username || new_username.length < 3) {
      return { success: false, message: 'Username must be at least 3 characters.' };
    }
    const trimmed = new_username.trim().toLowerCase();
    if (trimmed === user?.username?.toLowerCase()) {
      return { success: false, message: 'New username must be different from current.' };
    }
    try {
      const { data } = await changeUsernameApi(user, trimmed);
      if (data.success) {
        const updatedUser = data.user ? { ...user, ...data.user } : { ...user, username: trimmed };
        refreshUser(updatedUser);
      }
      return data;
    } catch (err) {
      return { success: false, message: err.response?.data?.message || 'Failed to change username.' };
    }
  }, [user, refreshUser]);

  const clearMustChangePassword = useCallback(() => {
    if (!user) return;
    const updated = { ...user, must_change_password: false };
    refreshUser(updated);
  }, [user, refreshUser]);

  // ── Fine-grained permission check (module + action) ────────────────────────
  const usePermissionCheck = useCallback((module, action = 'view') => {
    if (!user) return false;
    // Admin always has full access
    const perms = user.permissions || [];
    if (perms.includes('*')) return true;

    // Check custom permission_matrix stored on user object
    const matrix = user.permission_matrix;
    if (matrix && matrix[module]) {
      return !!matrix[module][action];
    }

    // Fall back to role defaults
    const roleName = user.role_name || '';
    const defaults = DEFAULT_PERMISSION_MATRIX[roleName];
    if (defaults && defaults[module]) {
      return !!defaults[module][action];
    }
    return false;
  }, [user]);

  const hasPermission = useCallback((perm) => {
    if (!user) return false;
    const perms = user.permissions || [];
    return perms.includes('*') || perms.includes(perm);
  }, [user]);

  const canAccess = useCallback((page) => {
    if (!user) return false;
    const perms = user.permissions || [];
    if (perms.includes('*')) return true;
    const matrix = user.permission_matrix;
    if (matrix && Object.hasOwn(matrix, page)) return !!matrix[page]?.view;
    const defaults = DEFAULT_PERMISSION_MATRIX[user.role_name || ''];
    return defaults?.[page]?.view ?? perms.includes(page);
  }, [user]);

  const isAdmin         = user?.role_name === 'Administrator';
  const isSchoolManager = user?.role_name === 'SchoolManager';
  const isOfficer       = user?.role_name === 'AttendanceOfficer';
  const isEmployee      = user?.role_name === 'Teacher' || user?.role_name === 'Staff';
  const isOwnRecord     = (empType, empCode) => {
    const identity = normalizeEmployeeIdentity(user);
    return isEmployee &&
      identity?.employee_type === empType &&
      String(identity?.employee_code) === String(empCode);
  };

  const mustChangePassword = !!user?.must_change_password;

  return (
    <AuthContext.Provider value={{
      user, token, loading, isMock,
      login, logout, changePassword, changeUsername, refreshUser,
      clearMustChangePassword, mustChangePassword,
      hasPermission, canAccess, usePermissionCheck,
      isAuthenticated: !!user,
      isAdmin, isSchoolManager, isOfficer, isEmployee, isOwnRecord,
    }}>
      {children}
    </AuthContext.Provider>
  );
};
