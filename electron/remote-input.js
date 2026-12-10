const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const VALID_KINDS = new Set(['move', 'down', 'up', 'wheel', 'keydown', 'keyup', 'release']);
const MAX_KEY_LENGTH = 32;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeInputEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind;
  if (typeof kind !== 'string' || !VALID_KINDS.has(kind)) return null;

  if (kind === 'move') {
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { kind: 'move', x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
  }

  if (kind === 'down' || kind === 'up') {
    const button = Number(raw.button);
    if (!Number.isInteger(button) || button < 0 || button > 2) return null;
    return { kind, button };
  }

  if (kind === 'wheel') {
    const dx = Number(raw.dx ?? 0);
    const dy = Number(raw.dy ?? 0);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    if (dx === 0 && dy === 0) return null;
    return {
      kind: 'wheel',
      dx: clamp(dx, -1000, 1000),
      dy: clamp(dy, -1000, 1000)
    };
  }

  if (kind === 'keydown' || kind === 'keyup') {
    const key = typeof raw.key === 'string' ? raw.key.slice(0, MAX_KEY_LENGTH) : '';
    const code = typeof raw.code === 'string' ? raw.code.slice(0, MAX_KEY_LENGTH) : '';
    if (!key && !code) return null;
    return { kind, key, code };
  }

  return { kind: 'release' };
}

function commandSucceeds(cmd, args) {
  try {
    const res = spawnSync(cmd, args, {
      stdio: 'ignore',
      timeout: 3000,
      shell: false
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

function detectBackend(env = process.env, platform = process.platform) {
  if (platform === 'linux') {
    const isWayland = Boolean(env.WAYLAND_DISPLAY) || env.XDG_SESSION_TYPE === 'wayland';
    if (isWayland) {
      if (commandSucceeds('python3', ['-c', 'import gi; gi.require_version("Gio", "2.0"); from gi.repository import Gio, GLib'])) {
        return { available: true, backend: 'wayland-portal' };
      }
      return { available: false, backend: 'unsupported', reason: 'missing_python_gi' };
    }
    if (env.DISPLAY) {
      if (commandSucceeds('python3', ['-c', 'import ctypes; ctypes.cdll.LoadLibrary("libX11.so.6"); ctypes.cdll.LoadLibrary("libXtst.so.6")'])) {
        return { available: true, backend: 'x11-xtest' };
      }
      return { available: false, backend: 'unsupported', reason: 'missing_x11_xtst' };
    }
    return { available: false, backend: 'unsupported', reason: 'no_display_server' };
  }

  if (platform === 'win32') {
    return { available: true, backend: 'windows-sendinput' };
  }

  return { available: false, backend: 'unsupported', reason: `unsupported_platform_${platform}` };
}

function createRemoteInputController({ getScreenSize, onStateChange } = {}) {
  const capability = detectBackend();
  let child = null;
  let enabled = false;
  let enablingPromise = null;
  let activeBackend = capability.backend;

  function notifyState(reason = '') {
    if (typeof onStateChange === 'function') {
      try {
        onStateChange({
          available: capability.available,
          enabled,
          backend: activeBackend,
          reason
        });
      } catch {}
    }
  }

  function getStatus() {
    return {
      available: capability.available,
      enabled,
      backend: activeBackend,
      reason: capability.reason || ''
    };
  }

  function cleanupProcess(proc) {
    if (!proc) return;
    try {
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.write('{"kind":"close"}\n');
        proc.stdin.end();
      }
    } catch {}
    setTimeout(() => {
      try {
        if (!proc.killed) proc.kill('SIGTERM');
      } catch {}
    }, 250).unref?.();
  }

  function disable(reason = 'disabled') {
    const proc = child;
    child = null;
    const wasEnabled = enabled;
    enabled = false;
    enablingPromise = null;
    if (proc) cleanupProcess(proc);
    if (wasEnabled) notifyState(reason);
    return { ok: true, enabled: false };
  }

  async function enable() {
    if (!capability.available) {
      return { ok: false, error: capability.reason || 'UNSUPPORTED', backend: capability.backend };
    }
    if (enabled && child && !child.killed) {
      return { ok: true, enabled: true, backend: activeBackend };
    }
    if (enablingPromise) return enablingPromise;

    enablingPromise = new Promise(resolve => {
      const size = typeof getScreenSize === 'function' ? getScreenSize() : { width: 1920, height: 1080 };
      const width = Math.max(1, Math.round(size?.width || 1920));
      const height = Math.max(1, Math.round(size?.height || 1080));

      let proc;
      try {
        if (capability.backend === 'wayland-portal') {
          const script = fs.readFileSync(path.join(__dirname, 'wayland-remote-input.py'), 'utf8');
          proc = spawn('python3', ['-u', '-c', script, String(width), String(height)], {
            stdio: ['pipe', 'pipe', 'pipe'],
            shell: false
          });
        } else if (capability.backend === 'x11-xtest') {
          const script = fs.readFileSync(path.join(__dirname, 'x11-remote-input.py'), 'utf8');
          proc = spawn('python3', ['-u', '-c', script, String(width), String(height)], {
            stdio: ['pipe', 'pipe', 'pipe'],
            shell: false
          });
        } else if (capability.backend === 'windows-sendinput') {
          const script = fs.readFileSync(path.join(__dirname, 'win-remote-input.ps1'), 'utf8');
          const encoded = Buffer.from(script, 'utf16le').toString('base64');
          proc = spawn('powershell.exe', [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-EncodedCommand',
            encoded
          ], {
            stdio: ['pipe', 'pipe', 'pipe'],
            shell: false,
            windowsHide: true
          });
        } else {
          enablingPromise = null;
          resolve({ ok: false, error: 'UNSUPPORTED', backend: capability.backend });
          return;
        }
      } catch (error) {
        enablingPromise = null;
        resolve({ ok: false, error: error.message || 'SPAWN_FAILED', backend: capability.backend });
        return;
      }

      child = proc;
      let settled = false;
      let stdoutBuffer = '';
      let stderrText = '';

      const finish = result => {
        if (settled) return;
        settled = true;
        clearTimeout(startupTimer);
        enablingPromise = null;
        if (!result.ok && child === proc) {
          child = null;
          enabled = false;
          cleanupProcess(proc);
        }
        resolve(result);
      };

      const startupTimeoutMs = capability.backend === 'wayland-portal' ? 125000 : 10000;
      const startupTimer = setTimeout(() => {
        finish({ ok: false, error: 'STARTUP_TIMEOUT', backend: capability.backend });
      }, startupTimeoutMs);

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', chunk => {
        stdoutBuffer += chunk;
        let idx;
        while ((idx = stdoutBuffer.indexOf('\n')) !== -1) {
          const line = stdoutBuffer.slice(0, idx).trim();
          stdoutBuffer = stdoutBuffer.slice(idx + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.type === 'ready') {
            if (child === proc) {
              enabled = true;
              activeBackend = msg.backend || capability.backend;
              notifyState('enabled');
              finish({ ok: true, enabled: true, backend: activeBackend });
            }
          } else if (msg.type === 'error') {
            finish({ ok: false, error: msg.error || 'HELPER_ERROR', backend: capability.backend });
          } else if (msg.type === 'closed') {
            if (child === proc) {
              child = null;
              enabled = false;
              notifyState(msg.reason || 'closed');
            }
          }
        }
      });

      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', chunk => {
        if (stderrText.length < 2000) stderrText += chunk;
      });

      proc.on('error', error => {
        if (child === proc) {
          child = null;
          const wasEnabled = enabled;
          enabled = false;
          if (wasEnabled) notifyState('process_error');
        }
        finish({ ok: false, error: error.message || 'PROCESS_ERROR', backend: capability.backend });
      });

      proc.on('exit', code => {
        if (child === proc) {
          child = null;
          const wasEnabled = enabled;
          enabled = false;
          if (wasEnabled) notifyState('process_exited');
        }
        if (!settled) {
          finish({
            ok: false,
            error: stderrText.trim() || `EXITED_${code}`,
            backend: capability.backend
          });
        }
      });
    });

    return enablingPromise;
  }

  function inject(rawEvent) {
    if (!enabled || !child || !child.stdin || child.stdin.destroyed) return false;
    const sanitized = sanitizeInputEvent(rawEvent);
    if (!sanitized) return false;
    try {
      child.stdin.write(JSON.stringify(sanitized) + '\n');
      return true;
    } catch {
      return false;
    }
  }

  return {
    getStatus,
    enable,
    disable,
    inject
  };
}

module.exports = {
  createRemoteInputController,
  sanitizeInputEvent,
  detectBackend
};
