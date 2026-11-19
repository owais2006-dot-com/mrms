// Loaded before any test module so config/env.ts sees test settings.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://mrms:mrms_dev_pw@localhost:5432/mrms_test';
process.env.JWT_ACCESS_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.RATE_LIMIT_LOGIN_MAX = '100000';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mrms-test-'));
process.env.STORAGE_DIR = path.join(base, 'storage');
process.env.BACKUP_DIR = path.join(base, 'backups-local');
process.env.BACKUP_REMOTE_DIR = path.join(base, 'backups-remote');
process.env.BACKUP_ENCRYPTION_KEY = 'test-backup-key-0123456789-abcdef';
process.env.SCHEDULER = 'off';
