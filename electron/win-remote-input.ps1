$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class ProntoFixWinInput {
    [StructLayout(LayoutKind.Sequential)]
    struct INPUT {
        public uint type;
        public InputUnion u;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_MOVE = 0x0001;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    const uint MOUSEEVENTF_WHEEL = 0x0800;
    const uint MOUSEEVENTF_HWHEEL = 0x1000;
    const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const uint KEYEVENTF_UNICODE = 0x0004;

    static void Send(INPUT input) {
        SendInput(1, new INPUT[] { input }, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void Move(double x, double y) {
        double cx = Math.Max(0.0, Math.Min(1.0, x));
        double cy = Math.Max(0.0, Math.Min(1.0, y));
        var inp = new INPUT { type = INPUT_MOUSE };
        inp.u.mi.dx = (int)Math.Round(cx * 65535.0);
        inp.u.mi.dy = (int)Math.Round(cy * 65535.0);
        inp.u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
        Send(inp);
    }

    public static void Button(int button, bool down) {
        uint flag = 0;
        if (button == 0) flag = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
        else if (button == 1) flag = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
        else if (button == 2) flag = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
        if (flag == 0) return;
        var inp = new INPUT { type = INPUT_MOUSE };
        inp.u.mi.dwFlags = flag;
        Send(inp);
    }

    public static void Wheel(double dx, double dy) {
        if (Math.Abs(dy) > 0.01) {
            int delta = (int)Math.Max(-1200, Math.Min(1200, Math.Round(-dy)));
            var inp = new INPUT { type = INPUT_MOUSE };
            inp.u.mi.dwFlags = MOUSEEVENTF_WHEEL;
            inp.u.mi.mouseData = unchecked((uint)delta);
            Send(inp);
        }
        if (Math.Abs(dx) > 0.01) {
            int delta = (int)Math.Max(-1200, Math.Min(1200, Math.Round(dx)));
            var inp = new INPUT { type = INPUT_MOUSE };
            inp.u.mi.dwFlags = MOUSEEVENTF_HWHEEL;
            inp.u.mi.mouseData = unchecked((uint)delta);
            Send(inp);
        }
    }

    public static void KeyVk(ushort vk, bool down) {
        var inp = new INPUT { type = INPUT_KEYBOARD };
        inp.u.ki.wVk = vk;
        inp.u.ki.dwFlags = down ? 0u : KEYEVENTF_KEYUP;
        Send(inp);
    }

    public static void KeyUnicode(char ch, bool down) {
        var inp = new INPUT { type = INPUT_KEYBOARD };
        inp.u.ki.wScan = (ushort)ch;
        inp.u.ki.dwFlags = KEYEVENTF_UNICODE | (down ? 0u : KEYEVENTF_KEYUP);
        Send(inp);
    }
}
"@

$vkMap = @{
    'Backspace' = 0x08; 'Tab' = 0x09; 'Enter' = 0x0D; 'Shift' = 0x10;
    'Control' = 0x11; 'Alt' = 0x12; 'Pause' = 0x13; 'CapsLock' = 0x14;
    'Escape' = 0x1B; ' ' = 0x20; 'Spacebar' = 0x20; 'PageUp' = 0x21;
    'PageDown' = 0x22; 'End' = 0x23; 'Home' = 0x24; 'ArrowLeft' = 0x25;
    'ArrowUp' = 0x26; 'ArrowRight' = 0x27; 'ArrowDown' = 0x28; 'PrintScreen' = 0x2C;
    'Insert' = 0x2D; 'Delete' = 0x2E; 'Meta' = 0x5B; 'ContextMenu' = 0x5D;
    'NumLock' = 0x90; 'ScrollLock' = 0x91;
    'F1' = 0x70; 'F2' = 0x71; 'F3' = 0x72; 'F4' = 0x73; 'F5' = 0x74; 'F6' = 0x75;
    'F7' = 0x76; 'F8' = 0x77; 'F9' = 0x78; 'F10' = 0x79; 'F11' = 0x7A; 'F12' = 0x7B
}

[Console]::Out.WriteLine('{"type":"ready","backend":"windows-sendinput"}')
[Console]::Out.Flush()

$pressedVks = New-Object 'System.Collections.Generic.HashSet[uint16]'
$pressedBtns = New-Object 'System.Collections.Generic.HashSet[int]'

while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    try { $ev = $line | ConvertFrom-Json } catch { continue }
    switch ($ev.kind) {
        'move' { [ProntoFixWinInput]::Move([double]$ev.x, [double]$ev.y) }
        'down' {
            $b = [int]$ev.button
            [void]$pressedBtns.Add($b)
            [ProntoFixWinInput]::Button($b, $true)
        }
        'up' {
            $b = [int]$ev.button
            [void]$pressedBtns.Remove($b)
            [ProntoFixWinInput]::Button($b, $false)
        }
        'wheel' { [ProntoFixWinInput]::Wheel([double]$ev.dx, [double]$ev.dy) }
        'keydown' {
            $k = [string]$ev.key
            if ($vkMap.ContainsKey($k)) {
                $vk = [uint16]$vkMap[$k]
                [void]$pressedVks.Add($vk)
                [ProntoFixWinInput]::KeyVk($vk, $true)
            } elseif ($k.Length -eq 1) {
                $hasMod = $pressedVks.Contains([uint16]0x11) -or $pressedVks.Contains([uint16]0x12) -or $pressedVks.Contains([uint16]0x5B)
                $chUpper = [char]::ToUpper($k[0])
                if ($hasMod -and (($chUpper -ge 'A' -and $chUpper -le 'Z') -or ($chUpper -ge '0' -and $chUpper -le '9'))) {
                    $vk = [uint16]$chUpper
                    [void]$pressedVks.Add($vk)
                    [ProntoFixWinInput]::KeyVk($vk, $true)
                } else {
                    [ProntoFixWinInput]::KeyUnicode($k[0], $true)
                }
            }
        }
        'keyup' {
            $k = [string]$ev.key
            if ($vkMap.ContainsKey($k)) {
                $vk = [uint16]$vkMap[$k]
                [void]$pressedVks.Remove($vk)
                [ProntoFixWinInput]::KeyVk($vk, $false)
            } elseif ($k.Length -eq 1) {
                $chUpper = [char]::ToUpper($k[0])
                $vk = [uint16]$chUpper
                if ($pressedVks.Contains($vk)) {
                    [void]$pressedVks.Remove($vk)
                    [ProntoFixWinInput]::KeyVk($vk, $false)
                } else {
                    [ProntoFixWinInput]::KeyUnicode($k[0], $false)
                }
            }
        }
        'release' {
            foreach ($b in @($pressedBtns)) { [ProntoFixWinInput]::Button($b, $false) }
            $pressedBtns.Clear()
            foreach ($vk in @($pressedVks)) { [ProntoFixWinInput]::KeyVk($vk, $false) }
            $pressedVks.Clear()
        }
        'close' { break }
    }
}

foreach ($b in @($pressedBtns)) { [ProntoFixWinInput]::Button($b, $false) }
foreach ($vk in @($pressedVks)) { [ProntoFixWinInput]::KeyVk($vk, $false) }
