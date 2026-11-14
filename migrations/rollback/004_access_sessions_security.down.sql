DROP TABLE IF EXISTS security_reports;
DROP TABLE IF EXISTS auth_sessions;
DROP INDEX IF EXISTS idx_users_role;
ALTER TABLE users DROP COLUMN role;
