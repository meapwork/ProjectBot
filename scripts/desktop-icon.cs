// Screen Use, the floating icon: a small robot over every window that says what a bot does, stops it, and takes a message from any
// app by a shortcut. server/desktop/icon.ts builds and starts it, and talks to it in lines over its own input and output.
// It opens no port and no file, and decides nothing.
// It is meant to cost nothing: plain Windows calls and no toolkit, nothing that runs by the clock while it rests. The bubble
// with a bot's words and the card for writing and questions exist only while they are shown. C# 5, the compiler that is a part of Windows.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Win {
    public delegate IntPtr Proc(IntPtr h, uint m, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Kind { public uint Style; public Proc Proc; public int ClassExtra, WindowExtra; public IntPtr Instance, Icon, Cursor, Back; public string Menu, Name; }
    [StructLayout(LayoutKind.Sequential)] public struct Pt { public int X, Y; public Pt(int x, int y) { X = x; Y = y; } }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; public Rect(int l, int t, int r, int b) { L = l; T = t; R = r; B = b; } }
    [StructLayout(LayoutKind.Sequential)] public struct Msg { public IntPtr H; public uint M; public IntPtr W, L; public uint Time; public Pt At; }
    [StructLayout(LayoutKind.Sequential)] public struct Blend { public byte Op, Flags, Alpha, Format; }
    [StructLayout(LayoutKind.Sequential)] public struct Bitmap { public int Size, Width, Height; public short Planes, Bits; public int Compression, ImageSize, Px, Py, Used, Important; }
    [StructLayout(LayoutKind.Sequential)] public struct Monitor { public int Size; public Rect All, Work; public int Flags; }
    [StructLayout(LayoutKind.Sequential)] public struct Draw { public int Type, Id, Item, Action, State; public IntPtr Window, Dc; public Rect Box; public IntPtr Data; }
    [StructLayout(LayoutKind.Sequential)] public struct Paint { public IntPtr Dc; public int Erase; public Rect Box; public int A, B; public long C, D, E, F; }
    const string U = "user32.dll", G = "gdi32.dll";
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern ushort RegisterClassW(ref Kind k);
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern IntPtr CreateWindowExW(uint ex, string kind, string title, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr id, IntPtr instance, IntPtr data);
    [DllImport(U)] public static extern IntPtr DefWindowProcW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport(U)] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport(U)] public static extern bool DestroyWindow(IntPtr h);
    [DllImport(U)] public static extern int GetMessageW(out Msg m, IntPtr h, uint a, uint b);
    [DllImport(U)] public static extern bool TranslateMessage(ref Msg m);
    [DllImport(U)] public static extern IntPtr DispatchMessageW(ref Msg m);
    [DllImport(U)] public static extern bool IsDialogMessageW(IntPtr h, ref Msg m);
    [DllImport(U)] public static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport(U)] public static extern void PostQuitMessage(int code);
    [DllImport(U)] public static extern bool ShowWindow(IntPtr h, int how);
    [DllImport(U)] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
    [DllImport(U)] public static extern bool UpdateLayeredWindow(IntPtr h, IntPtr to, ref Pt at, ref Pt size, IntPtr from, ref Pt start, uint key, ref Blend b, uint flags);
    [DllImport(U)] public static extern int GetDlgCtrlID(IntPtr h);
    [DllImport(U)] public static extern IntPtr GetForegroundWindow();
    [DllImport(U, EntryPoint = "SendMessageW")] public static extern IntPtr SendRect(IntPtr h, uint m, IntPtr w, ref Rect r);
    [DllImport(U)] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport(U)] public static extern IntPtr SetFocus(IntPtr h);
    [DllImport(U)] public static extern bool SetCapture(IntPtr h);
    [DllImport(U)] public static extern bool ReleaseCapture();
    [DllImport(U)] public static extern bool GetCursorPos(out Pt p);
    [DllImport(U)] public static extern IntPtr LoadCursorW(IntPtr i, IntPtr name);
    [DllImport(U)] public static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint key);
    [DllImport(U)] public static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport(U)] public static extern IntPtr SetTimer(IntPtr h, IntPtr id, uint ms, IntPtr f);
    [DllImport(U)] public static extern bool KillTimer(IntPtr h, IntPtr id);
    [DllImport(U)] public static extern uint GetDpiForWindow(IntPtr h);
    [DllImport(U)] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
    [DllImport(U)] public static extern IntPtr MonitorFromPoint(Pt p, uint how);
    [DllImport(U)] public static extern bool GetMonitorInfoW(IntPtr m, ref Monitor i);
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern int DrawTextW(IntPtr dc, string s, int n, ref Rect r, uint how);
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport(U)] public static extern int GetWindowTextLengthW(IntPtr h);
    [DllImport(U)] public static extern IntPtr GetDC(IntPtr h);
    [DllImport(U)] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport(U)] public static extern int FillRect(IntPtr dc, ref Rect r, IntPtr brush);
    [DllImport(U)] public static extern bool GetClientRect(IntPtr h, out Rect r);
    [DllImport(U)] public static extern bool GetWindowRect(IntPtr h, out Rect r);
    [DllImport(U)] public static extern IntPtr CreatePopupMenu();
    [DllImport(U, CharSet = CharSet.Unicode)] public static extern bool AppendMenuW(IntPtr m, uint how, IntPtr id, string s);
    [DllImport(U)] public static extern int TrackPopupMenu(IntPtr m, uint how, int x, int y, int r, IntPtr h, IntPtr box);
    [DllImport(U)] public static extern bool DestroyMenu(IntPtr m);
    [DllImport(G)] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport(G)] public static extern bool DeleteDC(IntPtr dc);
    [DllImport(G)] public static extern IntPtr CreateDIBSection(IntPtr dc, ref Bitmap b, uint use, out IntPtr bits, IntPtr s, uint o);
    [DllImport(G)] public static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport(G)] public static extern bool DeleteObject(IntPtr o);
    [DllImport(G)] public static extern bool GdiFlush();
    [DllImport(G)] public static extern bool BitBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int fx, int fy, uint how);
    [DllImport(G, CharSet = CharSet.Unicode)] public static extern int GetTextFaceW(IntPtr dc, int n, StringBuilder s);
    [DllImport(G, CharSet = CharSet.Unicode)] public static extern IntPtr CreateFontW(int h, int w, int e, int o, int weight, uint i, uint u, uint s, uint set, uint op, uint cp, uint quality, uint pitch, string name);
    [DllImport(G)] public static extern IntPtr CreateSolidBrush(uint c);
    [DllImport(G)] public static extern uint SetTextColor(IntPtr dc, uint c);
    [DllImport(G)] public static extern uint SetBkColor(IntPtr dc, uint c);
    [DllImport(G)] public static extern int SetBkMode(IntPtr dc, int m);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int what, ref int v, int size);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr ShellExecuteW(IntPtr h, string how, string what, string a, string dir, int show);
}

static class Icon {
    const uint Heard = 0x8001, Ended = 0x8002;
    const int Shortcut = 1, Closes = 2, Escape = 3;
    const uint Dark = 0x0B0B0D;                                        // bubble and card
    const int BtnSend = 1, BtnClose = 2, BtnYes = 11, BtnNo = 12, BtnReply = 13, BtnOpen = 14, Note = 30, Option = 40;
    /// A question that appears under the pointer must not be answered by a click that was meant for something else.
    const int TooSoon = 700;

    static readonly Queue<string[]> lines = new Queue<string[]>();
    static readonly Win.Proc iconProc = IconProc, cardProc = CardProc; // kept, or they are collected while Windows still calls them
    static StreamWriter to;
    static IntPtr icon, card, bubble, edit, before, font, back, field;
    static float scale = 1;

    // what the app said
    static string word = "", bot = "", home = "", askId = "", askText = "", askNote = "", askYes = "", said = "";
    static string[] options = new string[0];
    static bool voice, hearing, listens, speaks, escape;
    static bool leaving;               // it was turned off here, and ProjectBot has yet to say goodbye
    static bool working, busy;
    // what is shown
    static string mode = "", draft = "", shownAsk = ""; static int shownAt;
    static int cx = -1, cy = -1; static string place = "top";
    static Win.Pt grab, from; static bool held, moved;
    static int stopX, stopY, stopR; // the round button in the pill, in pixels of the window

    // ---- lines -----------------------------------------------------------------------------------
    static string Pack(string s) { return s.Replace("\\", "\\\\").Replace("\t", "\\t").Replace("\r", "").Replace("\n", "\\n"); }
    static string Unpack(string s) {
        if (s.IndexOf('\\') < 0) return s;
        var b = new StringBuilder();
        for (int i = 0; i < s.Length; i++) { if (s[i] != '\\' || i + 1 == s.Length) { b.Append(s[i]); continue; } char c = s[++i]; b.Append(c == 't' ? '\t' : c == 'n' ? '\n' : c); }
        return b.ToString();
    }
    static void Say(params string[] parts) {
        for (int i = 0; i < parts.Length; i++) parts[i] = Pack(parts[i]);
        try { to.WriteLine(string.Join("\t", parts)); } catch (IOException) { Win.PostMessageW(icon, Ended, IntPtr.Zero, IntPtr.Zero); }
    }
    static void Listen() {
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)); string line;
        try {
            while ((line = input.ReadLine()) != null) {
                var parts = line.Split('\t'); for (int i = 0; i < parts.Length; i++) parts[i] = Unpack(parts[i]);
                lock (lines) lines.Enqueue(parts);
                Win.PostMessageW(icon, Heard, IntPtr.Zero, IntPtr.Zero);
            }
        } catch (IOException) { }
        // ProjectBot ended, or was ended: so does its icon.
        Win.PostMessageW(icon, Ended, IntPtr.Zero, IntPtr.Zero);
    }
    /// It goes at once: ProjectBot may be busy for seconds. Only an open microphone keeps it in view, until that is closed.
    static void Leave() { if (leaving) return; leaving = true; Close(false); Bubble(""); Say("off"); Show(); }
    static void Hear(string[] p) {
        if (leaving && p[0] != "heard") return;
        switch (p[0]) {
            case "state": word = p[1]; working = p[2] == "1"; busy = p[3] == "1"; break;
            case "bot": bot = p[1]; home = p[2]; break;
            case "ask":
                askId = p[1]; askText = p[2]; askNote = p[3]; askYes = p[4]; options = new string[Math.Max(0, p.Length - 5)]; Array.Copy(p, p.Length - options.Length, options, 0, options.Length);
                if (askId == "") { shownAsk = ""; if (mode == "ask") Close(false); }
                // What is being written stays. The question comes when that is done.
                else if (mode != "write" && shownAsk != askId) Open("ask", false);
                if (askId != "") Bubble("");
                break;
            case "voice": voice = p[1] == "1"; break;
            // Asked for from ProjectBot's own page. It goes the same way as a press here, so that the robot always shows an open microphone.
            case "talk": if (!hearing) Talk(); break;
            case "listens": listens = hearing; break;
            case "speaks": speaks = hearing && p[1] == "1"; break;
            case "heard": Hearing(false); break;
            case "say": Bubble(p[1]); break;
            case "key":
                Win.UnregisterHotKey(icon, Shortcut);
                Say("key", p[1] == "0" || Win.RegisterHotKey(icon, Shortcut, uint.Parse(p[1]) | 0x4000, uint.Parse(p[2])) ? "ok" : "taken"); break;
            case "place": place = p[1]; if (place == "own") { cx = int.Parse(p[2]); cy = int.Parse(p[3]); } Put(); break;
        }
    }

    // ---- the icon and the word under it ----------------------------------------------------------
    static int S(float v) { return (int)Math.Round(v * scale); }
    static Win.Monitor Screen(int x, int y) { var m = new Win.Monitor { Size = 40 }; Win.GetMonitorInfoW(Win.MonitorFromPoint(new Win.Pt(x, y), 2), ref m); return m; }
    /// Where the middle of the icon is, always wholly on a screen that is there.
    static void Put() {
        var m = place == "own" ? Screen(cx, cy) : Screen(0, 0); var r = m.Work; int half = S(34);
        if (place != "own") {
            cx = place.EndsWith("left") ? r.L + S(40) : place.EndsWith("right") ? r.R - S(40) : (r.L + r.R) / 2;
            cy = place.StartsWith("bottom") ? r.B - S(70) : r.T + S(34);
        }
        cx = Math.Max(r.L + half, Math.Min(r.R - half, cx)); cy = Math.Max(r.T + half, Math.Min(r.B - half, cy));
    }
    static float Clamp(float v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
    /// How far a point is outside of a box with round corners; below nothing is inside.
    static float Box(float x, float y, float mx, float my, float hw, float hh, float r) {
        float dx = Math.Abs(x - mx) - hw + r, dy = Math.Abs(y - my) - hh + r;
        float ox = Math.Max(dx, 0), oy = Math.Max(dy, 0);
        return (float)Math.Sqrt(ox * ox + oy * oy) + Math.Min(Math.Max(dx, dy), 0) - r;
    }
    static void Over(float[] c, uint rgb, float a) {
        if (a <= 0) return;
        c[0] = c[0] * (1 - a) + (rgb >> 16 & 255) * a; c[1] = c[1] * (1 - a) + (rgb >> 8 & 255) * a; c[2] = c[2] * (1 - a) + (rgb & 255) * a; c[3] = c[3] * (1 - a) + a;
    }
    static void Hearing(bool on) {
        if (on == hearing) return; hearing = on; listens = speaks = false;
    }
    /// Esc is taken only in the middle of a sentence, and never from a bot at work or from the owner's own programs.
    static void Esc() {
        bool on = speaks && !working; if (on == escape) return; escape = on;
        if (on) Win.RegisterHotKey(icon, Escape, 0x4000, 0x1B); else Win.UnregisterHotKey(icon, Escape);
    }
    static void Talk() { if (hearing) Say("talked"); else { Hearing(true); Say("talk"); } Show(); }
    static string drawn = "";
    static void Show() {
        if (leaving && !hearing) { Win.ShowWindow(icon, 0); return; }
        Esc(); bool stops = (working || hearing) && !leaving; int mic = hearing ? S(12) : 0;
        // What was heard is not shown: the glow grows while somebody speaks.
        string text = leaving ? "Turning off" : askId != "" ? "Asks you" : word != "" ? word : hearing ? (listens ? "Listening" : "One moment") : "", looks = text + "|" + stops + "|" + hearing + "|" + speaks + "|" + (askId != "") + "|" + cx + "|" + cy + "|" + scale;
        if (looks == drawn) return; drawn = looks;
        int w = S(200), h = S(Low + 23); float mid = w / 2f, iy = S(34), ir = S(24);
        IntPtr screen = Win.GetDC(IntPtr.Zero), dc = Win.CreateCompatibleDC(screen), bits;
        var info = new Win.Bitmap { Size = 40, Width = w, Height = -h, Planes = 1, Bits = 32 };
        IntPtr picture = Win.CreateDIBSection(dc, ref info, 0, out bits, IntPtr.Zero, 0), old = Win.SelectObject(dc, picture);
        var px = new int[w * h]; float pillW = 0, py = S(Low), pr = S(15), tw = 0; float[] ink = null; IntPtr face = Face(130, 600);
        if (text != "") { tw = Long(text, face); pillW = tw + mic + S(stops ? 48 : 30); ink = Ink(new[] { text }, face, w, h, mid - pillW / 2 + S(15) + mic, py - S(11), S(22), false); }
        stopR = stops && text != "" ? S(8) : 0; stopX = (int)(mid + pillW / 2f) - S(15); stopY = (int)py;
        float robot = ir * 1.24f / 32f; // the robot of the logo is drawn in a field of 32
        var c = new float[4];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            float fx = x + .5f, fy = y + .5f; c[0] = c[1] = c[2] = c[3] = 0; int at = y * w + x;
            // A soft cloud: a circle with seven round petals.
            float ax = fx - mid, ay = fy - iy, len = (float)Math.Sqrt(ax * ax + ay * ay);
            float d = len > ir + S(11) ? S(20) : len - ir * (.9f + .13f * (float)Math.Sqrt(.02 + Math.Pow(Math.Cos(3.5 * Math.Atan2(ax, -ay)), 2)));
            if (d < S(10)) {
                // It glows while the microphone is open. Else there is a shadow, so that it stands out on light windows.
                if (hearing) Over(c, speaks ? 0x5A7DFFu : 0x6E8BFFu, (speaks ? 1f : .6f) * (float)Math.Pow(Clamp(1 - Math.Max(d, 0) / S(speaks ? 10 : 7)), speaks ? 1.1 : 1.8)); else Over(c, 0x10163A, .3f * (float)Math.Pow(Clamp(1 - Math.Max(d - S(1), 0) / S(7)), 2));
                float down = Clamp((ay + ax * .5f + ir * 1.2f) / (2.4f * ir)), light = Clamp(1 - (float)Math.Sqrt((ax + ir * .35f) * (ax + ir * .35f) + (ay + ir * .5f) * (ay + ir * .5f)) / (ir * 1.1f)), a = Clamp(.5f - d);
                Over(c, (uint)((int)(178 - 74 * down) << 16 | (int)(212 - 104 * down) << 8 | (int)(255 - 17 * down)), a); Over(c, 0xFFFFFF, a * light * .55f); Over(c, 0xFFFFFF, a * .35f * Clamp(1 + d / S(2)));
                float lx = ax / robot + 16, ly = ay / robot + 16.2f;
                float body = Box(lx, ly, 16, 17.8f, 11, 8.9f, 7), knob = Box(lx, ly, 16, 5.6f, 2.6f, 2.6f, 2.6f), neck = Box(lx, ly, 16, 8, 1.3f, 2, .2f);
                Over(c, 0x1B1D3F, Clamp(.5f - Math.Min(body, Math.Min(knob, neck)) * robot));
                float eye = Math.Min(Box(lx, ly, 11.6f, 17.6f, 2.5f, 2.5f, 2.5f), Box(lx, ly, 20.4f, 17.6f, 2.5f, 2.5f, 2.5f)); Over(c, 0xDCE8FF, Clamp(.5f - eye * robot));
                if (askId != "") { float dot = Box(fx, fy, mid + S(18), iy - S(17), S(6), S(6), S(6)); Over(c, 0xFFFFFF, Clamp(.5f - (dot - S(1.5f)))); Over(c, 0xD92D20, Clamp(.5f - dot)); }
            }
            if (pillW > 0) {
                float p = Box(fx, fy, mid, py, pillW / 2f, pr, pr);
                if (p < S(8)) {
                    float ps = Box(fx, fy, mid, py + S(1), pillW / 2f, pr, pr), a = .2f * (float)Math.Pow(Clamp(1 - Math.Max(ps, 0) / S(6)), 2);
                    if (c[3] < 1) Over(c, 0, a * (1 - c[3]));
                    Over(c, 0xFFFFFF, Clamp(.5f - p));
                    if (p < 0) Over(c, 0x18181B, Clamp(ink[at] * 1.12f));
                    if (mic > 0) Over(c, 0xE5484D, Clamp(.5f - Box(fx, fy, mid - pillW / 2f + S(16), py, S(3.5f), S(3.5f), S(3.5f)))); // the microphone is open
                    if (stopR > 0) { Over(c, 0x2B2B2B, Clamp(.5f - Box(fx, fy, stopX, stopY, stopR, stopR, stopR))); Over(c, 0xFFFFFF, Clamp(.5f - Box(fx, fy, stopX, stopY, S(3), S(3), S(1)))); }
                }
            }
            px[at] = (int)(c[3] * 255 + .5f) << 24 | (int)(c[0] + .5f) << 16 | (int)(c[1] + .5f) << 8 | (int)(c[2] + .5f);
        }
        Marshal.Copy(px, 0, bits, px.Length);
        Win.Pt to = new Win.Pt(cx - w / 2, cy - S(34)), size = new Win.Pt(w, h), zero = new Win.Pt(0, 0); var b = new Win.Blend { Alpha = 255, Format = 1 };
        Win.UpdateLayeredWindow(icon, IntPtr.Zero, ref to, ref size, dc, ref zero, 0, ref b, 2);
        Win.SelectObject(dc, old); Win.DeleteObject(picture); Win.DeleteDC(dc); Win.ReleaseDC(IntPtr.Zero, screen);
        Win.SetWindowPos(icon, new IntPtr(-1), 0, 0, 0, 0, 0x13); // over every window, also over one that came on top since
        if (card != IntPtr.Zero) PutCard(); if (bubble != IntPtr.Zero) Speak();
    }

    // ---- letters ---------------------------------------------------------------------------------
    // Windows' own drawing for small programs bends letters to whole pixels, which looks coarse. Here they are drawn four times as
    // large and made small again, so that shapes and gaps are those of the typeface.
    const int Fine = 4;
    static readonly Dictionary<string, IntPtr> faces = new Dictionary<string, IntPtr>();
    static string family;
    /// The typeface of Windows 11, or that of Windows 10.
    static string Family() {
        if (family != null) return family;
        IntPtr dc = Win.CreateCompatibleDC(IntPtr.Zero), f = Win.CreateFontW(-40, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 4, 0, "Segoe UI Variable Text"), was = Win.SelectObject(dc, f);
        var name = new StringBuilder(64); Win.GetTextFaceW(dc, 64, name); Win.SelectObject(dc, was); Win.DeleteObject(f); Win.DeleteDC(dc);
        return family = name.ToString().StartsWith("Segoe UI Variable") ? "Segoe UI Variable Text" : "Segoe UI";
    }
    /// A size in tenths of a point of the screen, and a weight.
    static IntPtr Face(int size, int weight) {
        string key = size + "/" + weight; IntPtr f; if (faces.TryGetValue(key, out f)) return f;
        return faces[key] = Win.CreateFontW(-(int)Math.Round(size / 10f * scale * Fine), 0, 0, 0, weight, 0, 0, 0, 1, 0, 0, 4, 0, weight == 600 && Family() != "Segoe UI" ? Family() + " Semibold" : Family());
    }
    static float Long(string s, IntPtr f) { return Wide(s, f) / (float)Fine; }
    static List<string> Lines(string s, IntPtr f, float most) {
        var all = new List<string>();
        foreach (string part in s.Split('\n')) {
            string line = "";
            foreach (string word in part.Split(' ')) {
                string w = word, next = line == "" ? w : line + " " + w; if (Long(next, f) <= most) { line = next; continue; }
                if (line != "") all.Add(line);
                // One word that is longer than a line, such as an address.
                while (Long(w, f) > most) { int n = Math.Max(1, (int)(w.Length * most / Long(w, f))); while (n > 1 && Long(w.Substring(0, n), f) > most) n--; all.Add(w.Substring(0, n)); w = w.Substring(n); }
                line = w;
            }
            all.Add(line);
        }
        return all;
    }
    /// As narrow as it can be without another line, so that no word is left alone on the last one.
    static List<string> Even(string s, IntPtr f, float most) {
        var best = Lines(s, f, most); if (best.Count < 2 || s.IndexOf('\n') >= 0) return best;
        for (float low = most * .5f, high = most; high - low > 4; ) { float mid = (low + high) / 2; var now = Lines(s, f, mid); if (now.Count > best.Count) low = mid; else { high = mid; best = now; } }
        return best;
    }
    /// How much of each pixel the letters cover, from 0 to 1.
    static float[] Ink(IList<string> lines, IntPtr f, int w, int h, float left, float top, float pitch, bool middle) {
        var ink = new float[w * h]; int W = w * Fine, H = (int)Math.Ceiling(pitch * Fine) + 2 * Fine; IntPtr dc = Win.CreateCompatibleDC(IntPtr.Zero), bits;
        var info = new Win.Bitmap { Size = 40, Width = W, Height = -H, Planes = 1, Bits = 32 }; IntPtr picture = Win.CreateDIBSection(dc, ref info, 0, out bits, IntPtr.Zero, 0), old = Win.SelectObject(dc, picture), was = Win.SelectObject(dc, f);
        var px = new int[W * H]; Win.SetBkMode(dc, 1); Win.SetTextColor(dc, 0xFFFFFF);
        for (int n = 0; n < lines.Count; n++) {
            float y0 = top + n * pitch; int first = (int)Math.Floor(y0); if (first + pitch < 0 || first >= h) continue;
            Array.Clear(px, 0, px.Length); Marshal.Copy(px, 0, bits, px.Length);
            int x0 = (int)((middle ? (w - Long(lines[n], f)) / 2 : left) * Fine), down = (int)((y0 - first) * Fine); var r = new Win.Rect(x0, down, W, down + (int)(pitch * Fine));
            Win.DrawTextW(dc, lines[n], -1, ref r, 0x924); Win.GdiFlush(); Marshal.Copy(bits, px, 0, px.Length);
            for (int y = 0; y < H; y++) { int to = first + y / Fine; if (to < 0 || to >= h) continue; for (int x = 0; x < W; x++) { int v = px[y * W + x] >> 8 & 255; if (v != 0) ink[to * w + x / Fine] += v / (255f * Fine * Fine); } }
        }
        Win.SelectObject(dc, was); Win.SelectObject(dc, old); Win.DeleteObject(picture); Win.DeleteDC(dc); return ink;
    }
    /// Letters on one colour, straight into a window. Colours as Windows writes them, blue first.
    static void Write(IntPtr to, Win.Rect box, IList<string> lines, IntPtr f, float pitch, uint colour, bool middle) {
        int w = box.R - box.L, h = box.B - box.T; if (w < 1 || h < 1) return; var ink = Ink(lines, f, w, h, 0, middle ? (h - pitch * lines.Count) / 2 - S(.5f) : 0, pitch, middle); IntPtr dc = Win.CreateCompatibleDC(to), bits;
        var info = new Win.Bitmap { Size = 40, Width = w, Height = -h, Planes = 1, Bits = 32 }; IntPtr picture = Win.CreateDIBSection(dc, ref info, 0, out bits, IntPtr.Zero, 0), old = Win.SelectObject(dc, picture); Win.BitBlt(dc, 0, 0, w, h, to, box.L, box.T, 0xCC0020); Win.GdiFlush();
        var px = new int[w * h]; Marshal.Copy(bits, px, 0, px.Length);
        for (int i = 0; i < px.Length; i++) { float a = Clamp(ink[i]); if (a > 0) { int p = px[i], v = 0; for (int k = 0; k < 24; k += 8) v |= (int)((p >> k & 255) * (1 - a) + (colour >> (16 - k) & 255) * a + .5f) << k; px[i] = v; } }
        Marshal.Copy(px, 0, bits, px.Length); Win.BitBlt(to, box.L, box.T, w, h, dc, 0, 0, 0xCC0020); Win.SelectObject(dc, old); Win.DeleteObject(picture); Win.DeleteDC(dc);
    }

    // ---- what a bot says -------------------------------------------------------------------------
    const int Low = 74;                                                // from the top of the icon to the middle of the word
    static int Under { get { return cy + S(word != "" || askId != "" || hearing ? Low - 34 + 19 : 34); } }
    static Win.Rect bubbleAt;
    static void Bubble(string text) {
        said = text; Win.KillTimer(icon, new IntPtr(Closes));
        if (text == "" || mode != "") { if (bubble != IntPtr.Zero) { Win.DestroyWindow(bubble); bubble = IntPtr.Zero; } return; }
        // It lies over other windows, and clicks go through it to what is below.
        if (bubble == IntPtr.Zero) bubble = Win.CreateWindowExW(0x080800A8, "ProjectBotBubble", "Screen Use says", 0x80000000, 0, 0, 1, 1, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        Speak(); Win.ShowWindow(bubble, 8);
        // As long as it takes to read.
        Win.SetTimer(icon, new IntPtr(Closes), (uint)Math.Min(30000, 5000 + 55 * text.Length), IntPtr.Zero);
    }
    static string spoken = "";
    static void Speak() {
        var area = Screen(cx, cy).Work; string looks = said + "|" + cx + "|" + Under + "|" + scale; if (looks == spoken && bubbleAt.R > 0 && Win.IsWindowVisible(bubble)) { Win.SetWindowPos(bubble, new IntPtr(-1), 0, 0, 0, 0, 0x13); return; } spoken = looks;
        // A word or two are large, as in a greeting. What has to be read is lighter and has room between its lines.
        bool brief = said.Length <= 28 && said.IndexOf('\n') < 0; IntPtr face = brief ? Face(170, 600) : Face(155, 400); float pitch = S(brief ? 24 : 22);
        int edge = S(10), padX = S(brief ? 18 : 20), padY = S(brief ? 11 : 14); var lines = Even(said, face, Math.Min(S(380), area.R - area.L - S(100)));
        if (lines.Count > 14) lines = lines.GetRange(0, 14);
        float tw = 0; foreach (string l in lines) tw = Math.Max(tw, Long(l, face));
        int bw = (int)Math.Ceiling(tw) + 2 * padX, bh = (int)(pitch * lines.Count) + 2 * padY, w = bw + 2 * edge, h = bh + 2 * edge;
        IntPtr screen = Win.GetDC(IntPtr.Zero), dc = Win.CreateCompatibleDC(screen), bits; var info = new Win.Bitmap { Size = 40, Width = w, Height = -h, Planes = 1, Bits = 32 };
        IntPtr picture = Win.CreateDIBSection(dc, ref info, 0, out bits, IntPtr.Zero, 0), old = Win.SelectObject(dc, picture); var px = new int[w * h];
        var ink = Ink(lines, face, w, h, edge + padX, edge + padY - S(.5f), pitch, false);
        float round = Math.Min(S(22), bh / 2f), mx = edge + bw / 2f, my = edge + bh / 2f; var c = new float[4];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            float fx = x + .5f, fy = y + .5f, d = Box(fx, fy, mx, my, bw / 2f, bh / 2f, round); int at = y * w + x; c[0] = c[1] = c[2] = c[3] = 0;
            if (d >= edge) { px[at] = 0; continue; }
            Over(c, 0, .28f * (float)Math.Pow(Clamp(1 - Math.Max(d, 0) / edge), 2)); Over(c, 0x3A3A40, Clamp(1.3f - d)); Over(c, Dark, Clamp(.5f - d)); Over(c, 0xF7F7F8, Clamp(ink[at]));
            px[at] = (int)(c[3] * 255 + .5f) << 24 | (int)(c[0] + .5f) << 16 | (int)(c[1] + .5f) << 8 | (int)(c[2] + .5f);
        }
        Marshal.Copy(px, 0, bits, px.Length);
        int left = Math.Max(area.L, Math.Min(area.R - w, cx - edge - bw / 2)), top = Under - edge + S(6); if (top + h > area.B) top = Math.Max(area.T, cy - S(36) - h);
        bubbleAt = new Win.Rect(left, top, left + w, top + h);
        Win.Pt to = new Win.Pt(left, top), size = new Win.Pt(w, h), zero = new Win.Pt(0, 0); var b = new Win.Blend { Alpha = 255, Format = 1 };
        Win.UpdateLayeredWindow(bubble, IntPtr.Zero, ref to, ref size, dc, ref zero, 0, ref b, 2);
        Win.SelectObject(dc, old); Win.DeleteObject(picture); Win.DeleteDC(dc); Win.ReleaseDC(IntPtr.Zero, screen);
    }

    // ---- the card --------------------------------------------------------------------------------
    static int cardW, cardH;
    static void PutCard() {
        var r = Screen(cx, cy).Work; int gap = S(8);
        int x = Math.Max(r.L + gap, Math.Min(r.R - cardW - gap, cx - cardW / 2)), y = Under + S(6);
        if (y + cardH > r.B - gap) y = Math.Max(r.T + gap, cy - S(40) - cardH);
        Win.SetWindowPos(card, new IntPtr(-1), x, y, cardW, cardH, 0x10);
    }
    /// Words of the card. They stay an ordinary label for whoever has the screen read out.
    static int Label(string s, int id, int x, int y, int w) { bool head = id == 0; IntPtr f = head ? Face(155, 600) : Face(130, 400); int h = (int)(Lines(s, f, w).Count * S(head ? 21 : 18)) + S(2); Part("STATIC", s, 0x8D, id, x, y, w, h, font); return h; }
    static IntPtr Part(string kind, string text, uint style, int id, int x, int y, int w, int h, IntPtr f) {
        IntPtr part = Win.CreateWindowExW(0, kind, text, 0x50000000 | style, x, y, w, h, card, new IntPtr(id), IntPtr.Zero, IntPtr.Zero);
        Win.SendMessageW(part, 0x30, f, IntPtr.Zero); return part;
    }
    static int Tall(string s, int w, IntPtr f) { IntPtr dc = Win.GetDC(IntPtr.Zero), was = Win.SelectObject(dc, f); var r = new Win.Rect(0, 0, w, 0); Win.DrawTextW(dc, s, -1, ref r, 0xC10); Win.SelectObject(dc, was); Win.ReleaseDC(IntPtr.Zero, dc); return r.B; }
    static int Wide(string s, IntPtr f) { IntPtr dc = Win.GetDC(IntPtr.Zero), was = Win.SelectObject(dc, f); var r = new Win.Rect(0, 0, 0, 0); Win.DrawTextW(dc, s, -1, ref r, 0xC20); Win.SelectObject(dc, was); Win.ReleaseDC(IntPtr.Zero, dc); return r.R; }
    static int Row(int y, params object[] buttons) {
        int x = S(18);
        for (int i = 0; i < buttons.Length; i += 2) { string t = (string)buttons[i + 1]; int w = Math.Min((int)Long(t, Face(135, 600)) + S(30), cardW - S(36)); Part("BUTTON", t, 0x1000B, (int)buttons[i], x, y, w, S(32), font); x += w + S(8); }
        return y + S(32);
    }
    static void Open(string how, bool front) {
        IntPtr now = Win.GetForegroundWindow(); bool had = card != IntPtr.Zero && now == card;
        if (!had && now != icon) before = now;
        Keep(); if (card != IntPtr.Zero) { IntPtr gone = card; card = IntPtr.Zero; Win.DestroyWindow(gone); } edit = IntPtr.Zero;
        mode = how; shownAt = Environment.TickCount; cardW = S(380); Bubble(""); int inner = cardW - S(36), y = S(16), low = S(16);
        card = Win.CreateWindowExW(0x88, "ProjectBotCard", how == "write" ? "Write to " + (bot == "" ? "a bot" : bot) : "Screen Use asks", 0x80000000, 0, 0, cardW, S(60), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        int round = 2; Win.DwmSetWindowAttribute(card, 33, ref round, 4);
        if (how == "write") {
            // What is being answered stands above it.
            if (askId != "" && askYes == "" && askId != "chat") { y += Label(askText, 0, S(18), y, inner) + S(8); } else y = S(9);
            int tall = Math.Max(S(22), Tall("A", inner, font)), send = S(32), top = y + (send - tall) / 2, x = S(18);
            if (bot == "") { string none = "Choose a bot in Settings, AI tools"; Part("STATIC", none, 0x80, Note, x, top, inner - S(70), tall, font); Part("BUTTON", "Open", 0x1000B, BtnOpen, cardW - S(80), y, S(66), send, font); }
            else {
                string to = bot + ":"; int tw = Math.Min(Wide(to, font) + S(2), S(120)); if (y == S(9)) { Part("STATIC", to, 0x4080, Note, x, top, tw, tall, font); x += tw + S(4); }
                edit = Part("EDIT", draft, 0x10080, 20, x, top, cardW - x - send - S(16), tall, font); Part("BUTTON", "\u2191", 0x1000B, BtnSend, cardW - send - S(8), y, send, send, font);
            }
            y += send; low = S(9);
        } else {
            shownAsk = askId; y += Label(askText, 0, S(18), y, inner) + S(5);
            if (askNote != "") y += Label(askNote, Note, S(18), y, inner);
            if (options.Length > 0) { y += S(4); for (int i = 0; i < options.Length; i++) y = Row(y + S(6), Option + i, options[i]); }
            if (askId == "chat") y = Row(y + S(12), BtnOpen, "Show me", BtnClose, "Later"); else if (askYes != "") y = Row(y + S(12), BtnYes, askYes, BtnNo, "Do not allow"); else y = Row(y + S(12), BtnReply, voice && !hearing ? "Answer" : "Type an answer");
        }
        cardH = y + low; PutCard();
        Win.ShowWindow(card, front ? 5 : 8);
        if (front) { Win.SetForegroundWindow(card); if (edit != IntPtr.Zero) { Win.SetFocus(edit); Win.SendMessageW(edit, 0xB1, new IntPtr(draft.Length), new IntPtr(draft.Length)); } }
    }
    /// What is written is not lost when the card goes.
    static void Keep() {
        if (edit == IntPtr.Zero) return;
        var s = new StringBuilder(Win.GetWindowTextLengthW(edit) + 1); Win.GetWindowTextW(edit, s, s.Capacity); draft = s.ToString();
    }
    static void Close(bool byOwner) {
        if (card == IntPtr.Zero) return;
        Keep(); string was = mode; bool front = Win.GetForegroundWindow() == card;
        IntPtr gone = card; card = edit = IntPtr.Zero; mode = "";
        // Back to where the owner was, before the window goes and Windows picks one.
        if (front && before != IntPtr.Zero) Win.SetForegroundWindow(before);
        Win.DestroyWindow(gone);
        if (was == "write" && askId != "" && shownAsk != askId) Open("ask", false);
    }
    static void Pressed(int id) {
        if (id == BtnYes || id == BtnNo) {
            if (mode != "ask" || askId == "" || unchecked(Environment.TickCount - shownAt) < TooSoon) return;
            string which = askId; askId = ""; Close(true); Say(id == BtnYes ? "yes" : "no", which); Show(); return;
        }
        if (id >= Option && id < Option + options.Length) {
            if (mode != "ask" || unchecked(Environment.TickCount - shownAt) < TooSoon) return;
            string which = askId; askId = ""; Close(true); Say("pick", which, (id - Option).ToString()); Show(); return;
        }
        if (id == BtnClose) Close(true);
        else if (id == BtnReply) { if (voice && !hearing) Talk(); else Open("write", true); }
        else if (id == BtnOpen) { Close(true); if (home.StartsWith("http://127.0.0.1:")) Win.ShellExecuteW(IntPtr.Zero, "open", home, null, null, 1); }
        else if (id == BtnSend && mode == "write") {
            Keep(); string text = draft.Trim(); if (text == "") return;
            draft = ""; Win.SendMessageW(edit, 0x0C, IntPtr.Zero, IntPtr.Zero); Close(true); Say("write", text);
        }
    }
    static void Toggle() {
        if (hearing) { Talk(); return; }
        if (card != IntPtr.Zero && Win.GetForegroundWindow() == card) Close(true);
        // An app or a press is allowed by hand only. Everything else can be said.
        else if (askId != "" && askYes != "") { if (mode == "ask") Win.SetForegroundWindow(card); else if (draft == "") Open("ask", true); else Open("write", true); }
        else if (voice && draft == "") Talk();
        else Open("write", true);
    }
    static void Menu() {
        IntPtr m = Win.CreatePopupMenu(); Win.Pt p; Win.GetCursorPos(out p);
        Win.AppendMenuW(m, 0, new IntPtr(1), "Type to " + (bot == "" ? "a bot" : bot)); if (voice) Win.AppendMenuW(m, 0, new IntPtr(5), hearing ? "Stop listening" : "Speak to " + (bot == "" ? "a bot" : bot)); if (busy) Win.AppendMenuW(m, 0, new IntPtr(2), "Stop");
        Win.AppendMenuW(m, 0, new IntPtr(3), "Open the chat"); Win.AppendMenuW(m, 0x800, IntPtr.Zero, null); Win.AppendMenuW(m, 0, new IntPtr(4), "Turn Screen Use off");
        Win.SetForegroundWindow(icon); int id = Win.TrackPopupMenu(m, 0x100, p.X, p.Y, 0, icon, IntPtr.Zero); Win.DestroyMenu(m); Chosen(id);
    }
    static void Chosen(int id) {
        if (leaving) return;
        if (id == 1) Open("write", true); else if (id == 5) Talk(); else if (id == 2) Say("stop"); else if (id == 3) Pressed(BtnOpen); else if (id == 4) Leave();
    }

    static IntPtr IconProc(IntPtr h, uint m, IntPtr w, IntPtr l) {
        switch (m) {
            case Heard:
                while (true) {
                    string[] p; lock (lines) { if (lines.Count == 0) break; p = lines.Dequeue(); }
                    // One line that makes no sense is no reason to go.
                    try { Hear(p); } catch (FormatException) { } catch (IndexOutOfRangeException) { } catch (OverflowException) { }
                }
                Show(); // once for all of them
                return IntPtr.Zero;
            case Ended: Win.PostQuitMessage(0); return IntPtr.Zero;
            case 0x111: Chosen((int)(w.ToInt64() & 0xFFFF)); return IntPtr.Zero;
            case 0x312: if (leaving) return IntPtr.Zero; if (w.ToInt32() == Escape) { speaks = false; Say("hush"); Show(); } else Toggle(); return IntPtr.Zero;                              // the shortcut
            case 0x113: 
                // Not from under the eyes: it stays while the pointer is there.
                Win.Pt over; Win.GetCursorPos(out over); if (bubble != IntPtr.Zero && over.X >= bubbleAt.L && over.X < bubbleAt.R && over.Y >= bubbleAt.T && over.Y < bubbleAt.B) Win.SetTimer(icon, w, 2000, IntPtr.Zero); else Bubble("");
                return IntPtr.Zero;
            case 0x21: return new IntPtr(3);                                        // a click does not take the keyboard away
            case 0x201: if (leaving) return IntPtr.Zero; Win.GetCursorPos(out grab); from = new Win.Pt(cx, cy); held = true; moved = false; Win.SetCapture(h); return IntPtr.Zero;
            case 0x200:
                if (held) { Win.Pt p; Win.GetCursorPos(out p); if (moved || Math.Abs(p.X - grab.X) + Math.Abs(p.Y - grab.Y) > S(6)) { moved = true; place = "own"; cx = from.X + p.X - grab.X; cy = from.Y + p.Y - grab.Y; Put(); Show(); } }
                return IntPtr.Zero;
            case 0x202:
                if (!held) return IntPtr.Zero;
                held = false; Win.ReleaseCapture();
                if (moved) { Say("at", cx.ToString(), cy.ToString()); return IntPtr.Zero; }
                int x = (short)(l.ToInt64() & 0xFFFF), y = (short)(l.ToInt64() >> 16 & 0xFFFF);
                if (stopR > 0 && Math.Abs(x - stopX) <= S(13) && Math.Abs(y - stopY) <= S(14)) Say("stop"); else Toggle();
                return IntPtr.Zero;
            case 0x205: if (!leaving) Menu(); return IntPtr.Zero;
            case 0x215: held = false; return IntPtr.Zero;                           // something else took the mouse
            case 0x7E: Put(); Show(); break;                                        // another screen, or another size of it
            case 0x2E0: spoken = drawn = ""; Fonts(); Put(); Show(); return IntPtr.Zero;
        }
        return Win.DefWindowProcW(h, m, w, l);
    }
    static IntPtr CardProc(IntPtr h, uint m, IntPtr w, IntPtr l) {
        switch (m) {
            case 0x14: Win.Rect r; Win.GetClientRect(h, out r); Win.FillRect(w, ref r, back); return new IntPtr(1);
            case 0x138: Win.SetTextColor(w, Win.GetDlgCtrlID(l) == Note ? 0xB8B8B8u : 0xFFFFFFu); Win.SetBkColor(w, 0x0D0B0B); return back;
            case 0x133: Win.SetTextColor(w, 0xFFFFFF); Win.SetBkColor(w, 0x0D0B0B); return field;
            case 0x400: return new IntPtr(mode == "write" && bot != "" ? 0x534B0000 | BtnSend : 0);
            case 0x111: if ((w.ToInt64() >> 16 & 0xFFFF) == 0) Pressed((int)(w.ToInt64() & 0xFFFF)); return IntPtr.Zero;
            case 0x10: Close(true); return IntPtr.Zero;
            case 0x2B: Button((Win.Draw)Marshal.PtrToStructure(l, typeof(Win.Draw))); return new IntPtr(1);
        }
        return Win.DefWindowProcW(h, m, w, l);
    }
    /// A button with round ends and a smooth edge; with a ring when the keyboard is on it.
    static void Round(IntPtr to, Win.Rect box, uint rgb, bool ring) {
        int w = box.R - box.L, h = box.B - box.T; IntPtr dc = Win.CreateCompatibleDC(to), bits; var info = new Win.Bitmap { Size = 40, Width = w, Height = -h, Planes = 1, Bits = 32 };
        IntPtr picture = Win.CreateDIBSection(dc, ref info, 0, out bits, IntPtr.Zero, 0), old = Win.SelectObject(dc, picture); var px = new int[w * h]; var c = new float[4];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            float d = Box(x + .5f, y + .5f, w / 2f, h / 2f, w / 2f, h / 2f, h / 2f); c[0] = Dark >> 16; c[1] = Dark >> 8 & 255; c[2] = Dark & 255; c[3] = 1;
            if (ring) { Over(c, 0x8BA4FF, Clamp(.5f - d)); Over(c, Dark, Clamp(.5f - d - S(2))); } Over(c, rgb, Clamp(.5f - d - (ring ? S(3) : 0)));
            px[y * w + x] = (int)(c[0] + .5f) << 16 | (int)(c[1] + .5f) << 8 | (int)(c[2] + .5f);
        }
        Marshal.Copy(px, 0, bits, px.Length); Win.BitBlt(to, box.L, box.T, w, h, dc, 0, 0, 0xCC0020); Win.SelectObject(dc, old); Win.DeleteObject(picture); Win.DeleteDC(dc);
    }
    static void Button(Win.Draw d) {
        if (d.Type == 5) {
            var t = new StringBuilder(2000); Win.GetWindowTextW(d.Window, t, 2000); bool head = Win.GetDlgCtrlID(d.Window) != Note; var all = d.Box; IntPtr f = head ? Face(155, 600) : Face(130, 400);
            Win.FillRect(d.Dc, ref all, back); Write(d.Dc, all, Lines(t.ToString(), f, all.R - all.L), f, S(head ? 21 : 18), head ? 0xF8F7F7u : 0xADA5A5u, false); return;
        }
        bool main = d.Id == BtnSend || d.Id == BtnYes || d.Id == BtnReply, down = (d.State & 1) != 0, focus = (d.State & 0x10) != 0; var r = d.Box;
        Win.FillRect(d.Dc, ref r, back);
        Round(d.Dc, r, main ? (down ? 0xCCCCCCu : 0xF7F7F8u) : down ? 0x4A4A50u : 0x2C2C31u, focus);
        var s = new StringBuilder(80); Win.GetWindowTextW(d.Window, s, 80); IntPtr face = Face(135, 600); string words = s.ToString(); while (words.Length > 3 && Long(words, face) > r.R - r.L - S(16)) words = words.Substring(0, words.Length - 2).TrimEnd('…') + "…";
        Write(d.Dc, r, new[] { words }, face, S(20), main ? 0x141414u : 0xFFFFFFu, true);
    }
    static void Fonts() {
        uint dpi = Win.GetDpiForWindow(icon); scale = dpi == 0 ? 1 : dpi / 96f;
        if (font != IntPtr.Zero) { Win.DeleteObject(font); foreach (var f in faces.Values) Win.DeleteObject(f); faces.Clear(); if (card != IntPtr.Zero) Close(false); }
font = Win.CreateFontW(-S(15), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, Family());
    }
    static void Main() {
        Win.SetProcessDpiAwarenessContext(new IntPtr(-4));
        to = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        back = Win.CreateSolidBrush(0x0D0B0B); field = back;
        var a = new Win.Kind { Proc = iconProc, Name = "ProjectBotIcon", Cursor = Win.LoadCursorW(IntPtr.Zero, new IntPtr(32649)) }; Win.RegisterClassW(ref a);
        var b = new Win.Kind { Proc = cardProc, Name = "ProjectBotCard", Cursor = Win.LoadCursorW(IntPtr.Zero, new IntPtr(32512)) }; Win.RegisterClassW(ref b);
        a.Name = "ProjectBotBubble"; Win.RegisterClassW(ref a);
        // layered, over the others, not in Alt+Tab, never takes the keyboard
        icon = Win.CreateWindowExW(0x08080088, "ProjectBotIcon", "Screen Use", 0x80000000, 0, 0, 1, 1, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        Fonts(); new Thread(Listen, 256 * 1024) { IsBackground = true }.Start();
        Put(); Show(); Win.ShowWindow(icon, 8); Say("ready");
        Win.Msg m;
        while (Win.GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) {
            if (card != IntPtr.Zero && Win.IsDialogMessageW(card, ref m)) continue;
            Win.TranslateMessage(ref m); Win.DispatchMessageW(ref m);
        }
    }
}
