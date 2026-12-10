import ctypes
import json
import signal
import sys

BUTTON_MAP = {
    0: 1,  # Left
    1: 2,  # Middle
    2: 3,  # Right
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


class X11TestInput:
    def __init__(self, fallback_width, fallback_height):
        self.x11 = ctypes.cdll.LoadLibrary('libX11.so.6')
        self.xtst = ctypes.cdll.LoadLibrary('libXtst.so.6')

        self.x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
        self.x11.XOpenDisplay.restype = ctypes.c_void_p
        self.x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
        self.x11.XDefaultScreen.argtypes = [ctypes.c_void_p]
        self.x11.XDefaultScreen.restype = ctypes.c_int
        self.x11.XDisplayWidth.argtypes = [ctypes.c_void_p, ctypes.c_int]
        self.x11.XDisplayWidth.restype = ctypes.c_int
        self.x11.XDisplayHeight.argtypes = [ctypes.c_void_p, ctypes.c_int]
        self.x11.XDisplayHeight.restype = ctypes.c_int
        self.x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        self.x11.XKeysymToKeycode.restype = ctypes.c_uint
        self.x11.XFlush.argtypes = [ctypes.c_void_p]

        self.xtst.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
        self.xtst.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
        self.xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

        self.dpy = self.x11.XOpenDisplay(None)
        if not self.dpy:
            raise RuntimeError('X11_DISPLAY_OPEN_FAILED')

        screen = self.x11.XDefaultScreen(self.dpy)
        self.width = self.x11.XDisplayWidth(self.dpy, screen) or int(fallback_width)
        self.height = self.x11.XDisplayHeight(self.dpy, screen) or int(fallback_height)
        self.pressed_buttons = set()
        self.pressed_keycodes = {}
        self.closed = False

        emit({
            'type': 'ready',
            'backend': 'x11-xtest',
            'width': self.width,
            'height': self.height,
        })

    def handle_event(self, ev):
        if self.closed:
            return
        kind = ev.get('kind')
        if kind == 'move':
            x = int(round(max(0.0, min(1.0, float(ev.get('x', 0.0)))) * max(1, self.width - 1)))
            y = int(round(max(0.0, min(1.0, float(ev.get('y', 0.0)))) * max(1, self.height - 1)))
            self.xtst.XTestFakeMotionEvent(self.dpy, -1, x, y, 0)
            self.x11.XFlush(self.dpy)
        elif kind in ('down', 'up'):
            btn = BUTTON_MAP.get(int(ev.get('button', 0)))
            if btn is None:
                return
            pressed = 1 if kind == 'down' else 0
            if pressed:
                self.pressed_buttons.add(btn)
            else:
                self.pressed_buttons.discard(btn)
            self.xtst.XTestFakeButtonEvent(self.dpy, btn, pressed, 0)
            self.x11.XFlush(self.dpy)
        elif kind == 'wheel':
            dy = float(ev.get('dy', 0.0))
            dx = float(ev.get('dx', 0.0))
            if dy != 0.0:
                btn = 5 if dy > 0 else 4
                steps = int(max(1, min(8, round(abs(dy) / 100.0) or 1)))
                for _ in range(steps):
                    self.xtst.XTestFakeButtonEvent(self.dpy, btn, 1, 0)
                    self.xtst.XTestFakeButtonEvent(self.dpy, btn, 0, 0)
            if dx != 0.0:
                btn = 7 if dx > 0 else 6
                steps = int(max(1, min(8, round(abs(dx) / 100.0) or 1)))
                for _ in range(steps):
                    self.xtst.XTestFakeButtonEvent(self.dpy, btn, 1, 0)
                    self.xtst.XTestFakeButtonEvent(self.dpy, btn, 0, 0)
            self.x11.XFlush(self.dpy)
        elif kind in ('keydown', 'keyup'):
            key = ev.get('key', '')
            code = ev.get('code', '')
            track_id = code or key
            if kind == 'keydown':
                keysym = dom_key_to_keysym(key, code)
                if keysym is None:
                    return
                keycode = self.x11.XKeysymToKeycode(self.dpy, keysym)
                if not keycode:
                    return
                self.pressed_keycodes[track_id] = keycode
                self.xtst.XTestFakeKeyEvent(self.dpy, keycode, 1, 0)
                self.x11.XFlush(self.dpy)
            else:
                keycode = self.pressed_keycodes.pop(track_id, None)
                if keycode is None:
                    keysym = dom_key_to_keysym(key, code)
                    if keysym is not None:
                        keycode = self.x11.XKeysymToKeycode(self.dpy, keysym)
                if not keycode:
                    return
                self.xtst.XTestFakeKeyEvent(self.dpy, keycode, 0, 0)
                self.x11.XFlush(self.dpy)
        elif kind == 'release':
            self.release_all()

    def release_all(self):
        if not self.dpy:
            return
        for btn in list(self.pressed_buttons):
            self.xtst.XTestFakeButtonEvent(self.dpy, btn, 0, 0)
        self.pressed_buttons.clear()
        for keycode in list(self.pressed_keycodes.values()):
            self.xtst.XTestFakeKeyEvent(self.dpy, keycode, 0, 0)
        self.pressed_keycodes.clear()
        self.x11.XFlush(self.dpy)

    def close(self):
        if self.closed:
            return
        self.release_all()
        self.closed = True
        if self.dpy:
            self.x11.XCloseDisplay(self.dpy)
            self.dpy = None


def main():
    width = int(sys.argv[1]) if len(sys.argv) > 1 else 1920
    height = int(sys.argv[2]) if len(sys.argv) > 2 else 1080
    try:
        controller = X11TestInput(width, height)
    except Exception as exc:
        emit({'type': 'error', 'error': str(exc)})
        sys.exit(1)

    def on_signal(*_args):
        controller.close()
        sys.exit(0)

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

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
                break
            controller.handle_event(ev)
    finally:
        controller.close()


if __name__ == '__main__':
    main()
