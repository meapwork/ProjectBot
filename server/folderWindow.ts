import { execFile, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/** The computer's own window for choosing a folder. A web page can open one too, but is never told the path. */

const WAIT_MS = 10 * 60_000;

/** The folder it starts in comes through the environment, and the answer back as base64: neither is ever code. The empty
 *  window in front keeps it from opening behind the browser. */
const WINDOWS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] public class PbDialog {}
[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface PbItem {
  void BindToHandler(IntPtr a, ref Guid b, ref Guid c, out IntPtr d);
  void GetParent(out PbItem a);
  void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
}
[ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface PbFileDialog {
  [PreserveSig] int Show(IntPtr owner);
  void SetFileTypes(uint a, IntPtr b); void SetFileTypeIndex(uint a); void GetFileTypeIndex(out uint a);
  void Advise(IntPtr a, out uint b); void Unadvise(uint a);
  void SetOptions(uint a); void GetOptions(out uint a);
  void SetDefaultFolder(PbItem a); void SetFolder(PbItem a);
  void GetFolder(out PbItem a); void GetCurrentSelection(out PbItem a);
  void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string a);
  void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string a);
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string a);
  void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string a);
  void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string a);
  void GetResult(out PbItem a);
}
public static class PbFolder {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr a, ref Guid b, out PbItem item);
  public static string Ask(IntPtr owner, string start) {
    var d = (PbFileDialog)new PbDialog();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x40 | 0x8); // folders, on a disk, and leave the working folder alone
    d.SetTitle("Choose a folder for ProjectBot");
    if (!String.IsNullOrEmpty(start)) try {
      var id = typeof(PbItem).GUID; PbItem at;
      SHCreateItemFromParsingName(start, IntPtr.Zero, ref id, out at); d.SetFolder(at);
    } catch {}
    if (d.Show(owner) != 0) return null;
    PbItem r; d.GetResult(out r); string name; r.GetDisplayName(0x80058000, out name); return name;
  }
}
'@
$f = New-Object System.Windows.Forms.Form
$f.TopMost = $true; $f.ShowInTaskbar = $false; $f.FormBorderStyle = 'None'; $f.Opacity = 0
$f.StartPosition = 'CenterScreen'; $f.Width = 1; $f.Height = 1
$f.Show(); $f.Activate()
$p = [PbFolder]::Ask($f.Handle, $env:PB_FOLDER)
$f.Close()
if ($p) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($p))) }
`;
const MAC = `on run argv
  tell application "System Events" to activate
  try
    if (count of argv) > 0 and item 1 of argv is not "" then
      return POSIX path of (choose folder with prompt "Choose a folder for ProjectBot" default location (POSIX file (item 1 of argv)))
    end if
    return POSIX path of (choose folder with prompt "Choose a folder for ProjectBot")
  on error number -128
    return ""
  end try
end run`;

interface Ask {
  file: string;
  args: (start: string) => string[];
  read: (out: string) => string;
}
const plain = (out: string) => out.replace(/\r?\n$/, '');
function asker(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Ask | null {
  if (platform === 'win32') {
    // As UTF-16 in base64, so that no quote in it is read by a command line.
    const script = Buffer.from(WINDOWS, 'utf16le').toString('base64');
    return {
      file: path.join(
        env.SystemRoot ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      args: () => ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', script],
      read: (out) => Buffer.from(out.trim(), 'base64').toString('utf8'),
    };
  }
  if (platform === 'darwin')
    return { file: '/usr/bin/osascript', args: (start) => ['-e', MAC, start], read: plain };
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return null;
  const found = (name: string) =>
    (env.PATH ?? '')
      .split(path.delimiter)
      .filter((dir) => path.isAbsolute(dir))
      .map((dir) => path.join(dir, name))
      .find((file) => existsSync(file));
  const zenity = found('zenity');
  if (zenity)
    return {
      file: zenity,
      args: (start) => [
        '--file-selection',
        '--directory',
        '--title=Choose a folder for ProjectBot',
        `--filename=${start.replace(/\/*$/, '/')}`,
      ],
      read: plain,
    };
  const kdialog = found('kdialog');
  return kdialog
    ? { file: kdialog, args: (start) => ['--getexistingdirectory', start], read: plain }
    : null;
}

/** Whether this computer has a screen and a window to show on it. */
export const hasFolderWindow = (env = process.env, platform = process.platform): boolean =>
  asker(env, platform) !== null;

let open: ChildProcess | null = null;

/** Null when the owner closed it. A new one takes the place of one that is still open somewhere. */
export function askFolder(start: string, signal?: AbortSignal): Promise<string | null> {
  const ask = asker(process.env, process.platform);
  if (!ask) return Promise.reject(new Error('This computer has no window for choosing a folder'));
  open?.kill();
  return new Promise((resolve, reject) => {
    const child = execFile(
      ask.file,
      ask.args(start),
      {
        env: { ...process.env, PB_FOLDER: start },
        timeout: WAIT_MS,
        signal,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout) => {
        const last = open === child;
        if (last) open = null;
        const chosen = stdout ? ask.read(stdout) : '';
        if (chosen) return resolve(chosen);
        // Closed, too late, or another one was opened. zenity and kdialog end with 1 when it is closed.
        if (!error || error.killed || !last || error.name === 'AbortError' || error.code === 1)
          return resolve(null);
        reject(new Error('The folder window did not open. Choose the folder in the list.'));
      },
    );
    open = child;
  });
}
