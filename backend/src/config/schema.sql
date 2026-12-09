-- ============================================================
-- Teacher & Staff Management System — Database Schema
-- ============================================================
CREATE DATABASE IF NOT EXISTS tsms_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE tsms_db;

-- ----------------------- roles ---------------------------
CREATE TABLE IF NOT EXISTS roles (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(50)  NOT NULL UNIQUE,
  label       VARCHAR(100) NOT NULL,
  permissions JSON         NOT NULL DEFAULT ('[]'),
  created_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

-- ----------------------- schools ---------------------------
CREATE TABLE IF NOT EXISTS schools (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(20)  NOT NULL UNIQUE,
  name        VARCHAR(200) NOT NULL,
  principal   VARCHAR(150),
  phone       VARCHAR(30),
  email       VARCHAR(150),
  address     VARCHAR(255),
  type        ENUM('Primary','Secondary','Preparatory','TVET','Other') DEFAULT 'Primary',
  status      ENUM('Active','Inactive') DEFAULT 'Active',
  teachers    INT DEFAULT 0,
  staff_count INT DEFAULT 0,
  students    INT DEFAULT 0,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ----------------------- departments -----------------------
CREATE TABLE IF NOT EXISTS departments (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(100) NOT NULL,
  head        VARCHAR(150),
  description TEXT,
  school_id   INT,
  status      ENUM('Active','Inactive') DEFAULT 'Active',
  color       VARCHAR(20) DEFAULT '#2563EB',
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE SET NULL
);

-- ----------------------- positions -----------------------
CREATE TABLE IF NOT EXISTS positions (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  title       VARCHAR(100) NOT NULL,
  department_id INT,
  description TEXT,
  status      ENUM('Active','Inactive') DEFAULT 'Active',
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL
);

-- ----------------------- users ---------------------------
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  full_name     VARCHAR(150) NOT NULL,
  username      VARCHAR(80)  NOT NULL UNIQUE,
  email         VARCHAR(150) NOT NULL UNIQUE,
  phone         VARCHAR(30),
  password_hash VARCHAR(255) NOT NULL,
  role_id       INT          NOT NULL,
  permission_matrix JSON     DEFAULT NULL,
  must_change_password TINYINT(1) NOT NULL DEFAULT 0,
  school_id     INT,
  department_id INT,
  status        ENUM('Active','Inactive') DEFAULT 'Active',
  last_login    TIMESTAMP    NULL,
  created_by    INT          NULL,
  created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (role_id)       REFERENCES roles(id),
  FOREIGN KEY (school_id)     REFERENCES schools(id)     ON DELETE SET NULL,
  FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by)    REFERENCES users(id)       ON DELETE SET NULL
);

-- ----------------------- teachers ---------------------------
CREATE TABLE IF NOT EXISTS teachers (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  tid             VARCHAR(20)  NOT NULL UNIQUE,
  name            VARCHAR(150) NOT NULL,
  gender          ENUM('Male','Female','Other') DEFAULT 'Male',
  dob             DATE,
  phone           VARCHAR(30),
  email           VARCHAR(150),
  qualification   VARCHAR(200),
  department_id   INT,
  school_id       INT,
  subjects        JSON DEFAULT ('[]'),
  position        VARCHAR(100),
  type            ENUM('Permanent','Contract','Temporary') DEFAULT 'Permanent',
  salary          DECIMAL(12,2) DEFAULT 0,
  experience      INT DEFAULT 0,
  joining         DATE,
  status          ENUM('Active','Inactive','On Leave') DEFAULT 'Active',
  semester1_score DECIMAL(5,2) DEFAULT 0,
  semester2_score DECIMAL(5,2) DEFAULT 0,
  custom_username VARCHAR(80) DEFAULT NULL,
  created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  FOREIGN KEY (school_id)     REFERENCES schools(id)     ON DELETE SET NULL
);

-- ----------------------- staff ---------------------------
CREATE TABLE IF NOT EXISTS staff (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  sid             VARCHAR(20)  NOT NULL UNIQUE,
  name            VARCHAR(150) NOT NULL,
  gender          ENUM('Male','Female','Other') DEFAULT 'Male',
  phone           VARCHAR(30),
  email           VARCHAR(150),
  position        VARCHAR(100),
  department_id   INT,
  school_id       INT,
  salary          DECIMAL(12,2) DEFAULT 0,
  joining         DATE,
  status          ENUM('Active','Inactive','On Leave') DEFAULT 'Active',
  custom_username VARCHAR(80) DEFAULT NULL,
  created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  FOREIGN KEY (school_id)     REFERENCES schools(id)     ON DELETE SET NULL
);

-- ----------------------- employee_credentials ---------------------------
CREATE TABLE IF NOT EXISTS account_usernames (
  username_normalized VARCHAR(80) NOT NULL PRIMARY KEY,
  user_id INT NULL UNIQUE,
  teacher_id INT NULL UNIQUE,
  staff_id INT NULL UNIQUE,
  CHECK (
    username_normalized = LOWER(TRIM(username_normalized)) AND
    CHAR_LENGTH(username_normalized) BETWEEN 3 AND 80
  ),
  CHECK (
    (user_id IS NOT NULL AND teacher_id IS NULL AND staff_id IS NULL) OR
    (user_id IS NULL AND teacher_id IS NOT NULL AND staff_id IS NULL) OR
    (user_id IS NULL AND teacher_id IS NULL AND staff_id IS NOT NULL)
  ),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
  FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS employee_credentials (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  teacher_id    INT NULL UNIQUE,
  staff_id      INT NULL UNIQUE,
  username      VARCHAR(80) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  must_change_password TINYINT(1) NOT NULL DEFAULT 1,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
  FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE,
  CHECK (
    (teacher_id IS NOT NULL AND staff_id IS NULL) OR
    (teacher_id IS NULL AND staff_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS auth_rate_limit_buckets (
  bucket_key CHAR(64) NOT NULL PRIMARY KEY,
  hit_count INT NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  KEY auth_rate_limit_expiry_idx (expires_at)
);

-- ----------------------- attendance ---------------------------
CREATE TABLE IF NOT EXISTS attendance (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  employee_id   INT          NOT NULL,
  employee_type ENUM('teacher','staff') NOT NULL,
  school_id     INT          NULL,
  date          DATE         NOT NULL,
  status        ENUM('Present','Absent','Late','On Leave','Holiday') DEFAULT 'Present',
  check_in      TIME,
  check_out     TIME,
  note          TEXT,
  marked_by     INT,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_attendance (employee_id, employee_type, date),
  KEY idx_attendance_school_date_type (school_id, date, employee_type),
  FOREIGN KEY (marked_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE SET NULL
);

-- ----------------------- login_logs ---------------------------
CREATE TABLE IF NOT EXISTS login_logs (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT,
  username   VARCHAR(80),
  ip_address VARCHAR(45),
  user_agent TEXT,
  status     ENUM('success','failed') DEFAULT 'success',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- ----------------------- transfers ---------------------------
CREATE TABLE IF NOT EXISTS transfers (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  teacher_id       INT          NULL,
  staff_id         INT          NULL,
  employee_type    ENUM('teacher','staff') NOT NULL DEFAULT 'teacher',
  requested_employee_type ENUM('teacher','staff') DEFAULT NULL,
  requested_employee_id   INT DEFAULT NULL,
  teacher_name     VARCHAR(150),
  teacher_tid      VARCHAR(20),
  from_school_id   INT,
  from_school_name VARCHAR(200),
  to_school_id     INT,
  to_school_name   VARCHAR(200),
  status           ENUM('Pending','Approved','Rejected') DEFAULT 'Pending',
  request_date     DATE,
  approved_date    DATE,
  reason           TEXT,
  notes            TEXT,
  requested_by     INT,
  approved_by      INT,
  created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id)   REFERENCES teachers(id) ON DELETE CASCADE,
  FOREIGN KEY (staff_id)     REFERENCES staff(id)    ON DELETE CASCADE,
  FOREIGN KEY (from_school_id) REFERENCES schools(id) ON DELETE SET NULL,
  FOREIGN KEY (to_school_id)   REFERENCES schools(id) ON DELETE SET NULL,
  FOREIGN KEY (requested_by)   REFERENCES users(id)   ON DELETE SET NULL,
  FOREIGN KEY (approved_by)    REFERENCES users(id)   ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS employee_transfer_history_clears (
  employee_type ENUM('teacher', 'staff') NOT NULL,
  employee_id INT NOT NULL,
  cleared_through_id INT NOT NULL DEFAULT 0,
  cleared_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (employee_type, employee_id)
) ENGINE=InnoDB;

-- ============================================================
-- Seed: Roles
-- ============================================================
INSERT IGNORE INTO roles (id, name, label, permissions) VALUES
(1, 'Administrator', 'Administrator',
 '["*"]'),
(2, 'SchoolManager', 'School Manager',
 '["dashboard","teachers","staff","attendance","reports","profile","id-cards"]'),
(3, 'AttendanceOfficer', 'Attendance Officer',
 '["dashboard","attendance","teachers","reports","profile","id-cards"]');

-- ============================================================
-- Seed: Schools
-- ============================================================
INSERT IGNORE INTO schools (id, code, name, principal, phone, email, address, type, status, teachers, staff_count, students) VALUES
(1,'SCH001','Wachale Primary School','Ato Abebe Tadesse','+251911234567','Wachale@edu.gov.et','Wachale Woreda','Primary','Active',48,22,1240),
(2,'SCH002','Lemlem Primary School','Ato Kebede Alemu','+251922345678','lemlem@edu.gov.et','Wachale Woreda','Primary','Active',36,18,980),
(3,'SCH003','Ayat Primary School','W/ro Tigist Haile','+251933456789','ayat@edu.gov.et','Wachale Woreda','Primary','Active',42,20,860),
(4,'SCH004','Goro Primary School','Ato Mulugeta Bekele','+251944567890','goro@edu.gov.et','Wachale Woreda','Primary','Active',54,28,1100),
(5,'SCH005','Abebe Ker Primary School','Dr. Fatuma Ahmed','+251955678901','abekeeper@edu.gov.et','Wachale Woreda','Primary','Active',38,16,750);

-- ============================================================
-- Seed: Departments
-- ============================================================
INSERT IGNORE INTO departments (id, name, head, description, status, color) VALUES
(1,'Mathematics','Dr. Abebe Tadesse','Mathematics and Applied Sciences','Active','#2563EB'),
(2,'Sciences','Ato Kebede Alemu','Natural Sciences','Active','#10B981'),
(3,'Languages','W/ro Tigist Haile','Languages and Literature','Active','#8B5CF6'),
(4,'Social Studies','Ato Mulugeta Bekele','History, Civics, Geography','Active','#F59E0B'),
(5,'Administration','Dr. Fatuma Ahmed','School Administration','Active','#EF4444'),
(6,'Finance','Ato Samuel Girma','Accounting & Finance','Active','#06B6D4');

INSERT IGNORE INTO account_usernames (username_normalized, user_id)
SELECT LOWER(TRIM(username)), id
FROM users
WHERE username IS NOT NULL AND TRIM(username) <> '';
