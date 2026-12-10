import json
import os
import secrets
import signal
import sys
import threading
import gi

gi.require_version('Gio', '2.0')
gi.require_version('GLib', '2.0')
from gi.repository import Gio, GLib  # noqa: E402

PORTAL_BUS = 'org.freedesktop.portal.Desktop'
PORTAL_PATH = '/org/freedesktop/portal/desktop'
REQUEST_IFACE = 'org.freedesktop.portal.Request'
SESSION_IFACE = 'org.freedesktop.portal.Session'
REMOTE_DESKTOP_IFACE = 'org.freedesktop.portal.RemoteDesktop'
SCREENCAST_IFACE = 'org.freedesktop.portal.ScreenCast'

# Linux evdev mouse button codes
BUTTON_MAP = {
    0: 272,  # BTN_LEFT
    1: 274,  # BTN_MIDDLE
    2: 273,  # BTN_RIGHT
}

SPECIAL_KEYSYMS = {
    'Backspace': 0xFF08,
    'Tab': 0xFF09,
    'Enter': 0xFF0D,
    'Pause': 0xFF13,
    'ScrollLock': 0xFF14,
    'Escape': 0xFF1B,
    'Delete': 0xFFFF,
    'Home': 0xFF50,
    'ArrowLeft': 0xFF51,
    'ArrowUp': 0xFF52,
    'ArrowRight': 0xFF53,
    'ArrowDown': 0xFF54,
    'PageUp': 0xFF55,
    'PageDown': 0xFF56,
    'End': 0xFF57,
    'PrintScreen': 0xFF61,
    'Insert': 0xFF63,
    'ContextMenu': 0xFF67,
    'NumLock': 0xFF7F,
    'F1': 0xFFBE,
    'F2': 0xFFBF,
    'F3': 0xFFC0,
    'F4': 0xFFC1,
    'F5': 0xFFC2,
    'F6': 0xFFC3,
    'F7': 0xFFC4,
    'F8': 0xFFC5,
    'F9': 0xFFC6,
    'F10': 0xFFC7,
    'F11': 0xFFC8,
    'F12': 0xFFC9,
    'Shift': 0xFFE1,
    'Control': 0xFFE3,
    'CapsLock': 0xFFE5,
    'Alt': 0xFFE9,
    'Meta': 0xFFEB,
    'AltGraph': 0xFE03,
    ' ': 0x0020,
    'Spacebar': 0x0020,
}

CODE_MODIFIER_KEYSYMS = {
    'ShiftLeft': 0xFFE1,
    'ShiftRight': 0xFFE2,
    'ControlLeft': 0xFFE3,
    'ControlRight': 0xFFE4,
    'AltLeft': 0xFFE9,
    'AltRight': 0xFE03,
    'MetaLeft': 0xFFEB,
    'MetaRight': 0xFFEC,
}


def emit(payload):
    sys.stdout.write(json.dumps(payload) + '\n')
    sys.stdout.flush()


def dom_key_to_keysym(key, code):
    if code in CODE_MODIFIER_KEYSYMS:
        return CODE_MODIFIER_KEYSYMS[code]
    if key in SPECIAL_KEYSYMS:
        return SPECIAL_KEYSYMS[key]
    if isinstance(key, str) and len(key) == 1:
        cp = ord(key)
        if 0x20 <= cp <= 0x7E or 0xA0 <= cp <= 0xFF:
            return cp
        if cp > 0xFF:
            return 0x01000000 | cp
    return None


class WaylandPortalInput:
    def __init__(self, fallback_width, fallback_height):
        self.fallback_width = max(1, int(fallback_width))
        self.fallback_height = max(1, int(fallback_height))
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.sender_token = self.bus.get_unique_name().lstrip(':').replace('.', '_')
        self.session_handle = None
        self.stream_id = None
        self.stream_width = self.fallback_width
        self.stream_height = self.fallback_height
        self.last_x = None
        self.last_y = None
        self.pressed_buttons = set()
        self.pressed_keys = {}  # tracking_id -> keysym
        self.closed = False
        self.loop = GLib.MainLoop()

    def _next_token(self, prefix='pf'):
        return f'{prefix}_{secrets.token_hex(8)}'

    def _call_portal_request(self, iface, method, signature, args, handle_token, timeout_ms=120000):
        request_path = f'/org/freedesktop/portal/desktop/request/{self.sender_token}/{handle_token}'
        result_box = {}
        sub_loop = GLib.MainLoop()

        def on_response(_conn, _sender, _path, _iface, _signal, params):
            code, results = params.unpack()
            result_box['code'] = int(code)
            result_box['results'] = results
            if sub_loop.is_running():
                sub_loop.quit()

        sub_id = self.bus.signal_subscribe(
            PORTAL_BUS,
            REQUEST_IFACE,
            'Response',
            request_path,
            None,
            Gio.DBusSignalFlags.NONE,
            on_response,
        )

        timeout_id = None
        try:
            def on_timeout():
                result_box['error'] = 'PORTAL_TIMEOUT'
                if sub_loop.is_running():
                    sub_loop.quit()
                return False

            timeout_id = GLib.timeout_add(timeout_ms, on_timeout)
            self.bus.call_sync(
                PORTAL_BUS,
                PORTAL_PATH,
                iface,
                method,
                GLib.Variant(signature, args),
                None,
                Gio.DBusCallFlags.NONE,
                10000,
                None,
            )
            if 'code' not in result_box and 'error' not in result_box:
                sub_loop.run()
        finally:
            if timeout_id is not None:
                GLib.source_remove(timeout_id)
            self.bus.signal_unsubscribe(sub_id)

        if 'error' in result_box:
            raise RuntimeError(result_box['error'])
        return result_box.get('code', 2), result_box.get('results', {})

    def start(self):
        # 1. Create RemoteDesktop session
        create_token = self._next_token('create')
        session_token = self._next_token('sess')
        code, res = self._call_portal_request(
            REMOTE_DESKTOP_IFACE,
            'CreateSession',
            '(a{sv})',
            ({
                'handle_token': GLib.Variant('s', create_token),
                'session_handle_token': GLib.Variant('s', session_token),
            },),
            create_token,
            timeout_ms=15000,
        )
        if code != 0 or 'session_handle' not in res:
            raise RuntimeError(f'CREATE_SESSION_FAILED:{code}')
        self.session_handle = res['session_handle']

        # Subscribe to session Closed signal (e.g. user revokes from system tray)
        self.bus.signal_subscribe(
            PORTAL_BUS,
            SESSION_IFACE,
            'Closed',
            self.session_handle,
            None,
            Gio.DBusSignalFlags.NONE,
            self._on_session_closed,
        )

        # 2. Request keyboard (1) + pointer (2)
        dev_token = self._next_token('dev')
        code, _ = self._call_portal_request(
            REMOTE_DESKTOP_IFACE,
            'SelectDevices',
            '(oa{sv})',
            (
                self.session_handle,
                {
                    'handle_token': GLib.Variant('s', dev_token),
                    'types': GLib.Variant('u', 3),
                },
            ),
            dev_token,
            timeout_ms=15000,
        )
        if code != 0:
            raise RuntimeError(f'SELECT_DEVICES_FAILED:{code}')

        # 3. Also attach ScreenCast source so absolute pointer coordinates map to the chosen monitor
        try:
            src_token = self._next_token('src')
            self._call_portal_request(
                SCREENCAST_IFACE,
                'SelectSources',
                '(oa{sv})',
                (
                    self.session_handle,
                    {
                        'handle_token': GLib.Variant('s', src_token),
                        'types': GLib.Variant('u', 1),  # MONITOR
                        'multiple': GLib.Variant('b', False),
                    },
                ),
                src_token,
                timeout_ms=15000,
            )
        except Exception:
            pass

        # 4. Start (prompts native Wayland permission dialog)
        start_token = self._next_token('start')
        code, res = self._call_portal_request(
            REMOTE_DESKTOP_IFACE,
            'Start',
            '(osa{sv})',
            (
                self.session_handle,
                '',
                {
                    'handle_token': GLib.Variant('s', start_token),
                },
            ),
            start_token,
            timeout_ms=120000,
        )
        if code == 1:
            raise RuntimeError('USER_CANCELLED')
        if code != 0:
            raise RuntimeError(f'START_FAILED:{code}')

        streams = res.get('streams') or []
        if streams:
            node_id, props = streams[0]
            self.stream_id = int(node_id)
            size = props.get('size') if isinstance(props, dict) else None
            if size and len(size) == 2 and size[0] > 0 and size[1] > 0:
                self.stream_width = int(size[0])
                self.stream_height = int(size[1])

        emit({
            'type': 'ready',
            'backend': 'wayland-portal',
            'streamId': self.stream_id,
            'width': self.stream_width,
            'height': self.stream_height,
        })

    def _on_session_closed(self, *_args):
        if not self.closed:
            self.closed = True
            emit({'type': 'closed', 'reason': 'portal_revoked'})
            if self.loop.is_running():
                self.loop.quit()

    def _notify(self, method, signature, args):
        if self.closed or not self.session_handle:
            return
        self.bus.call(
            PORTAL_BUS,
            PORTAL_PATH,
            REMOTE_DESKTOP_IFACE,
            method,
            GLib.Variant(signature, args),
            None,
            Gio.DBusCallFlags.NONE,
            1000,
            None,
            None,
        )

    def handle_event(self, ev):
        if self.closed:
            return
        kind = ev.get('kind')
        if kind == 'move':
            x = max(0.0, min(1.0, float(ev.get('x', 0.0))))
            y = max(0.0, min(1.0, float(ev.get('y', 0.0))))
            px = x * self.stream_width
            py = y * self.stream_height
            if self.stream_id is not None:
                self._notify(
                    'NotifyPointerMotionAbsolute',
                    '(oa{sv}udd)',
                    (self.session_handle, {}, self.stream_id, px, py),
                )
            else:
                if self.last_x is not None and self.last_y is not None:
                    self._notify(
                        'NotifyPointerMotion',
                        '(oa{sv}dd)',
                        (self.session_handle, {}, px - self.last_x, py - self.last_y),
                    )
            self.last_x = px
            self.last_y = py
        elif kind in ('down', 'up'):
            btn = BUTTON_MAP.get(int(ev.get('button', 0)))
            if btn is None:
                return
            state = 1 if kind == 'down' else 0
            if state == 1:
                self.pressed_buttons.add(btn)
            else:
                self.pressed_buttons.discard(btn)
            self._notify(
                'NotifyPointerButton',
                '(oa{sv}iu)',
                (self.session_handle, {}, btn, state),
            )
        elif kind == 'wheel':
            dy = float(ev.get('dy', 0.0))
            dx = float(ev.get('dx', 0.0))
            if dy != 0.0:
                steps = int(max(-10, min(10, round(dy / 100.0) or (1 if dy > 0 else -1))))
                self._notify(
                    'NotifyPointerAxisDiscrete',
                    '(oa{sv}ui)',
                    (self.session_handle, {}, 0, steps),
                )
            if dx != 0.0:
                steps = int(max(-10, min(10, round(dx / 100.0) or (1 if dx > 0 else -1))))
                self._notify(
                    'NotifyPointerAxisDiscrete',
                    '(oa{sv}ui)',
                    (self.session_handle, {}, 1, steps),
                )
        elif kind in ('keydown', 'keyup'):
            key = ev.get('key', '')
            code = ev.get('code', '')
            track_id = code or key
            if kind == 'keydown':
                keysym = dom_key_to_keysym(key, code)
                if keysym is None:
                    return
                self.pressed_keys[track_id] = keysym
                self._notify(
                    'NotifyKeyboardKeysym',
                    '(oa{sv}iu)',
                    (self.session_handle, {}, keysym, 1),
                )
            else:
                keysym = self.pressed_keys.pop(track_id, None)
                if keysym is None:
                    keysym = dom_key_to_keysym(key, code)
                if keysym is None:
                    return
                self._notify(
                    'NotifyKeyboardKeysym',
                    '(oa{sv}iu)',
                    (self.session_handle, {}, keysym, 0),
                )
        elif kind == 'release':
            self.release_all()

    def release_all(self):
        for btn in list(self.pressed_buttons):
            try:
                self._notify('NotifyPointerButton', '(oa{sv}iu)', (self.session_handle, {}, btn, 0))
            except Exception:
                pass
        self.pressed_buttons.clear()
        for keysym in list(self.pressed_keys.values()):
            try:
                self._notify('NotifyKeyboardKeysym', '(oa{sv}iu)', (self.session_handle, {}, keysym, 0))
            except Exception:
                pass
        self.pressed_keys.clear()

    def close(self):
        if self.closed:
            return
        self.release_all()
        self.closed = True
        if self.session_handle:
            try:
                self.bus.call_sync(
                    PORTAL_BUS,
                    self.session_handle,
                    SESSION_IFACE,
                    'Close',
                    None,
                    None,
                    Gio.DBusCallFlags.NONE,
                    2000,
                    None,
                )
            except Exception:
                pass
        if self.loop.is_running():
            self.loop.quit()


def main():
    width = int(sys.argv[1]) if len(sys.argv) > 1 else 1920
    height = int(sys.argv[2]) if len(sys.argv) > 2 else 1080
    controller = WaylandPortalInput(width, height)

    def on_signal(*_args):
        GLib.idle_add(controller.close)

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

    try:
        controller.start()
    except Exception as exc:
        emit({'type': 'error', 'error': str(exc)})
        controller.close()
        sys.exit(1)

    def stdin_reader():
        try:
            for line in sys.stdin:
                line = line.strip()
                if not line:
                    continue
                try:
                    ev = json.loads(line)
                except Exception:
                    continue
                if ev.get('kind') == 'close':
                    GLib.idle_add(controller.close)
                    return
                GLib.idle_add(controller.handle_event, ev)
        finally:
            GLib.idle_add(controller.close)

    t = threading.Thread(target=stdin_reader, daemon=True)
    t.start()
    try:
        controller.loop.run()
    finally:
        controller.close()


if __name__ == '__main__':
    main()
