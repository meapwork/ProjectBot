// Screen Use, voice: listens sentence by sentence and writes each down (docs/DESKTOP.md). The sound stays in the memory
// of this program: it is recognised on this computer, by the library and the model that Settings has fetched, and is
// never kept. The microphone is open only from "open" to "done" or "close".
// The model takes seconds to load, so this program stays: it waits, without a microphone, for the next time.
//
//   desktop-voice.exe <folder with the library, the model and silero_vad.int8.onnx> [--vi|--multi] [a .wav file instead of the microphone]
//   it hears: names <a/b/c> (what is on the screen, so that these are understood) | open <n> | skip (never mind this sentence) | done (write down what was said, and close) | close (now)
//             the end of its input (end)
//   it says:  <n> and then: listening | for each sentence: speaks | part <words so far> | pause <words so far> | text <the sentence> or none
//             times <ms since the last word> <ms to work the words out>, before text
//             problem no-microphone|<words>
//
// C# 5, as the compiler that every Windows has knows no newer one.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Voice {
    const int Rate = 16000, Window = 512;
    static bool vietnamese;
    static bool multi;   // Whisper: hears the language itself, with punctuation, and takes no hotwords
    // So long a pause ends the sentence, after the .1 seconds in which it is noticed: when it sounds complete, when nobody
    // can tell, and when more must come ("open the"). Of 200 recorded requests 8 in 100 had a pause of .6 seconds inside.
    const float Whole = .45f, Quick = .3f, Perhaps = .65f, Halfway = 1f;
    const float Breath = .1f;          // after so long the words are worked out, so that they are there when it ends
    const int Longest = 45;            // seconds in one sentence

    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SetDllDirectoryW(string dir);
    // sherpa-onnx (Apache 2.0)
    const string L = "sherpa-onnx-c-api.dll";
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxCreateOfflineRecognizer(IntPtr config);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxCreateOfflineStream(IntPtr r);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxCreateOfflineStreamWithHotwords(IntPtr r, IntPtr names);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxDestroyOfflineStream(IntPtr s);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxAcceptWaveformOffline(IntPtr s, int rate, float[] samples, int n);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxDecodeOfflineStream(IntPtr r, IntPtr s);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxGetOfflineStreamResult(IntPtr s);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxDestroyOfflineRecognizerResult(IntPtr r);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern IntPtr SherpaOnnxCreateVoiceActivityDetector(IntPtr config, float seconds);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxVoiceActivityDetectorAcceptWaveform(IntPtr v, float[] samples, int n);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int SherpaOnnxVoiceActivityDetectorDetected(IntPtr v);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxVoiceActivityDetectorReset(IntPtr v);
    [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern void SherpaOnnxVoiceActivityDetectorClear(IntPtr v);
    // the microphone
    [StructLayout(LayoutKind.Sequential, Pack = 2)] struct Format { public short Tag, Channels; public int Rate, Bytes; public short Block, Bits, More; }
    [StructLayout(LayoutKind.Sequential)] struct Part { public IntPtr Data; public int Size, Used; public IntPtr User; public int Flags, Loops; public IntPtr Next, Own; }
    [DllImport("winmm")] static extern int waveInOpen(out IntPtr h, int device, ref Format f, IntPtr call, IntPtr own, int how);
    [DllImport("winmm")] static extern int waveInPrepareHeader(IntPtr h, IntPtr part, int size);
    [DllImport("winmm")] static extern int waveInAddBuffer(IntPtr h, IntPtr part, int size);
    [DllImport("winmm")] static extern int waveInStart(IntPtr h);
    [DllImport("winmm")] static extern int waveInReset(IntPtr h);
    [DllImport("winmm")] static extern int waveInClose(IntPtr h);

    static StreamWriter to;
    static readonly List<float> heard = new List<float>(Rate * 10);
    static volatile bool done, skip;
    static volatile string names = "";
    static volatile int wanted;        // which time of listening this is; 0: the microphone is closed
    static readonly AutoResetEvent more = new AutoResetEvent(false);

    static void Say(int n, string what, string words = null) {
        lock (to) to.WriteLine(n + "\t" + what + (words == null ? "" : "\t" + words.Replace("\\", "\\\\").Replace("\t", " ").Replace("\r", "").Replace("\n", " ")));
    }
    static void Hear() {
        var input = new StreamReader(Console.OpenStandardInput()); string line;
        while ((line = input.ReadLine()) != null) {
            if (line.StartsWith("open\t")) { done = skip = false; wanted = int.Parse(line.Substring(5)); } else if (line.StartsWith("names\t")) { names = line.Substring(6); continue; } else if (line == "done") done = true; else if (line == "skip") skip = true; else if (line == "close") wanted = 0;
            more.Set();
        }
        // ProjectBot is gone, or needs it no more. Windows closes the microphone with the program.
        Environment.Exit(0);
    }

    // ---- sound ---------------------------------------------------------------------------------
    static void Add(int time, byte[] raw, int n) {
        lock (heard) if (time == wanted) for (int i = 0; i + 1 < n; i += 2) heard.Add((short)(raw[i] | raw[i + 1] << 8) / 32768f);
        more.Set();
    }
    static void FromFile(int time, string file) {
        var raw = File.ReadAllBytes(file); int at = 44; var part = new byte[1600 * 2];
        while (time == wanted) { int n = Math.Min(part.Length, raw.Length - at); if (n > 0) { Array.Copy(raw, at, part, 0, n); at += n; } else { Array.Clear(part, 0, part.Length); n = part.Length; } Add(time, part, n); Thread.Sleep(100); }
    }
    static void FromMicrophone(int time) {
        var f = new Format { Tag = 1, Channels = 1, Rate = Rate, Bytes = Rate * 2, Block = 2, Bits = 16 };
        IntPtr h; var ready = new AutoResetEvent(false); int size = Marshal.SizeOf(typeof(Part)), bytes = 1024 * 2;
        if (waveInOpen(out h, -1, ref f, ready.SafeWaitHandle.DangerousGetHandle(), IntPtr.Zero, 0x50000) != 0) { Say(time, "problem", "no-microphone"); return; }
        var parts = new IntPtr[8]; var raw = new byte[bytes];
        for (int i = 0; i < parts.Length; i++) { parts[i] = Marshal.AllocHGlobal(size); Marshal.StructureToPtr(new Part { Data = Marshal.AllocHGlobal(bytes), Size = bytes }, parts[i], false); waveInPrepareHeader(h, parts[i], size); waveInAddBuffer(h, parts[i], size); }
        waveInStart(h); Say(time, "listening");
        for (int next = 0; time == wanted; ) {
            ready.WaitOne(200);
            while (time == wanted) {
                var p = (Part)Marshal.PtrToStructure(parts[next], typeof(Part)); if ((p.Flags & 1) == 0) break;
                Marshal.Copy(p.Data, raw, 0, p.Used); Add(time, raw, p.Used);
                p.Flags &= ~1; p.Used = 0; Marshal.StructureToPtr(p, parts[next], false); waveInAddBuffer(h, parts[next], size); next = (next + 1) % parts.Length;
            }
        }
        waveInReset(h); waveInClose(h);
        foreach (var each in parts) { Marshal.FreeHGlobal(((Part)Marshal.PtrToStructure(each, typeof(Part))).Data); Marshal.FreeHGlobal(each); }
    }

    // ---- words ---------------------------------------------------------------------------------
    static IntPtr Text(string s) { var b = Encoding.UTF8.GetBytes(s + "\0"); IntPtr p = Marshal.AllocHGlobal(b.Length); Marshal.Copy(b, 0, p, b.Length); return p; }
    static IntPtr Empty(int size) { IntPtr p = Marshal.AllocHGlobal(size); Marshal.Copy(new byte[size], 0, p, size); return p; }
    static void Number(IntPtr p, int at, float v) { Marshal.Copy(new[] { v }, 0, new IntPtr(p.ToInt64() + at), 1); }
    /// Where the fields are in the settings of version 2.0.4, the one that Settings fetches. The rest stays empty.
    static IntPtr Recogniser(string dir) {
        IntPtr c = Empty(1024);
        Marshal.WriteInt32(c, 0, Rate); Marshal.WriteInt32(c, 4, 80);
        Marshal.WriteIntPtr(c, 104, Text(dir + "\\tokens.txt")); Marshal.WriteInt32(c, 112, Math.Max(1, Math.Min(4, Environment.ProcessorCount / 2)));
        Marshal.WriteIntPtr(c, 120, Text("cpu"));
        if (multi) {
            // Whisper sits after the transducer, paraformer and NeMo settings in version 2.0.4 (PB-117).
            // An empty language is worked out from the sound itself.
            Marshal.WriteIntPtr(c, 48, Text(dir + "\\encoder.int8.onnx"));
            Marshal.WriteIntPtr(c, 56, Text(dir + "\\decoder.int8.onnx"));
            Marshal.WriteIntPtr(c, 64, Text(""));
            Marshal.WriteIntPtr(c, 72, Text("transcribe"));
            Marshal.WriteInt32(c, 80, 300);
            return SherpaOnnxCreateOfflineRecognizer(c);
        }
        // The Vietnamese Zipformer identifies itself and uses a full precision decoder.
        if (!vietnamese) Marshal.WriteIntPtr(c, 128, Text("nemo_transducer"));
        Marshal.WriteIntPtr(c, 8, Text(dir + "\\encoder.int8.onnx"));
        Marshal.WriteIntPtr(c, 16, Text(dir + (vietnamese ? "\\decoder.onnx" : "\\decoder.int8.onnx")));
        Marshal.WriteIntPtr(c, 24, Text(dir + "\\joiner.int8.onnx"));
        // Names are looked for in pieces of words. The library wants these with a weight, in a file of their own.
        string pieces = dir + "\\pieces.vocab"; if (!File.Exists(pieces)) { int n = 0; var all = new StringBuilder(); foreach (string line in File.ReadAllLines(dir + "\\tokens.txt")) { int space = line.LastIndexOf(' '); if (space > 0) all.Append(line.Substring(0, space)).Append('\t').Append(-n++).Append('\n'); } string half = pieces + System.Diagnostics.Process.GetCurrentProcess().Id; File.WriteAllText(half, all.ToString(), new UTF8Encoding(false)); try { File.Move(half, pieces); } catch (IOException) { File.Delete(half); } }
        Marshal.WriteIntPtr(c, 136, Text("bpe")); Marshal.WriteIntPtr(c, 144, Text(pieces));
        // Each model has its own vocabulary and hint strength (docs/DESKTOP.md).
        Marshal.WriteIntPtr(c, 544, Text("modified_beam_search")); Marshal.WriteInt32(c, 552, 4); Number(c, 568, vietnamese ? 3.5f : 2.5f);
        return SherpaOnnxCreateOfflineRecognizer(c);
    }
    static IntPtr Detector(string dir) {
        IntPtr c = Empty(256);
        // A single Vietnamese syllable such as "dừng" can be shorter than 200 ms.
        Marshal.WriteIntPtr(c, 0, Text(dir + "\\silero_vad.int8.onnx")); Number(c, 8, .5f); Number(c, 12, .1f); Number(c, 16, vietnamese || multi ? .16f : .2f); Marshal.WriteInt32(c, 20, Window); Number(c, 24, Longest);
        Marshal.WriteInt32(c, 32, Rate); Marshal.WriteInt32(c, 36, 1); Marshal.WriteIntPtr(c, 40, Text("cpu"));
        return SherpaOnnxCreateVoiceActivityDetector(c, Longest + 5);
    }
    static string Words(ref IntPtr r, Thread load, int from, int until) {
        float[] part; lock (heard) { until = Math.Min(until, heard.Count); if (until - from < Rate / 5) return ""; part = heard.GetRange(from, until - from).ToArray(); }
        load.Join(); if (r == IntPtr.Zero) throw new Exception("the model could not be read"); return Words(r, part);
    }
    static string Words(IntPtr r, float[] part) {
        IntPtr s = IntPtr.Zero; string known = names;
        // Whisper takes no hotwords. Parakeet needs silence after the last word; it costs time and loses words with the others.
        if (!multi && known != "") { IntPtr list = Text(known); s = SherpaOnnxCreateOfflineStreamWithHotwords(r, list); Marshal.FreeHGlobal(list); }
        if (s == IntPtr.Zero) s = SherpaOnnxCreateOfflineStream(r);
        if (!vietnamese && !multi) Array.Resize(ref part, part.Length + Rate);
        SherpaOnnxAcceptWaveformOffline(s, Rate, part, part.Length); SherpaOnnxDecodeOfflineStream(r, s);
        IntPtr result = SherpaOnnxGetOfflineStreamResult(s); IntPtr text = result == IntPtr.Zero ? IntPtr.Zero : Marshal.ReadIntPtr(result); int n = 0;
        if (text != IntPtr.Zero) while (Marshal.ReadByte(text, n) != 0) n++;
        var b = new byte[n]; if (n > 0) Marshal.Copy(text, b, 0, n);
        if (result != IntPtr.Zero) SherpaOnnxDestroyOfflineRecognizerResult(result); SherpaOnnxDestroyOfflineStream(s);
        string textOut = Encoding.UTF8.GetString(b).Trim();
        return vietnamese ? textOut.Normalize().ToLowerInvariant() : textOut;
    }

    // After one of these there is more to come.
    static readonly HashSet<string> More = new HashSet<string>("a an the to and or but of in on for with my your his her their its is are was as at by from into onto about than then that if when because so also um uh er plus minus times divided".Split(' '));
    static readonly HashSet<string> MoreVi = new HashSet<string>("và rồi hoặc nhưng để nếu thì khi của cho với vì là mở bấm nhấn nút phím chọn nhập tìm cuộn kéo đừng chưa".Split(' '));
    // Complete short commands that the plain router knows. They end sooner than a whole sentence (PB-117).
    static readonly HashSet<string> WholeEn = new HashSet<string> {
        "copy", "copy that", "copy this", "copy it", "cut", "cut that", "cut this", "cut it",
        "paste", "paste that", "paste this", "paste it", "paste here", "paste there", "undo", "undo that",
        "redo", "select all", "select everything", "save", "save it", "save this", "save that",
        "save the file", "save the document", "scroll to the top", "go to the top", "scroll to the bottom",
        "go to the bottom", "page down", "page up", "show desktop", "show the desktop", "show me desktop",
        "go to desktop", "maximize", "maximize it", "maximize the window", "minimize", "minimize it",
        "minimize the window", "snap left", "snap right", "snap it left", "snap it right", "switch window",
        "previous window", "last window", "find", "find on page", "find on this page", "zoom in", "zoom out",
        "reset zoom", "actual size", "new tab", "open new tab", "open a new tab", "new window",
        "open new window", "open a new window", "close tab", "close this tab", "close the tab",
        "reopen tab", "reopen last tab", "reopen closed tab", "next tab", "go to next tab", "previous tab",
        "last tab", "go to previous tab", "address bar", "focus address bar", "go to address bar",
        "full screen", "fullscreen", "toggle full screen", "refresh", "refresh page", "refresh this page",
        "reload", "reload page", "reload this page", "go back", "back", "go forward", "forward",
        "scroll down", "scroll up", "scroll page down", "scroll page up", "scroll the page down",
        "scroll the page up"
    };
    // Zipformer gives us no punctuation. Only these whole phrases get a shorter wait.
    static readonly HashSet<string> WholeVi = new HashSet<string> {
        "cuộn xuống", "cuộn lên", "kéo xuống", "kéo lên", "cuộn trang xuống", "cuộn trang lên",
        "cuộn lên đầu trang", "cuộn xuống cuối trang", "chọn tất cả", "sao chép", "dán vào đây",
        "hoàn tác", "lưu lại", "lưu tệp", "chuyển cửa sổ", "mở thẻ mới", "mở một thẻ mới",
        "quay lại", "tải lại trang", "chuyển sang thẻ tiếp theo", "được rồi", "cảm ơn"
    };
    static readonly HashSet<string> Stop = new HashSet<string> {
        "stop", "stop it", "stop that", "cancel", "cancel that", "never mind",
        "dừng", "dừng lại", "dừng ngay", "dừng đi", "thôi dừng lại", "hủy bỏ", "huỷ bỏ"
    };
    static float Pause(string said) {
        string plain = said.TrimEnd(' ', '.', ',', '!', '?', '…', '-').ToLowerInvariant(); if (plain == "") return Perhaps;
        if (!said.EndsWith(",") && Stop.Contains(plain)) return .2f;
        if (!said.EndsWith(",") && WholeEn.Contains(plain)) return Quick;
        if (vietnamese && WholeVi.Contains(plain)) return .4f;
        if ((vietnamese ? MoreVi : More).Contains(plain.Substring(plain.LastIndexOf(' ') + 1)) || said.EndsWith(",")) return Halfway;
        return said.EndsWith(".") || said.EndsWith("!") || said.EndsWith("?") ? Whole : Perhaps;
    }
    /// Sentence after sentence, time after time. What was said is dropped as soon as it is written down.
    static void Listen(string dir, string file) {
        IntPtr v = IntPtr.Zero, r = IntPtr.Zero;
        // The first sentence is said while this loads, if it was not loaded before.
        var load = new Thread(() => { try { r = Recogniser(dir); if (r != IntPtr.Zero) Words(r, new float[Rate]); } catch (Exception) { r = IntPtr.Zero; } }) { IsBackground = true }; load.Start();
        var clock = new System.Diagnostics.Stopwatch(); v = Detector(dir); int time = 0, at = 0, began = -1, last = 0, read = -1, early = 0; string said = ""; var window = new float[Window];
        while (true) {
            if (wanted == 0 && time == 0) more.WaitOne(); else more.WaitOne(250);
            int now = wanted;
            if (now != time) {
                time = now; lock (heard) heard.Clear(); at = last = 0; began = read = -1; early = 0; said = "";
                if (time == 0) continue;
                if (v == IntPtr.Zero || !load.IsAlive && r == IntPtr.Zero) { Say(time, "problem", "the model could not be read"); wanted = 0; continue; }
                SherpaOnnxVoiceActivityDetectorReset(v); SherpaOnnxVoiceActivityDetectorClear(v); int mine = time;
                new Thread(() => { if (file != null) { Say(mine, "listening"); FromFile(mine, file); } else FromMicrophone(mine); }) { IsBackground = true }.Start();
            }
            if (time == 0) continue;
            int have; lock (heard) have = heard.Count;
            bool end = false, final = done; if (began < 0) skip = false;
            while (!end && have - at >= Window) {
                lock (heard) { if (heard.Count < at + Window) break; heard.CopyTo(at, window, 0, Window); }
                SherpaOnnxVoiceActivityDetectorAcceptWaveform(v, window, Window); at += Window;
                if (SherpaOnnxVoiceActivityDetectorDetected(v) != 0) { if (began < 0) { began = Math.Max(0, at - Rate / 2); Say(time, "speaks"); } last = at; }
                if (began < 0) continue;
                // The words are worked out as soon as somebody pauses, and again only if they went on.
                if (!skip && read != last && at - last > Breath * Rate) { read = last; clock.Restart(); string text = Words(ref r, load, began, last + Rate / 4); clock.Stop(); if (text != said && text != "") Say(time, "pause", text); said = text; }
                end = at - last > (read == last ? Pause(said) : Perhaps) * Rate || at - began > Longest * Rate;
            }
            if (end || final) {
                string all = "";
                if (began >= 0 && !skip) { if (read != last) { clock.Restart(); said = Words(ref r, load, began, last + Rate / 4); clock.Stop(); } all = said; }
                // Sound goes on coming in, so what came since the last word is the time since then.
                if (all != "") { int came; lock (heard) came = heard.Count; Say(time, "times", (came - last) / (Rate / 1000) + " " + clock.ElapsedMilliseconds); }
                if (began >= 0 || final) Say(time, all == "" ? "none" : "text", all == "" ? null : all);
                if (final) { if (wanted == time) wanted = 0; continue; }
                Drop(at); at = last = 0; began = read = -1; early = 0; said = ""; skip = false; SherpaOnnxVoiceActivityDetectorReset(v); SherpaOnnxVoiceActivityDetectorClear(v); continue;
            }
            // How a sentence begins can already say which app to open. Only its first seconds, as this takes the processor.
            if (!vietnamese && !multi && began >= 0 && !skip && r != IntPtr.Zero && at - last < Window * 2 && at - began > Rate && at - began < Rate * 6 && at - early > Rate * .7f) { early = at; string so = Words(ref r, load, began, at); if (so != "") Say(time, "part", so); }
            // In a quiet room only the last second is kept: a sentence can begin a little before it is noticed.
            if (began < 0 && at > Rate * 5) { Drop(at - Rate); at = Rate; SherpaOnnxVoiceActivityDetectorClear(v); }
        }
    }
    static void Drop(int n) { lock (heard) heard.RemoveRange(0, Math.Min(n, heard.Count)); }
    static void Main(string[] a) {
        // The owner waits for its words.
        try { System.Diagnostics.Process.GetCurrentProcess().PriorityClass = System.Diagnostics.ProcessPriorityClass.AboveNormal; } catch (Exception) { }
        to = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        new Thread(Hear, 256 * 1024) { IsBackground = true }.Start();
        vietnamese = a.Length > 1 && a[1] == "--vi";
        multi = a.Length > 1 && a[1] == "--multi";
        int file = vietnamese || multi ? 2 : 1;
        try { SetDllDirectoryW(a[0]); Listen(a[0], a.Length > file ? a[file] : null); } catch (Exception e) { Say(wanted, "problem", e.Message); Thread.Sleep(60); }
        Environment.Exit(0);
    }
}
