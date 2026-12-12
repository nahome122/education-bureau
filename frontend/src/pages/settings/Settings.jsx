import React, { useState, useEffect, useCallback } from 'react';
import { MdCleaningServices, MdRefresh, MdWarningAmber } from 'react-icons/md';
import toast from 'react-hot-toast';
import Profile from '../profile/Profile';
import { useAuth } from '../../context/AuthContext';
import { getStagingE2ECleanupPreview, executeStagingE2ECleanup } from '../../utils/apiCall';
import './Settings.css';

const REQUIRED_CONFIRMATION = 'CLEANUP STAGING E2E';

const Settings = () => {
  const { isAdmin } = useAuth();
  const [attendanceDate, setAttendanceDate] = useState('2026-12-12');
  const [available, setAvailable] = useState(false);
  const [preview, setPreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [lastResult, setLastResult] = useState(null);

  const loadPreview = useCallback(async (targetDate) => {
    if (!isAdmin) return;
    setLoadingPreview(true);
    try {
      const { data } = await getStagingE2ECleanupPreview({ attendance_date: targetDate });
      if (data?.success && data?.available) {
        setAvailable(true);
        setPreview(data.data);
      } else {
        setAvailable(false);
        setPreview(null);
      }
    } catch {
      setAvailable(false);
      setPreview(null);
    } finally {
      setLoadingPreview(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) loadPreview(attendanceDate);
  }, [isAdmin, attendanceDate, loadPreview]);

  const totalTargets = preview
    ? (preview.counts.teachers || 0) +
      (preview.counts.staff || 0) +
      (preview.counts.reports || 0) +
      (preview.counts.storageObjects || 0) +
      (preview.counts.attendance || 0) +
      (preview.counts.managerAssignments || 0) +
      (preview.counts.users || 0) +
      (preview.counts.schools || 0)
    : 0;

  const canExecute =
    confirmChecked &&
    confirmText.trim() === REQUIRED_CONFIRMATION &&
    totalTargets > 0 &&
    !executing;

  const handleExecuteCleanup = async (event) => {
    event.preventDefault();
    if (!canExecute) return;
    setExecuting(true);
    try {
      const { data } = await executeStagingE2ECleanup({
        attendance_date: attendanceDate,
        confirm: true,
        confirmation_text: confirmText.trim(),
      });
      if (data?.success) {
        setLastResult(data.data);
        setConfirmOpen(false);
        setConfirmText('');
        setConfirmChecked(false);
        toast.success('Staging E2E test records cleaned up.');
        await loadPreview(attendanceDate);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Staging cleanup failed.');
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="settings-page">
      <Profile pageTitle="Settings" />

      {isAdmin && available && preview && (
        <section className="card settings-card mt-lg" aria-label="Staging E2E Cleanup">
          <div className="settings-card-heading">
            <div className="settings-icon warning"><MdCleaningServices /></div>
            <div>
              <h2>Staging E2E Cleanup</h2>
              <p>Administrator &amp; Staging Preview only. Removes identified <code>E2E_TEST_*</code> records and their private report attachments in FK order without affecting legitimate records.</p>
            </div>
            <button
              type="button"
              className="btn btn-outline btn-sm settings-refresh"
              onClick={() => loadPreview(attendanceDate)}
              disabled={loadingPreview}
            >
              <MdRefresh /> Refresh Preview
            </button>
          </div>

          <div className="form-group mb-md" style={{ maxWidth: 240 }}>
            <label className="form-label" htmlFor="staging-cleanup-date">Test attendance date</label>
            <input
              id="staging-cleanup-date"
              type="date"
              className="form-control"
              value={attendanceDate}
              onChange={(e) => {
                setAttendanceDate(e.target.value);
                setConfirmOpen(false);
              }}
            />
          </div>

          <div className="settings-info-list">
            <div className="settings-info-row">
              <span>Test teachers (E2E-* / E2E_TEST_*)</span>
              <strong>{preview.counts.teachers} {preview.targets.teachers.map((t) => t.tid).join(', ')}</strong>
            </div>
            <div className="settings-info-row">
              <span>Test staff (E2E-* / E2E_TEST_*)</span>
              <strong>{preview.counts.staff} {preview.targets.staff.map((s) => s.sid).join(', ')}</strong>
            </div>
            <div className="settings-info-row">
              <span>Test reports (E2E_TEST_Report_*)</span>
              <strong>{preview.counts.reports} {preview.targets.reports.map((r) => r.title).join(', ')}</strong>
            </div>
            <div className="settings-info-row">
              <span>Private report storage objects</span>
              <strong>{preview.counts.storageObjects}</strong>
            </div>
            <div className="settings-info-row">
              <span>Test attendance rows ({preview.attendanceDate})</span>
              <strong>{preview.counts.attendance}</strong>
            </div>
            <div className="settings-info-row">
              <span>Test manager users (e2e.mgr.* / @test.invalid)</span>
              <strong>{preview.counts.users} {preview.targets.users.map((u) => u.username).join(', ')}</strong>
            </div>
            <div className="settings-info-row">
              <span>Test schools (E2E-* / E2E_TEST_*)</span>
              <strong>{preview.counts.schools} {preview.targets.schools.map((s) => s.code).join(', ')}</strong>
            </div>
          </div>

          {(preview.skippedDueToReferences.userIds.length > 0 || preview.skippedDueToReferences.schoolIds.length > 0) && (
            <div className="settings-error-panel" role="status">
              <MdWarningAmber />
              <span>
                Some test accounts or schools have non-test references and will be preserved to protect referential integrity.
              </span>
            </div>
          )}

          {lastResult && (
            <div className="settings-current" role="status">
              <span>Last cleanup deleted</span>
              <strong>
                Reports: {lastResult.deleted.reports}, Storage: {lastResult.deleted.storageObjects}, Attendance: {lastResult.deleted.attendance}, Teachers: {lastResult.deleted.teachers}, Users: {lastResult.deleted.users}, Schools: {lastResult.deleted.schools}
              </strong>
            </div>
          )}

          {!confirmOpen ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={totalTargets === 0 || loadingPreview}
              onClick={() => setConfirmOpen(true)}
            >
              Review &amp; Confirm Cleanup ({totalTargets})
            </button>
          ) : (
            <form onSubmit={handleExecuteCleanup} className="settings-form" style={{ marginTop: 12 }}>
              <div className="settings-error-panel">
                <MdWarningAmber />
                <span>
                  This permanently deletes the matched Staging E2E records and private Storage attachments listed above. Legitimate records such as <code>sc001</code> / <code>adama</code> are never matched.
                </span>
              </div>
              <div className="form-group" style={{ maxWidth: 340 }}>
                <label className="form-label" htmlFor="staging-cleanup-confirm-text">
                  Type <code>{REQUIRED_CONFIRMATION}</code> to confirm
                </label>
                <input
                  id="staging-cleanup-confirm-text"
                  type="text"
                  className="form-control"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder={REQUIRED_CONFIRMATION}
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                />
                <span>I confirm these disposable Staging E2E records should be permanently removed.</span>
              </label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="submit" className="btn btn-danger" disabled={!canExecute}>
                  {executing ? 'Cleaning up…' : 'Execute Staging Cleanup'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setConfirmOpen(false);
                    setConfirmText('');
                    setConfirmChecked(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  );
};

export default Settings;
