import { Link } from 'react-router-dom';
import { MdArrowBack, MdLock, MdWarning } from 'react-icons/md';
import './Login.css';

const ForgotPassword = () => {
  return (
    <div className="login-wrapper">
      <div className="login-watermark" aria-hidden="true" />
      <div className="login-card">
        <div className="login-form-panel">
          <div className="login-form-inner">

            {/* Logo */}
            <div className="login-logo-wrap">
              <img src="/logo.jpg" alt="Wachale Woreda" className="login-logo-img" />
            </div>

            <h1 className="login-title">Password Help</h1>
            <p className="login-subtitle">
              Self-service password recovery is not available yet. No reset code will be sent.
            </p>
            <div className="login-error">
              <MdLock />
              Contact your School Manager or Bureau Administrator for help. Administrators can
              issue temporary credentials through the account management screens; employees must
              change temporary passwords at their next sign-in.
            </div>
            <div className="login-error">
              <MdWarning />
              If you are an Administrator, contact the designated system owner through a trusted
              channel. Do not send passwords through public or shared channels.
            </div>
            <Link to="/" className="login-btn" style={{ textDecoration: 'none' }}>
              <span>Back to Login</span><MdArrowBack />
            </Link>

            <p className="login-copyright">
              © {new Date().getFullYear()} Wachale Woreda Education Bureau. All rights reserved.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
