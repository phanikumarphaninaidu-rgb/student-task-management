-- Smart Student Task Manager - AI-Based Academic Planner
-- MySQL 8.0+ Database Schema
-- Ensures strict student data isolation via student_id foreign keys.

CREATE DATABASE IF NOT EXISTS smart_student_planner
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE smart_student_planner;

CREATE TABLE IF NOT EXISTS students (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  reg_no VARCHAR(60) NOT NULL DEFAULT '',
  branch VARCHAR(120) NOT NULL DEFAULT 'CSE - Data Science',
  section VARCHAR(20) NOT NULL DEFAULT '',
  college VARCHAR(200) NOT NULL DEFAULT '',
  password_hash VARCHAR(255) NOT NULL,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS assignments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  subject VARCHAR(120) NOT NULL,
  title VARCHAR(180) NOT NULL,
  description TEXT,
  due_date DATE NOT NULL,
  priority ENUM('High', 'Medium', 'Low') NOT NULL DEFAULT 'Medium',
  status ENUM('Pending', 'In Progress', 'Submitted', 'Completed') NOT NULL DEFAULT 'Pending',
  submitted_at DATETIME NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_assign_student_due (student_id, due_date),
  CONSTRAINT fk_assign_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS examinations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  name VARCHAR(120) NOT NULL,
  subject VARCHAR(120) NOT NULL,
  exam_date DATE NOT NULL,
  exam_type ENUM('Internal', 'Semester', 'Practical') NOT NULL DEFAULT 'Internal',
  syllabus TEXT,
  topic_progress_json TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_exam_student_date (student_id, exam_date),
  CONSTRAINT fk_exam_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS daily_tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  title VARCHAR(200) NOT NULL,
  due_date DATE NOT NULL,
  priority ENUM('High', 'Medium', 'Low') NOT NULL DEFAULT 'Medium',
  done TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_task_student_due (student_id, due_date),
  CONSTRAINT fk_task_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS academic_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  title VARCHAR(180) NOT NULL,
  event_date DATE NOT NULL,
  category VARCHAR(60) NOT NULL DEFAULT 'Academic',
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_event_student_date (student_id, event_date),
  CONSTRAINT fk_event_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS study_plans (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  subject VARCHAR(120) NOT NULL,
  exam_date DATE NOT NULL,
  hours_per_day DECIMAL(4,2) NOT NULL DEFAULT 2.00,
  preparation INT NOT NULL DEFAULT 30,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_plan_student_exam (student_id, exam_date),
  CONSTRAINT fk_plan_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS study_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  plan_id INT NOT NULL,
  student_id INT NOT NULL,
  day_date DATE NOT NULL,
  topic VARCHAR(220) NOT NULL,
  difficulty ENUM('Easy', 'Medium', 'Hard') NOT NULL DEFAULT 'Medium',
  hours DECIMAL(4,2) NOT NULL DEFAULT 2.00,
  kind ENUM('topic', 'practice', 'revision') NOT NULL DEFAULT 'topic',
  done TINYINT(1) NOT NULL DEFAULT 0,
  INDEX idx_sess_plan_date (plan_id, day_date),
  INDEX idx_sess_student_date (student_id, day_date),
  CONSTRAINT fk_sess_plan FOREIGN KEY (plan_id) REFERENCES study_plans(id) ON DELETE CASCADE,
  CONSTRAINT fk_sess_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS study_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  log_date DATE NOT NULL,
  hours DECIMAL(4,2) NOT NULL DEFAULT 0.00,
  tasks_completed INT NOT NULL DEFAULT 0,
  subject VARCHAR(120) DEFAULT '',
  notes VARCHAR(255) DEFAULT '',
  INDEX idx_log_student_date (student_id, log_date),
  CONSTRAINT fk_log_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  message VARCHAR(300) NOT NULL,
  level ENUM('danger', 'warning', 'info') NOT NULL DEFAULT 'info',
  source_type VARCHAR(40) NOT NULL DEFAULT 'system',
  source_id INT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_notif_student (student_id, is_read),
  CONSTRAINT fk_notif_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS progress_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  report_date DATE NOT NULL,
  assignment_completion_pct INT NOT NULL DEFAULT 0,
  productivity_score INT NOT NULL DEFAULT 0,
  total_study_hours DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  streak_days INT NOT NULL DEFAULT 0,
  summary_json TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_report_student_date (student_id, report_date),
  CONSTRAINT fk_report_student FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
) ENGINE=InnoDB;
