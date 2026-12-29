// How one app is told from another, and which ones are left out where the owner is asked for each (docs/DESKTOP.md).

/** A window as the helper reports it. */
export interface DeskWindow {
  window: number;
  pid: number;
  title: string;
  /** The program that is really in it, also for apps from the store. */
  path: string;
  family: string;
  /** Runs with more rights than this app, or keeps them to itself. */
  elevated: boolean;
  front: boolean;
  small: boolean;
  owner: number;
}
export interface Startable {
  name: string;
  id: string;
  target: string;
}

const exe = (file: string) =>
  file
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .toLowerCase();

/** What a yes of the owner is about: this package or this very file, never only a name. */
export const keyOf = (w: Pick<DeskWindow, 'path' | 'family'>): string | null =>
  w.family ? `package:${w.family.toLowerCase()}` : w.path ? `file:${w.path.toLowerCase()}` : null;
export const keyOfStartable = (s: Startable): string | null => {
  const family = /^([\w.-]+_[a-z0-9]{13})!/i.exec(s.id)?.[1];
  if (family) return `package:${family.toLowerCase()}`;
  return /\.exe$/i.test(s.target) ? `file:${s.target.toLowerCase()}` : null;
};

const list = (words: string) => words.trim().split(/\s*\n\s*/);

const BROWSERS = list(`
  chrome
  msedge
  firefox
  brave
  opera
  opera_gx
  vivaldi
  arc
  iexplore
  chromium
  librewolf
  waterfox
  zen
  thorium
  tor
  duckduckgo
  comet
  dia
  whale
  coccoc
  browser`);
/** Where a tab, back and zoom mean what people think. Folder windows have them too. */
export const hasTabs = (path: string) =>
  new Set(BROWSERS).has(exe(path)) || exe(path) === 'explorer';
export const isOurs = (path: string) => /^desktop-(?:icon|helper|voice)(?:-|$)/.test(exe(path));
/** They run whatever is typed into them, and one of them may be the terminal of another agent. */
const TERMINALS = list(`
  cmd
  powershell
  powershell_ise
  pwsh
  windowsterminal
  wt
  conhost
  openconsole
  wsl
  wslhost
  bash
  git-bash
  mintty
  alacritty
  wezterm-gui
  kitty
  tabby
  hyper
  warp
  putty
  ubuntu
  code
  code - insiders
  vscodium
  cursor
  windsurf
  antigravity
  kiro
  zed
  devenv
  idea64
  pycharm64
  webstorm64
  rider64
  phpstorm64
  goland64
  clion64
  rustrover64
  studio64
  sublime_text
  claude
  chatgpt
  codex
  openbot
  benson
  projectbot`);
const SYSTEM = list(`
  explorer
  consent
  credentialuibroker
  lockapp
  logonui
  winlogon
  sechealthui
  securityhealthsystray
  securityhealthservice
  smartscreen
  pickerhost
  useraccountcontrolsettings
  bioenrollmenthost
  systemsettings
  systemsettingsadminflows
  control
  rundll32
  regedit
  taskmgr
  mmc
  msconfig
  perfmon
  resmon
  msiexec
  wscript
  cscript
  mshta
  searchhost
  startmenuexperiencehost
  shellexperiencehost
  shellhost
  textinputhost
  applicationframehost
  mstsc
  msrdc
  anydesk
  teamviewer
  rustdesk
  parsec
  vmconnect
  virtualboxvm
  vmware
  windowssandbox
  windowssandboxclient`);
/** Password managers, authenticators and wallets. The idea to leave these out, and part of the names, are
 *  Benson's (MIT, github.com/kenveroworks/benson). */
const SECRETS = list(`
  1password
  bitwarden
  keepass
  keepassxc
  dashlane
  lastpass
  protonpass
  proton pass
  enpass
  roboform
  nordpass
  keeper
  keeperpasswordmanager
  authy
  authy desktop
  ente_auth
  ente auth
  yubico authenticator
  winauth
  pwsafe
  passwordsafe
  icloudpasswords
  ledger live
  ledger wallet
  trezor suite
  exodus
  electrum
  bitcoin-qt
  sparrow
  wasabi wallet
  atomic wallet`);

const REASONS: [Set<string>, string][] = [
  [
    new Set(BROWSERS),
    'It is a web browser, with everything you are signed in to. For websites use your own browser, the browser_ tools.',
  ],
  [new Set(TERMINALS), 'Commands can be run in it, or another assistant works there.'],
  [new Set(SYSTEM), 'It belongs to Windows itself, or controls other computers.'],
  [new Set(SECRETS), 'It keeps passwords, codes or money.'],
];
const plain = (text: string) => text.toLowerCase().trim();
/** 'KeePass 2' is KeePass; 'Keeper of notes' is not Keeper. */
const like = (names: Set<string>, name: string) =>
  names.has(name) ||
  names.has(name.replace(/[\s_-]*(?:v?\d+(?:\.\d+)*|x64|x86|beta|portable)$/, ''));

/** Why a bot cannot use this, or null. `names` are the names it goes by. With `everything`, Screen Use is on: then the
 *  owner has let it use whatever is on the screen. */
export function neverUsed(
  path: string,
  names: string[] = [],
  elevated = false,
  everything = false,
): string | null {
  if (isOurs(path)) return 'It is a part of ProjectBot.';
  if (elevated)
    return 'It runs with administrator rights, and Windows keeps other programs away from it. It works when ProjectBot runs as administrator too.';
  if (everything) return null;
  const all = [exe(path), ...names.map(plain)].filter(Boolean);
  for (const [set, why] of REASONS) if (all.some((n) => like(set, n))) return why;
  if (
    /(?:^|[^a-z])(?:terminal|console|command prompt|(?:power)?shell|browser|password|authenticator|wallet)s?(?:$|[^a-z])/.test(
      all.join(' | '),
    )
  )
    return 'By its name it is a browser, a terminal, or keeps passwords.';
  return null;
}

/** What the owner calls it: the name in the Start menu, or that of the file. */
export function nameOf(w: Pick<DeskWindow, 'path' | 'family'>, startable: Startable[]): string {
  // Half of the entries in the Start menu that open a folder say they are this program.
  if (exe(w.path) === 'explorer') return 'File Explorer';
  const key = keyOf(w);
  const known = startable.find((s) => keyOfStartable(s) === key)?.name;
  return known ?? w.path.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
}
