const fs = require('node:fs');
const path = require('node:path');

const MAX_LOG_BYTES = 1024 * 1024;

class AppLogger {
  constructor(rootDir) {
    this.logDir = path.join(rootDir, 'logs');
    this.logFile = path.join(this.logDir, 'clipnest.log');
    fs.mkdirSync(this.logDir, { recursive: true });
  }

  info(event, details = {}) {
    this.write('INFO', event, details);
  }

  error(event, error, details = {}) {
    this.write('ERROR', event, {
      ...details,
      error: error instanceof Error
        ? { message: error.message, stack: error.stack, code: error.code }
        : String(error)
    });
  }

  write(level, event, details) {
    try {
      this.rotateIfNeeded();
      const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...details });
      fs.appendFileSync(this.logFile, `${line}\n`, 'utf8');
    } catch (error) {
      console.error('ClipNest logging failed:', error);
    }
  }

  rotateIfNeeded() {
    if (!fs.existsSync(this.logFile) || fs.statSync(this.logFile).size < MAX_LOG_BYTES) return;
    const previous = path.join(this.logDir, 'clipnest.previous.log');
    fs.rmSync(previous, { force: true });
    fs.renameSync(this.logFile, previous);
  }
}

module.exports = { AppLogger };
