// The hands and eyes of desktop control: a small program that reads one window in words, presses its controls and takes
// its picture. server/desktop/helper.ts builds it with the compiler that is a part of Windows (C# 5) and talks to it in
// lines of JSON. It decides nothing: which apps are allowed and what needs a yes is decided by the app, but the checks
// that must hold at the very moment of a press are here as well. It has no network and writes no file.
// Of what the owner does it looks only at Esc, while a bot works, and at when the last input was. Never at what they type.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;

class Refusal : Exception { public Refusal(string words) : base(words) { } }

static class Native {
    public delegate bool EachWindow(IntPtr window, IntPtr data);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct Pt { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct LastInput { public uint Size; public uint Time; }
    [StructLayout(LayoutKind.Sequential)] public struct Mouse { public int X, Y; public int Data; public uint Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)] public struct Key { public ushort Vk, Scan; public uint Flags, Time; public IntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)] public struct Either { [FieldOffset(0)] public Mouse Mouse; [FieldOffset(0)] public Key Key; }
    [StructLayout(LayoutKind.Sequential)] public struct Input { public uint Type; public Either Of; }

    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EachWindow each, IntPtr data);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EachWindow each, IntPtr data);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr w);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr w);
    [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr w);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr w);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w, int how);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr w);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr w, uint which);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr w, uint which);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Pt p);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w, out Rect r);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr w, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr w, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr w, IntPtr dc, uint flags);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
    [StructLayout(LayoutKind.Sequential)] public struct RawDevice { public ushort Page, Usage; public uint Flags; public IntPtr Target; }
    [DllImport("user32.dll", SetLastError = true)] public static extern bool RegisterRawInputDevices(RawDevice[] devices, uint count, uint size);
    [DllImport("user32.dll")] public static extern uint GetRawInputData(IntPtr input, uint what, byte[] data, ref uint size, uint head);
    [DllImport("user32.dll")] public static extern int GetMessageTime();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeoutW(IntPtr w, uint m, IntPtr a, StringBuilder b, uint how, uint ms, out IntPtr answer);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeoutW(IntPtr w, uint m, IntPtr a, string b, uint how, uint ms, out IntPtr answer);
    [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeoutW(IntPtr w, uint m, IntPtr a, IntPtr b, uint how, uint ms, out IntPtr answer);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr w);
    [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr w);
    [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr w, int what);
    [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LastInput l);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out Pt p);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, Input[] all, int size);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr w, int what, out int value, int size);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr w, int what, out Rect value, int size);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder s, ref uint n);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern int GetPackageFamilyName(IntPtr h, ref uint n, StringBuilder s);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr h, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool GetTokenInformation(IntPtr t, int what, out int value, int size, out int needed);
}

class Listed {
    public string Id;
    public int N; public AutomationElement El; public string Type, Name, Value, State; public bool Password, Enabled, Focused;
    public int X, Y, W, H, Depth; public bool Usable;
}

static class Desk {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static readonly object Out = new object();
    static void Say(object o) { lock (Out) { Console.Out.WriteLine(Json.Serialize(o)); Console.Out.Flush(); } }

    // ---- what was asked, and Stop --------------------------------------------------------------
    static volatile int stops;          // counted up by every Stop, so an action that waits knows it is over
    static volatile bool watching;
    static int ownInput;                // when this program last sent input itself (Environment.TickCount)
    [ThreadStatic] static int startedAt;
    [ThreadStatic] static long ownerMs;
    static void Still() { if (stops != startedAt) throw new Refusal("stopped"); }

    // Esc twice, wherever the owner is. Windows hands over each key with its time ("raw input"), so a short tap is not
    // missed on a busy computer, as it was when the key was only looked at now and then. It is no hook: it slows no key down,
    // holds none back, runs only while a bot works, and nothing but Esc is looked at.
    class EscWindow : System.Windows.Forms.NativeWindow {
        bool was; int last;
        public EscWindow() { CreateHandle(new System.Windows.Forms.CreateParams { Parent = new IntPtr(-3) }); }
        protected override void WndProc(ref System.Windows.Forms.Message m) {
            if (m.Msg == 0xFF && watching) {
                int head = 8 + 2 * IntPtr.Size; uint size = 0;
                Native.GetRawInputData(m.LParam, 0x10000003, null, ref size, (uint)head);
                var b = new byte[size];
                if (size >= head + 8 && Native.GetRawInputData(m.LParam, 0x10000003, b, ref size, (uint)head) == size
                    && BitConverter.ToInt32(b, 0) == 1 && BitConverter.ToUInt16(b, head + 6) == 0x1B)
                    Esc((BitConverter.ToUInt16(b, head + 2) & 1) == 0, Native.GetMessageTime());
            }
            base.WndProc(ref m);
        }
        void Esc(bool down, int at) {
            if (down && !was && Math.Abs(unchecked(at - escSent)) > 400) {
                if (last != 0 && unchecked(at - last) < 700) { stops++; LetGo(); Say(new { @event = "stop" }); last = 0; } else last = at;
            }
            was = down;
        }
    }
    static EscWindow escWindow;
    static readonly ManualResetEvent escReady = new ManualResetEvent(false);
    static void WatchEsc() { escWindow = new EscWindow(); escReady.Set(); System.Windows.Forms.Application.Run(); }
    static bool Watch(bool on) {
        escReady.WaitOne();
        var d = new[] { new Native.RawDevice { Page = 1, Usage = 6, Flags = on ? 0x100u : 1u, Target = on ? escWindow.Handle : IntPtr.Zero } };
        if (on != watching && !Native.RegisterRawInputDevices(d, 1, (uint)Marshal.SizeOf(typeof(Native.RawDevice)))) throw new InvalidOperationException("Esc cannot be watched");
        watching = on; return true;
    }
    static int escSent = -100000;

    /// The owner's hand comes first: wait until nothing was typed or moved for a moment. What needs neither the mouse nor the
    /// keyboard waits only while the owner is in that same window, so a bot can work behind the app in use.
    static void OwnerIsQuiet(IntPtr w, bool hands) {
        if (!hands && !Front(w)) return;
        var clock = Stopwatch.StartNew();
        try { WaitForOwner(clock); }
        finally { ownerMs += clock.ElapsedMilliseconds; }
    }
    static void WaitForOwner(Stopwatch clock) {
        while (true) {
            Still();
            // They write to a bot at the icon, or answer it (scripts/desktop-icon.cs): a pause there is no invitation.
            if (Class(Native.GetForegroundWindow()) == "ProjectBotCard") { if (clock.ElapsedMilliseconds > 15000) throw new Refusal("owner-busy"); Thread.Sleep(40); continue; }
            var l = new Native.LastInput { Size = 8 };
            Native.GetLastInputInfo(ref l);
            int since = Environment.TickCount - unchecked((int)l.Time);
            bool own = Math.Abs(unchecked((int)l.Time) - ownInput) < 60;
            if (own || since > 700) return;
            if (clock.ElapsedMilliseconds > 15000) throw new Refusal("owner-busy");
            Thread.Sleep(40);
        }
    }

    // ---- windows and who they belong to --------------------------------------------------------
    static string Text(IntPtr w) { var s = new StringBuilder(400); Native.GetWindowTextW(w, s, 400); return s.ToString(); }
    static string Class(IntPtr w) { var s = new StringBuilder(200); Native.GetClassNameW(w, s, 200); return s.ToString(); }
    static uint Pid(IntPtr w) { uint p; Native.GetWindowThreadProcessId(w, out p); return p; }
    static string PathOf(uint pid, out string family, out bool elevated) {
        family = ""; elevated = true;
        IntPtr h = Native.OpenProcess(0x1000, false, pid);
        if (h == IntPtr.Zero) return "";
        try {
            var s = new StringBuilder(1024); uint n = 1024;
            string path = Native.QueryFullProcessImageNameW(h, 0, s, ref n) ? s.ToString() : "";
            var f = new StringBuilder(256); uint m = 256;
            if (Native.GetPackageFamilyName(h, ref m, f) == 0) family = f.ToString();
            IntPtr t; int v, need;
            // A process whose rights cannot be read has more than this one.
            if (Native.OpenProcessToken(h, 8, out t)) { if (Native.GetTokenInformation(t, 20, out v, 4, out need)) elevated = v != 0; Native.CloseHandle(t); }
            return path;
        } finally { Native.CloseHandle(h); }
    }
    /// Apps from the store live in a window of ApplicationFrameHost. The app itself is the owner of a window inside it.
    static uint AppPid(IntPtr w) {
        uint pid = Pid(w);
        if (Class(w) != "ApplicationFrameWindow") return pid;
        uint inner = 0;
        Native.EnumChildWindows(w, (c, d) => { uint p = Pid(c); if (p != pid && p != 0) { inner = p; return false; } return true; }, IntPtr.Zero);
        return inner; // 0 while it is still starting: then it is nobody's, and is not shown
    }
    static bool Shown(IntPtr w) {
        int cloaked;
        return Native.IsWindowVisible(w) && !(Native.DwmGetWindowAttribute(w, 14, out cloaked, 4) == 0 && cloaked != 0);
    }
    /// As administrator this program reaches the others that are.
    static readonly bool Admin = new System.Security.Principal.WindowsPrincipal(System.Security.Principal.WindowsIdentity.GetCurrent()).IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
    static object About(IntPtr w) {
        uint pid = AppPid(w); if (pid == 0) return null;
        string family; bool elevated; string path = PathOf(pid, out family, out elevated);
        return new { window = w.ToInt64(), pid = pid, title = Text(w), path = path, family = family, elevated = elevated && !Admin, front = Native.GetForegroundWindow() == w, small = Native.IsIconic(w), owner = Native.GetWindow(w, 4).ToInt64() };
    }
    static List<IntPtr> Top() {
        var all = new List<IntPtr>();
        Native.EnumWindows((w, d) => { if (Shown(w)) all.Add(w); return true; }, IntPtr.Zero);
        return all;
    }
    static object Windows() {
        return Top().Where(w => Text(w) != "").Select(w => { Native.Rect r; Native.GetWindowRect(w, out r); return (r.Right - r.Left > 60 && r.Bottom - r.Top > 30) || Native.IsIconic(w) ? About(w) : null; }).Where(x => x != null).ToList();
    }
    static IntPtr Mine(Dictionary<string, object> q) {
        var w = new IntPtr(Convert.ToInt64(q["window"]));
        if (!Native.IsWindow(w)) throw new Refusal("gone");
        if (AppPid(w) != Convert.ToUInt32(q["pid"])) throw new Refusal("gone");
        return w;
    }

    // ---- reading -------------------------------------------------------------------------------
    const int Most = 400;
    static readonly Dictionary<string, int> Numbers = new Dictionary<string, int>();
    static readonly Dictionary<int, Listed> Known = new Dictionary<int, Listed>();
    static long knownWindow; static int next = 1;
    static readonly CacheRequest Cache = MakeCache();
    static CacheRequest MakeCache() {
        var c = new CacheRequest { TreeScope = TreeScope.Element | TreeScope.Subtree, TreeFilter = Automation.ControlViewCondition, AutomationElementMode = AutomationElementMode.Full };
        foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.IsEnabledProperty, AutomationElement.IsOffscreenProperty, AutomationElement.IsPasswordProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.HasKeyboardFocusProperty, AutomationElement.RuntimeIdProperty,
            AutomationElement.IsInvokePatternAvailableProperty, ValuePattern.ValueProperty, TogglePattern.ToggleStateProperty, SelectionItemPattern.IsSelectedProperty, ExpandCollapsePattern.ExpandCollapseStateProperty }) c.Add(p);
        return c;
    }
    static readonly HashSet<ControlType> Usable = new HashSet<ControlType> { ControlType.Button, ControlType.CheckBox, ControlType.ComboBox, ControlType.Edit, ControlType.Document, ControlType.Hyperlink, ControlType.ListItem, ControlType.MenuItem, ControlType.RadioButton, ControlType.TabItem, ControlType.TreeItem, ControlType.SplitButton, ControlType.Slider, ControlType.Spinner, ControlType.DataItem };
    static T Get<T>(AutomationElement e, AutomationProperty p, T other) {
        try { object v = e.GetCachedPropertyValue(p, true); return v is T ? (T)v : other; } catch (InvalidOperationException) { return other; }
    }
    static string Short(string s, int n) { s = s ?? ""; return s.Length > n ? s.Substring(0, n) + "..." : s; }

    static void Walk(AutomationElement e, int depth, List<Listed> all, HashSet<string> seenIds) {
        if (all.Count >= Most || depth > 40) return;
        Listed me = null;
        try {
            var type = e.Cached.ControlType; var box = e.Cached.BoundingRectangle;
            bool seen = !e.Cached.IsOffscreen && !box.IsEmpty && box.Width >= 1 && box.Height >= 1;
            string name = e.Cached.Name ?? "";
            bool secret = e.Cached.IsPassword;
            string value = secret ? "" : Get(e, ValuePattern.ValueProperty, "");
            bool usable = Usable.Contains(type) || (type == ControlType.Custom && Get(e, AutomationElement.IsInvokePatternAvailableProperty, false));
            bool words = type == ControlType.Text || type == ControlType.Document || type == ControlType.Edit || type == ControlType.StatusBar || type == ControlType.Header || type == ControlType.HeaderItem || type == ControlType.Image || type == ControlType.ProgressBar || type == ControlType.Window || type == ControlType.Group || type == ControlType.Pane;
            if (depth > 0 && seen && (usable || (words && (name != "" || value != "")))) {
                var state = new List<string>();
                var on = Get(e, TogglePattern.ToggleStateProperty, ToggleState.Indeterminate);
                object raw = null; try { raw = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true); } catch (InvalidOperationException) { }
                if (raw is ToggleState) state.Add(on == ToggleState.On ? "on" : on == ToggleState.Off ? "off" : "partly on");
                if (Get(e, SelectionItemPattern.IsSelectedProperty, false)) state.Add("chosen");
                object open = null; try { open = e.GetCachedPropertyValue(ExpandCollapsePattern.ExpandCollapseStateProperty, true); } catch (InvalidOperationException) { }
                if (open is ExpandCollapseState && (ExpandCollapseState)open != ExpandCollapseState.LeafNode) state.Add((ExpandCollapseState)open == ExpandCollapseState.Collapsed ? "closed" : "open");
                // Asking Windows for help on every control slows down the whole tree. Only an unnamed one needs it.
                if (name == "" && usable) name = e.Current.HelpText ?? "";
                if (type == ControlType.ComboBox && value == "") value = Chosen(ListWindow(e));
                if (type == ControlType.Document && value == "" && !secret) value = DocumentText(e);
                me = new Listed { El = e, Type = type.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant(), Name = Short(name, 300), Value = value == name ? "" : Short(value, type == ControlType.Document ? 6000 : 500), Password = secret, Enabled = e.Cached.IsEnabled, Focused = e.Cached.HasKeyboardFocus, State = string.Join(", ", state), X = (int)box.X, Y = (int)box.Y, W = (int)box.Width, H = (int)box.Height, Depth = depth, Usable = usable };
                me.Id = string.Join(".", e.GetRuntimeId());
                // A dialog is in the tree of its window and a window of its own.
                if (!seenIds.Add(me.Id)) return;
                all.Add(me);
            }
        } catch (ElementNotAvailableException) { return; }
        foreach (AutomationElement c in e.CachedChildren) Walk(c, me == null ? depth + (depth == 0 ? 1 : 0) : depth + 1, all, seenIds);
    }
    // ---- the drop-down lists of older programs, which do not tell UI Automation what is chosen ---
    static IntPtr ListWindow(AutomationElement e) {
        try { IntPtr w = new IntPtr(e.Current.NativeWindowHandle); return w != IntPtr.Zero && Class(w).ToUpperInvariant().Contains("COMBOBOX") ? w : IntPtr.Zero; } catch (Exception) { return IntPtr.Zero; }
    }
    static string Chosen(IntPtr list) {
        if (list == IntPtr.Zero) return "";
        var s = new StringBuilder(300); IntPtr n; return Native.SendMessageTimeoutW(list, 0x0D, new IntPtr(300), s, 2, 300, out n) == IntPtr.Zero ? "" : s.ToString();
    }
    /// Chooses an entry by its words, as a click would, without the mouse. False where this is no such list.
    static bool Choose(Listed l, string text) {
        IntPtr list = ListWindow(l.El), at, n; if (list == IntPtr.Zero) return false;
        if (Native.SendMessageTimeoutW(list, 0x158, new IntPtr(-1), text, 2, 1000, out at) == IntPtr.Zero) throw new Refusal("slow");
        if (at.ToInt64() < 0 || (int)at.ToInt64() == -1) { if ((Native.GetWindowLongW(list, -16) & 3) == 3) throw new Refusal("no-entry"); return false; }
        Still(); Native.SendMessageTimeoutW(list, 0x14E, at, IntPtr.Zero, 2, 1000, out n);
        // The program hears of it as it does from a click: chosen, and the list is done.
        IntPtr parent = Native.GetParent(list); int id = Native.GetDlgCtrlID(list) & 0xFFFF;
        foreach (int what in new[] { 9, 1 }) Native.SendMessageTimeoutW(parent, 0x111, new IntPtr(what << 16 | id), list, 2, 2000, out n);
        if (Chosen(list) != text && !Chosen(list).Equals(text, StringComparison.OrdinalIgnoreCase)) throw new Refusal("changed");
        return true;
    }
    static string DocumentText(AutomationElement e) {
        try { object p; if (e.TryGetCurrentPattern(TextPattern.Pattern, out p)) return ((TextPattern)p).DocumentRange.GetText(6000); } catch (Exception) { }
        return "";
    }
    /// Menus and lists of the app that lie over its window without being in its tree.
    static IEnumerable<IntPtr> With(IntPtr w) {
        uint pid = AppPid(w), host = Pid(w);
        yield return w;
        foreach (var o in Top()) {
            if (o == w) continue;
            uint p = Pid(o);
            if (p != pid && p != host) continue;
            string c = Class(o);
            if (Native.GetWindow(o, 4) == w || c == "#32768" || c.Contains("Popup") || c.Contains("DropDown") || c == "ComboLBox") yield return o;
        }
    }
    static List<Listed> ReadNow(IntPtr w, int ms, Task skip = null) {
        uint pid = AppPid(w);
        var clock = Stopwatch.StartNew();
        if (knownWindow != w.ToInt64()) { Numbers.Clear(); knownWindow = w.ToInt64(); }
        Known.Clear();
        var all = InTime(() => {
            // Windows may still be returning a tree after its caller gave up. Only one tree at a time.
            if (!Monitor.TryEnter(Cache, ms)) throw new Refusal("slow");
            try {
                Still();
                if (clock.ElapsedMilliseconds >= ms) throw new Refusal("slow");
                if (pid == 0 || AppPid(w) != pid) throw new Refusal("gone");
                var items = new List<Listed>(); var seen = new HashSet<string>();
                foreach (var o in With(w)) {
                    if (skip != null && skip.IsCompleted) throw new Refusal("skipped");
                    try {
                        using (Cache.Activate()) {
                            var root = AutomationElement.FromHandle(o);
                            if (skip != null && skip.IsCompleted) throw new Refusal("skipped");
                            Walk(root, 0, items, seen);
                        }
                    } catch (ElementNotAvailableException) { } catch (ArgumentException) { } catch (COMException) { }
                }
                return items;
            } finally { Monitor.Exit(Cache); }
        }, ms, skip);
        Still();
        // Only the command queue may assign control numbers. A skipped or timed-out tree can never replace them.
        foreach (var l in all) {
            int n; if (!Numbers.TryGetValue(l.Id, out n)) { n = next++; Numbers[l.Id] = n; }
            l.N = n; Known[n] = l;
        }
        return all;
    }
    /// An app that is only just starting has a window and nothing in it yet.
    static List<Listed> Read(IntPtr w, int patience, Task skip = null) {
        var clock = Stopwatch.StartNew(); int torn = 0;
        while (true) {
            if (Native.IsHungAppWindow(w)) throw new Refusal("hung");
            List<Listed> all;
            // Windows can hand over a page that changes right then in halves. Its own code trips over that, and the next read is whole.
            try { all = ReadNow(w, 12000, skip); }
            catch (Exception e) { if (!(e.InnerException is IndexOutOfRangeException) || ++torn > 5) throw; Thread.Sleep(60); continue; }
            if (all.Count(l => l.Usable && l.Y > 0 && !IsFrame(l)) > 0 || clock.ElapsedMilliseconds > patience) return all;
            Thread.Sleep(80);
        }
    }
    static bool IsFrame(Listed l) { return l.Type == "button" && (l.Name.StartsWith("Minimi") || l.Name.StartsWith("Maximi") || l.Name.StartsWith("Close") || l.Name.StartsWith("Restore")); }
    static T InTime<T>(Func<T> work, int ms, Task skip = null) {
        T made = default(T); Exception wrong = null; int at = startedAt;
        var done = skip == null ? null : new TaskCompletionSource<bool>();
        var t = new Thread(() => {
            startedAt = at;
            try { made = work(); } catch (Exception e) { wrong = e; }
            if (done != null) done.SetResult(true);
        }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.MTA); t.Start();
        if (skip == null) { if (!t.Join(ms)) throw new Refusal("slow"); }
        else {
            int which = Task.WaitAny(new Task[] { skip, done.Task }, ms);
            if (which == 0) throw new Refusal("skipped");
            if (which < 0) throw new Refusal("slow");
        }
        if (wrong is Refusal) throw new Refusal(wrong.Message);
        if (wrong is ElementNotAvailableException) throw new Refusal("changed");
        if (wrong != null) throw new Exception(wrong.Message, wrong);
        return made;
    }
    static object Page(IntPtr w, List<Listed> all) {
        Native.Rect r = Bounds(w);
        return new { title = Text(w), left = r.Left, top = r.Top, front = Native.GetForegroundWindow() == w, full = all.Count >= Most, list = all.Select(l => new { n = l.N, type = l.Type, name = l.Name, value = l.Value, state = l.State, password = l.Password, enabled = l.Enabled, focused = l.Focused, usable = l.Usable, depth = l.Depth, x = l.X - r.Left, y = l.Y - r.Top, w = l.W, h = l.H }).ToList() };
    }
    static Native.Rect Bounds(IntPtr w) { Native.Rect r; if (Native.DwmGetWindowAttribute(w, 9, out r, 16) != 0) Native.GetWindowRect(w, out r); return r; }

    // ---- acting --------------------------------------------------------------------------------
    static Listed Find(IntPtr w, Dictionary<string, object> q) {
        int n = Convert.ToInt32(q["n"]); Listed l;
        if (knownWindow != w.ToInt64() || !Known.TryGetValue(n, out l)) throw new Refusal("changed");
        // It must still be what the app decided about.
        InTime(() => {
            if (l.Type != "document" && l.Type != "edit") {
                string name = l.El.Current.Name ?? "";
                if (name != (l.El.Cached.Name ?? "")) throw new Refusal("changed");
                if (name == "" && l.Usable && Short(l.El.Current.HelpText, 300) != l.Name) throw new Refusal("changed");
            }
            if (!l.El.Current.IsEnabled) throw new Refusal("disabled");
            return 0;
        }, 2000);
        return l;
    }
    static void ToFront(IntPtr w) {
        if (Native.IsIconic(w)) Native.ShowWindow(w, 9);
        for (int i = 0; i < 6; i++) {
            IntPtr f = Native.GetForegroundWindow();
            if (f == w || With(w).Contains(f)) return;
            // Windows lets only the program with the last input change what is in front. 0xE8 is a key that means nothing.
            if (i > 0) Send(KeyOf(0xE8, 0, 0), KeyOf(0xE8, 0, 2));
            uint p, there = Native.GetWindowThreadProcessId(f, out p), here = Native.GetCurrentThreadId();
            Native.AttachThreadInput(here, there, true);
            Native.BringWindowToTop(w); Native.SetForegroundWindow(w);
            Native.AttachThreadInput(here, there, false);
            Thread.Sleep(50);
        }
        throw new Refusal("not-front");
    }
    static bool Front(IntPtr w) { IntPtr f = Native.GetForegroundWindow(); return f == w || With(w).Contains(f); }
    static void Send(params Native.Input[] all) {
        ownInput = Environment.TickCount;
        if (Native.SendInput((uint)all.Length, all, Marshal.SizeOf(typeof(Native.Input))) != all.Length) throw new Refusal("no-input");
        ownInput = Environment.TickCount;
    }
    static Native.Input KeyOf(ushort vk, ushort scan, uint flags) { return new Native.Input { Type = 1, Of = new Native.Either { Key = new Native.Key { Vk = vk, Scan = scan, Flags = flags } } }; }
    static Native.Input MouseOf(uint flags, int data) { return new Native.Input { Type = 0, Of = new Native.Either { Mouse = new Native.Mouse { Flags = flags, Data = data } } }; }
    static volatile bool dragging;
    static void LetGo() { if (dragging) { dragging = false; Send(MouseOf(4, 0)); } foreach (ushort k in new ushort[] { 0x10, 0x11, 0x12, 0x5B }) if ((Native.GetAsyncKeyState(k) & 0x8000) != 0) Send(KeyOf(k, 0, 2)); }
    static void Move(int x, int y) { ownInput = Environment.TickCount; Native.SetCursorPos(x, y); ownInput = Environment.TickCount; }
    /// What lies at a point must be the window that is meant, or on the whole screen (no window) anything but ProjectBot's own
    /// icon and card, where the owner answers. Windows drops a click on a program with more rights without a word.
    static void MayTouch(IntPtr w, int x, int y) {
        IntPtr there = Native.GetAncestor(Native.WindowFromPoint(new Native.Pt { X = x, Y = y }), 2);
        if (w != IntPtr.Zero) { if (!With(w).Contains(there)) throw new Refusal("covered"); return; }
        if (Class(there).StartsWith("ProjectBot")) throw new Refusal("ours");
        string family; bool elevated; PathOf(Pid(there), out family, out elevated); if (elevated && !Admin && there != IntPtr.Zero && Class(there) != "Shell_TrayWnd") throw new Refusal("admin");
    }
    static void ClickAt(IntPtr w, int x, int y, string how = "click", int[] to = null) {
        OwnerIsQuiet(w, true); if (w != IntPtr.Zero) ToFront(w);
        MayTouch(w, x, y); if (to != null) MayTouch(w, to[0], to[1]);
        Native.Pt old; Native.GetCursorPos(out old);
        Still(); Move(x, y);
        if (how == "hover") { Send(MouseOf(1, 0)); Thread.Sleep(350); return; }
        if (to != null) {
            Thread.Sleep(40); dragging = true; Send(MouseOf(2, 0));
            try { for (int i = 1; i <= 16; i++) { Thread.Sleep(15); Still(); Move(x + (to[0] - x) * i / 16, y + (to[1] - y) * i / 16); Send(MouseOf(1, 0)); } Thread.Sleep(60); }
            finally { if (dragging) { dragging = false; Send(MouseOf(4, 0)); } }
        }
        else if (how == "right") Send(MouseOf(8, 0), MouseOf(16, 0));
        else if (how == "middle") Send(MouseOf(32, 0), MouseOf(64, 0));
        else { Send(MouseOf(2, 0), MouseOf(4, 0)); if (how == "double") Send(MouseOf(2, 0), MouseOf(4, 0)); }
        Thread.Sleep(40); Move(old.X, old.Y);
    }
    // Looking up a pattern can block just as invoking it can. Only one side can leave the waiting state:
    // either the deadline cancels the lookup, or the worker commits to one action, whose result may be unknown.
    static string AskControl(Func<Action> lookup, int ms) {
        const int waiting = 0, begun = 1, cancelled = 2;
        int state = waiting, at = startedAt; Exception wrong = null;
        var clock = Stopwatch.StartNew();
        var t = new Thread(() => {
            startedAt = at;
            try {
                Action press = lookup();
                if (clock.ElapsedMilliseconds >= ms) throw new Refusal("slow");
                Still();
                if (press == null || Interlocked.CompareExchange(ref state, begun, waiting) != waiting) return;
                press();
            } catch (Exception e) { wrong = e; }
        }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.MTA); t.Start();
        // A button that opens a dialog may answer only when that closes. It was pressed, so it is never pressed again.
        if (!t.Join(ms)) return Interlocked.CompareExchange(ref state, cancelled, waiting) == waiting ? "slow" : "unsure";
        if (wrong is Refusal) throw wrong;
        if (state == begun) return wrong == null ? "asked" : "unsure";
        if (wrong != null) throw new Refusal("changed");
        return null;
    }
    /// The app is asked to press its control, which needs neither the mouse nor the front. Only what cannot be asked is clicked.
    static string Press(IntPtr w, Dictionary<string, object> q) {
        OwnerIsQuiet(w, false); Still(); Mine(q);
        var l = Find(w, q);
        string how = AskControl(() => {
            object p; var e = l.El;
            bool list = l.Type == "listitem" || l.Type == "tabitem" || l.Type == "treeitem" || l.Type == "radiobutton" || l.Type == "dataitem";
            if (list && e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) return ((SelectionItemPattern)p).Select;
            if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) return ((InvokePattern)p).Invoke;
            if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) return ((TogglePattern)p).Toggle;
            if (e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) {
                var x = (ExpandCollapsePattern)p;
                if (x.Current.ExpandCollapseState == ExpandCollapseState.Collapsed) return x.Expand;
                return x.Collapse;
            }
            return null;
        }, 1200);
        if (how != null) return how;
        Still();
        ClickAt(w, l.X + l.W / 2, l.Y + l.H / 2);
        return "clicked";
    }
    /// The owner has turned Screen Use on for this bot: password fields too.
    static volatile bool free;
    static void TypeText(IntPtr w, string text) {
        for (int i = 0; i < text.Length; i += 12) {
            Still(); if (w != IntPtr.Zero && !Front(w)) throw new Refusal("not-front");
            if (!free && AutomationElement.FocusedElement.Current.IsPassword) throw new Refusal("password");
            var part = text.Substring(i, Math.Min(12, text.Length - i)); var all = new List<Native.Input>();
            foreach (char c in part) {
                if (c == '\r') continue;
                if (c == '\n') { all.Add(KeyOf(0x0D, 0, 0)); all.Add(KeyOf(0x0D, 0, 2)); continue; }
                all.Add(KeyOf(0, c, 4)); all.Add(KeyOf(0, c, 6));
            }
            if (all.Count > 0) Send(all.ToArray()); Thread.Sleep(8);
        }
    }
    static string Type(IntPtr w, Listed l, string text, bool replace) {
        if (!free && (l.Password || InTime(() => l.El.Current.IsPassword, 2000))) throw new Refusal("password");
        OwnerIsQuiet(w, false); Still();
        if (replace && l.Type == "combobox" && Choose(l, text)) return "asked";
        if (replace && l.Type != "document") {
            bool set = InTime(() => {
                object p; if (!l.El.TryGetCurrentPattern(ValuePattern.Pattern, out p)) return false;
                var v = (ValuePattern)p; if (v.Current.IsReadOnly) return false;
                Still(); try { v.SetValue(text); } catch (InvalidOperationException) { return false; }
                // A password field does not say what is in it now.
                return l.Password || v.Current.Value == text;
            }, 4000);
            if (set) return "asked";
        }
        // As keys, a new line is Enter and a tab goes to the next field: the rest would land elsewhere, or be sent.
        if (text.IndexOf('\t') >= 0 || (l.Type != "document" && text.IndexOf('\n') >= 0)) throw new Refusal("lines");
        OwnerIsQuiet(w, true); ToFront(w);
        InTime(() => { try { l.El.SetFocus(); } catch (InvalidOperationException) { } return 0; }, 2000);
        Thread.Sleep(40);
        if (!InTime(() => l.El.Current.HasKeyboardFocus || (AutomationElement.FocusedElement.Current.ProcessId == l.El.Current.ProcessId && l.Type == "document"), 2000)) ClickAt(w, l.X + Math.Min(l.W / 2, 60), l.Y + Math.Min(l.H / 2, 20));
        if (replace) { Still(); if (!Front(w)) throw new Refusal("not-front"); Send(KeyOf(0x11, 0, 0), KeyOf(0x41, 0, 0), KeyOf(0x41, 0, 2), KeyOf(0x11, 0, 2)); }
        TypeText(w, text);
        return "typed";
    }
    static void Keys(IntPtr w, int[] keys) {
        OwnerIsQuiet(w, true); if (w != IntPtr.Zero) ToFront(w); Still();
        if (!free && InTime(() => AutomationElement.FocusedElement.Current.IsPassword, 2000)) throw new Refusal("password");
        if (keys.Contains(0x1B)) escSent = Environment.TickCount;
        // Arrow keys and their neighbours are "extended", or Num Lock changes what they do.
        Func<int, uint> ext = k => (k >= 0x21 && k <= 0x28) || k == 0x2E || k == 0x2D || k == 0x5B ? 1u : 0u;
        Send(keys.Select(k => KeyOf((ushort)k, 0, ext(k))).Concat(keys.Reverse().Select(k => KeyOf((ushort)k, 0, 2 | ext(k)))).ToArray());
    }
    static object Focus() { return InTime(() => { var f = AutomationElement.FocusedElement; return new { name = f.Current.Name ?? "", type = f.Current.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant(), password = f.Current.IsPassword }; }, 2000); }

    // ---- the picture ---------------------------------------------------------------------------
    static object Picture(IntPtr w, int most) {
        if (Native.IsIconic(w)) throw new Refusal("small");
        if (!free && Read(w, 0).Any(l => l.Password)) throw new Refusal("password");
        Native.Rect o, r = Bounds(w); Native.GetWindowRect(w, out o);
        int W = o.Right - o.Left, H = o.Bottom - o.Top, iw = r.Right - r.Left, ih = r.Bottom - r.Top;
        if (iw < 2 || ih < 2 || W > 12000 || H > 12000) throw new Refusal("small");
        using (var whole = new Bitmap(W, H, PixelFormat.Format32bppRgb)) {
            using (var g = Graphics.FromImage(whole)) { IntPtr dc = g.GetHdc(); bool ok = Native.PrintWindow(w, dc, 2); g.ReleaseHdc(dc); if (!ok) throw new Refusal("no-picture"); }
            double scale = Math.Min(1.0, (double)most / Math.Max(iw, ih)); int pw = Math.Max(1, (int)(iw * scale)), ph = Math.Max(1, (int)(ih * scale));
            using (var small = new Bitmap(pw, ph, PixelFormat.Format24bppRgb)) using (var g = Graphics.FromImage(small)) using (var s = new MemoryStream()) {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(whole, new Rectangle(0, 0, pw, ph), new Rectangle(r.Left - o.Left, r.Top - o.Top, iw, ih), GraphicsUnit.Pixel);
                return new { data = Jpeg(small, s), width = pw, height = ph, fullWidth = iw, fullHeight = ih };
            }
        }
    }
    static string Jpeg(Bitmap b, MemoryStream s) {
        var q = new EncoderParameters(1); q.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 80L);
        b.Save(s, ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg"), q); return Convert.ToBase64String(s.ToArray());
    }
    /// One whole screen, or a part of it in full size: the one asked for, or else the one with the window in front.
    static object ScreenPicture(Dictionary<string, object> q) {
        int most = Convert.ToInt32(q["most"]); var all = System.Windows.Forms.Screen.AllScreens.OrderBy(s => s.Bounds.X).ThenBy(s => s.Bounds.Y).ToList();
        int which = q.ContainsKey("screen") ? Convert.ToInt32(q["screen"]) - 1 : all.FindIndex(s => s.DeviceName == System.Windows.Forms.Screen.FromHandle(Native.GetForegroundWindow()).DeviceName);
        if (which >= all.Count) throw new Refusal("no-screen"); if (which < 0) which = 0;
        var r = all[which].Bounds;
        if (q.ContainsKey("w")) r = Rectangle.Intersect(System.Windows.Forms.SystemInformation.VirtualScreen, new Rectangle(Convert.ToInt32(q["x"]), Convert.ToInt32(q["y"]), Convert.ToInt32(q["w"]), Convert.ToInt32(q["h"])));
        if (r.Width < 2 || r.Height < 2) throw new Refusal("small");
        double scale = Math.Min(1.0, (double)most / Math.Max(r.Width, r.Height)); int pw = Math.Max(1, (int)(r.Width * scale)), ph = Math.Max(1, (int)(r.Height * scale));
        using (var whole = new Bitmap(r.Width, r.Height, PixelFormat.Format24bppRgb)) using (var small = new Bitmap(pw, ph, PixelFormat.Format24bppRgb)) using (var s = new MemoryStream()) {
            // A locked computer, or one that asks for administrator rights, shows no program anything.
            try { using (var g = Graphics.FromImage(whole)) g.CopyFromScreen(r.Left, r.Top, 0, 0, r.Size); } catch (System.ComponentModel.Win32Exception) { throw new Refusal("locked"); }
            using (var g = Graphics.FromImage(small)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(whole, 0, 0, pw, ph); }
            return new { data = Jpeg(small, s), width = pw, height = ph, fullWidth = r.Width, fullHeight = r.Height, left = r.Left, top = r.Top, screen = which + 1, screens = all.Count };
        }
    }
    static object At(IntPtr w, int x, int y) {
        Native.Rect r = Bounds(w);
        // What the window says is there, whatever may lie over it on the screen.
        Listed best = null;
        foreach (var l in ReadNow(w, 5000)) if (l.X <= r.Left + x && l.Y <= r.Top + y && l.X + l.W > r.Left + x && l.Y + l.H > r.Top + y && l.Type != "window" && l.Type != "pane" && l.Type != "group" && (best == null || l.W * l.H <= best.W * best.H)) best = l;
        return best == null ? null : new { n = best.N, name = best.Name, type = best.Type, password = best.Password };
    }

    // ---- what can be started -------------------------------------------------------------------
    static object Startable() {
        object found = null; Exception wrong = null;
        var t = new Thread(() => { try {
            dynamic shell = Activator.CreateInstance(System.Type.GetTypeFromProgID("Shell.Application")); var all = new List<object>();
            foreach (dynamic i in shell.NameSpace("shell:AppsFolder").Items()) { string target = ""; try { target = (string)i.ExtendedProperty("System.Link.TargetParsingPath") ?? ""; } catch (Exception) { } all.Add(new { name = (string)i.Name, id = (string)i.Path, target = target }); }
            found = all;
        } catch (Exception e) { wrong = e; } }) { IsBackground = true };
        t.SetApartmentState(ApartmentState.STA); t.Start(); if (!t.Join(15000)) throw new Refusal("slow"); if (wrong != null) throw new Exception(wrong.Message); return found;
    }

    /// The innermost place, so that what went wrong once can be found.
    static string Where(Exception e) { string s = (e.StackTrace ?? "").Split('\n')[0].Trim(); return s == "" ? "" : " (" + e.GetType().Name + " " + s + ")"; }
    static object Do(Dictionary<string, object> q) {
        string what = (string)q["do"];
        switch (what) {
            case "windows": return Windows();
            case "startable": return Startable();
            case "start": { string id = (string)q["app"]; if (id.Contains("\"")) throw new Refusal("gone"); Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + id + "\"") { UseShellExecute = false }); return true; }
            case "watch": return Watch((bool)q["on"]);
            case "screen": return ScreenPicture(q);
        }
        // Without a window it is about the whole screen, which only a bot with everything asks for.
        IntPtr w = q.ContainsKey("window") ? Mine(q) : IntPtr.Zero;
        if (w == IntPtr.Zero && !(free && (what == "keys" || what == "typeHere" || what == "clickAt" || what == "scrollAt"))) throw new Refusal("gone");
        switch (what) {
            case "read": return Page(w, Read(w, q.ContainsKey("patience") ? Convert.ToInt32(q["patience"]) : 0, q.ContainsKey("glance") ? (Task)q["glance"] : null));
            case "press": return Press(w, q);
            case "type": return Type(w, Find(w, q), (string)q["text"], (bool)q["replace"]);
            case "keys": Keys(w, ((System.Collections.IEnumerable)q["keys"]).Cast<object>().Select(Convert.ToInt32).ToArray()); return true;
            case "typeHere": OwnerIsQuiet(w, true); if (w != IntPtr.Zero) ToFront(w); TypeText(w, (string)q["text"]); return true;
            case "scrollAt": { int x = Convert.ToInt32(q["x"]), y = Convert.ToInt32(q["y"]); OwnerIsQuiet(w, true); MayTouch(w, x, y); Native.Pt old; Native.GetCursorPos(out old); Still(); Move(x, y); Send(MouseOf(0x800, Convert.ToInt32(q["by"]))); Thread.Sleep(60); Move(old.X, old.Y); return true; }
            case "front":
                OwnerIsQuiet(w, true); Still(); Mine(q); ToFront(w);
                if (q.ContainsKey("focus") && !(bool)q["focus"]) return true;
                return Focus();
            case "scroll": {
                OwnerIsQuiet(w, true); Still(); Mine(q); ToFront(w);
                // Take the bounds after the wait and any restore from the task bar.
                Native.Rect r = Bounds(w);
                bool center = q.ContainsKey("center") && (bool)q["center"];
                int x = r.Left + (center ? (r.Right - r.Left) / 2 : Convert.ToInt32(q["x"]));
                int y = r.Top + (center ? (r.Bottom - r.Top) / 2 : Convert.ToInt32(q["y"]));
                MayTouch(w, x, y);
                Native.Pt old; Native.GetCursorPos(out old);
                Still(); Move(x, y);
                try { Still(); Send(MouseOf(0x800, Convert.ToInt32(q["by"]))); Thread.Sleep(60); }
                finally { Move(old.X, old.Y); }
                return true;
            }
            case "picture": return Picture(w, Convert.ToInt32(q["most"]));
            case "at": return At(w, Convert.ToInt32(q["x"]), Convert.ToInt32(q["y"]));
            case "clickAt": {
                var r = new Native.Rect(); if (w != IntPtr.Zero) { r = Bounds(w); if (r.Right - r.Left != Convert.ToInt32(q["fullWidth"]) || r.Bottom - r.Top != Convert.ToInt32(q["fullHeight"])) throw new Refusal("changed"); }
                ClickAt(w, r.Left + Convert.ToInt32(q["x"]), r.Top + Convert.ToInt32(q["y"]), q.ContainsKey("how") ? (string)q["how"] : "click", q.ContainsKey("toX") ? new[] { r.Left + Convert.ToInt32(q["toX"]), r.Top + Convert.ToInt32(q["toY"]) } : null); return "clicked"; }
        }
        throw new Exception("Unknown: " + what);
    }

    [STAThread]
    static void Main() {
        Native.SetProcessDpiAwarenessContext(new IntPtr(-4));
        // A Windows program has no console whose encoding could be set.
        Console.SetIn(new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)));
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        new Thread(WatchEsc) { IsBackground = true }.Start();
        var work = new System.Collections.Concurrent.BlockingCollection<Dictionary<string, object>>();
        var hands = new Thread(() => {
            foreach (var q in work.GetConsumingEnumerable()) {
                var clock = (Stopwatch)q["clock"];
                long queued = clock.ElapsedMilliseconds;
                clock.Restart(); ownerMs = 0;
                startedAt = Convert.ToInt32(q["stops"]); free = q.ContainsKey("free");
                object ok = null; string refused = null, error = null;
                try { Still(); ok = Do(q); }
                catch (Refusal e) { refused = e.Message; }
                catch (Exception e) { error = e.GetType().Name + ": " + e.Message + Where(e.InnerException ?? e); }
                Say(new { id = q["id"], ok, refused, error, queued, ms = clock.ElapsedMilliseconds, ownerMs });
            }
        }) { IsBackground = true };
        hands.SetApartmentState(ApartmentState.MTA); hands.Start();
        Say(new { @event = "ready" });
        int glance = 0; TaskCompletionSource<bool> skip = null;
        string line;
        // Stop is read here, beside the queue, so it does not wait for what it is to stop.
        while ((line = Console.In.ReadLine()) != null) {
            Dictionary<string, object> q; try { q = Json.Deserialize<Dictionary<string, object>>(line); } catch (Exception) { continue; }
            if ((q["do"] as string) == "stop") { stops++; LetGo(); Say(new { id = q["id"], ok = true }); continue; }
            // Only the optional speech read can be dropped. Unlike Stop this leaves keys and other work alone.
            if ((q["do"] as string) == "skipGlance") {
                if (skip != null && glance == Convert.ToInt32(q["glance"])) skip.TrySetResult(true);
                Say(new { id = q["id"], ok = true }); continue;
            }
            if ((q["do"] as string) == "read" && q.ContainsKey("glance")) {
                glance = Convert.ToInt32(q["glance"]); skip = new TaskCompletionSource<bool>(); q["glance"] = skip.Task;
            }
            q["stops"] = stops; q["clock"] = Stopwatch.StartNew(); work.Add(q);
        }
    }
}
