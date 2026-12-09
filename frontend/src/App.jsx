import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';

import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import AppLayout from './components/layout/AppLayout';
import EmployeeLayout from './components/layout/EmployeeLayout';

// Eager entry/auth pages
import Login            from './pages/auth/Login';
import ForgotPassword   from './pages/auth/ForgotPassword';

// Lazy-loaded authenticated & secondary pages to keep the initial bundle small
const Dashboard         = lazy(() => import('./pages/dashboard/Dashboard'));
const Schools           = lazy(() => import('./pages/schools/Schools'));
const Teachers          = lazy(() => import('./pages/teachers/Teachers'));
const Staff             = lazy(() => import('./pages/staff/Staff'));
const Departments       = lazy(() => import('./pages/departments/Departments'));
const Attendance        = lazy(() => import('./pages/attendance/Attendance'));
const AttendanceSummary = lazy(() => import('./pages/attendance/AttendanceSummary'));
const Reports           = lazy(() => import('./pages/reports/Reports'));
const Transfer          = lazy(() => import('./pages/transfer/Transfer'));
const Users             = lazy(() => import('./pages/users/Users'));
const Settings          = lazy(() => import('./pages/settings/Settings'));
const Profile           = lazy(() => import('./pages/profile/Profile'));
const AccessDenied      = lazy(() => import('./pages/errors/AccessDenied'));

// Employee self-service pages
const MyDashboard       = lazy(() => import('./pages/employee/MyDashboard'));
const MyAttendance      = lazy(() => import('./pages/employee/MyAttendance'));
const AccountSettings   = lazy(() => import('./pages/employee/AccountSettings'));
const MyTransfer        = lazy(() => import('./pages/employee/MyTransfer'));

const PageLoader = () => (
  <div className="full-page-loader"><span className="spinner" /></div>
);

import './styles/variables.css';
import './styles/animations.css';
import './styles/global.css';

// ── Guards ────────────────────────────────────────────────────────────────────
// Admin/manager layout routes — redirect employees to their portal
const AdminRoute = ({ children }) => {
  const { isAuthenticated, loading, isEmployee } = useAuth();
  if (loading) return <div className="full-page-loader"><span className="spinner" /></div>;
  if (!isAuthenticated) return <Navigate to="/" replace />;
  if (isEmployee) return <Navigate to="/my/dashboard" replace />;
  return children;
};

// Employee-only layout routes — redirect admins away
const EmployeeRoute = ({ children }) => {
  const { isAuthenticated, loading, isEmployee } = useAuth();
  if (loading) return <div className="full-page-loader"><span className="spinner" /></div>;
  if (!isAuthenticated) return <Navigate to="/" replace />;
  if (!isEmployee) return <Navigate to="/dashboard" replace />;
  return children;
};

// Permission-based module guard (for admin-side routes)
const RoleRoute = ({ children, permission, adminOnly, adminOrManagerOnly }) => {
  const { canAccess, isAdmin, isSchoolManager } = useAuth();
  if (adminOnly && !isAdmin)           return <AccessDenied />;
  if (adminOrManagerOnly && !isAdmin && !isSchoolManager) return <AccessDenied />;
  if (permission && !canAccess(permission)) return <AccessDenied />;
  return children;
};

const ProfileRoute = () => {
  const { canAccess, isAdmin, isSchoolManager } = useAuth();
  if (isAdmin || isSchoolManager) return <Navigate to="/settings" replace />;
  if (!canAccess('profile')) return <AccessDenied />;
  return <Profile />;
};

// ── Routes ────────────────────────────────────────────────────────────────────
const AppRoutes = () => {
  const { isAuthenticated, isEmployee, isAdmin, isSchoolManager, mustChangePassword } = useAuth();
  const location = useLocation();

  if (isAuthenticated && mustChangePassword) {
    const passwordSettingsPath = isEmployee
      ? '/my/settings'
      : (isAdmin || isSchoolManager ? '/settings' : '/profile');
    if (location.pathname !== passwordSettingsPath) {
      return <Navigate to={`${passwordSettingsPath}?tab=password`} replace />;
    }
  }

  if (isAuthenticated && isEmployee) {
    // Redirect root to employee portal
    return (
      <Routes>
        <Route path="/" element={<Navigate to="/my/dashboard" replace />} />

        {/* Public */}
        <Route path="/forgot-password" element={<ForgotPassword />} />

        {/* Employee self-service portal */}
        <Route element={<EmployeeRoute><EmployeeLayout /></EmployeeRoute>}>
          <Route path="/my/dashboard"  element={<MyDashboard />} />
          <Route path="/my/attendance" element={<MyAttendance />} />
          <Route path="/my/transfer"   element={<MyTransfer />} />
          <Route path="/my/profile"    element={<Navigate to="/my/settings?tab=profile" replace />} />
          <Route path="/my/settings"   element={<AccountSettings />} />
        </Route>

        {/* Block all admin pages → 403 */}
        <Route path="/403" element={<AccessDenied />} />
        <Route path="*"    element={<Navigate to="/my/dashboard" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      {/* Public */}
      <Route path="/" element={isAuthenticated ? <Navigate to="/dashboard" replace /> : <Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />

      {/* Administrator / Manager / Officer layout */}
      <Route element={<AdminRoute><AppLayout /></AdminRoute>}>
        <Route path="/dashboard" element={<RoleRoute permission="dashboard"><Dashboard /></RoleRoute>} />

        {/* Admin-only */}
        <Route path="/users"       element={<RoleRoute adminOnly><Users /></RoleRoute>} />
        <Route path="/schools"     element={<RoleRoute adminOnly><Schools /></RoleRoute>} />
        <Route path="/all-schools-attendance" element={<Navigate to="/attendance" replace />} />
        <Route path="/departments" element={<RoleRoute adminOnly><Departments /></RoleRoute>} />
        <Route path="/settings"    element={<RoleRoute adminOrManagerOnly><Settings /></RoleRoute>} />

        {/* Shared by multiple roles */}
        <Route path="/teachers"           element={<RoleRoute permission="teachers"><Teachers /></RoleRoute>} />
        <Route path="/staff"              element={<RoleRoute permission="staff"><Staff /></RoleRoute>} />
        <Route path="/attendance"         element={<RoleRoute permission="attendance"><Attendance /></RoleRoute>} />
        <Route path="/attendance-summary" element={<RoleRoute permission="attendance"><AttendanceSummary /></RoleRoute>} />
        <Route path="/transfer"           element={<RoleRoute adminOnly><Transfer /></RoleRoute>} />
        <Route path="/reports"            element={<RoleRoute permission="reports"><Reports /></RoleRoute>} />
        <Route path="/profile"            element={<ProfileRoute />} />

        <Route path="/403" element={<AccessDenied />} />
        <Route path="*"    element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
};

const App = () => (
  <BrowserRouter>
    <ThemeProvider>
      <AuthProvider>
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 3500,
            style: { fontFamily: 'Inter, sans-serif', fontSize: '13px' },
          }}
        />
        <Suspense fallback={<PageLoader />}>
          <AppRoutes />
        </Suspense>
      </AuthProvider>
    </ThemeProvider>
  </BrowserRouter>
);

export default App;
