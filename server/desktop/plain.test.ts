import { expect, it } from 'vitest';
import { appCalled, controlCalled, opensFirst, plainRequest, vietnameseRequest } from './plain.js';

it('recognises complete Vietnamese commands without dropping tones or browser checks', () => {
  for (const [said, expected] of [
    ['Kéo xuống', { do: 'scroll', direction: 'down' }],
    ['Cuộn trang lên!', { do: 'scroll', direction: 'up' }],
    ['cuộn xuống cuối trang', { do: 'key', key: 'Ctrl+End' }],
    ['Nhấn phím Enter', { do: 'key', key: 'Enter' }],
    ['Chọn tất cả', { do: 'key', key: 'Ctrl+A' }],
    ['sao chép', { do: 'key', key: 'Ctrl+C' }],
    ['Mở một thẻ mới', { do: 'key', key: 'Ctrl+T', browser: true }],
    ['Quay lại', { do: 'key', key: 'Alt+Left', browser: true }],
    ['mở máy tính', { do: 'open', app: 'calculator' }],
    ['MỞ GOOGLE CHROME', { do: 'open', app: 'google chrome' }],
    ['BẤM VÀO NÚT HỦY.', { do: 'press', name: 'hủy' }],
    ['nhấn nút tìm kiếm', { do: 'press', name: 'tìm kiếm' }],
  ] as const) {
    expect(vietnameseRequest(said.normalize('NFD')), said).toEqual(expected);
    expect(plainRequest(said)).toBeNull();
  }
  expect(controlCalled('lưu', ['Lựu', 'Lưu'.normalize('NFD')])).toBe('Lưu'.normalize('NFD'));
  expect(controlCalled('lưu', ['Lựu'])).toBeNull();
});

it('never guesses a Vietnamese shortcut from a similar sound, negation or longer request', () => {
  for (const said of [
    'Kéo xuống?',
    'quân xuống',
    'cột lên',
    'cuon xuong',
    'mở cửa rum',
    'mở google',
    'nhấn phím mentor',
    'Đừng bấm nút gửi',
    'đừng dừng lại',
    'không mở máy tính',
    'cuộn xuống rồi bấm vào dòng thứ hai',
    'mở máy tính và tính bốn mươi tám nhân bảy',
    'bấm nút thêm hai lần',
    'bấm nút gửi nếu có thể',
    'bấm nút lưu rồi đóng',
    'bấm nút lưu, không phải nút gửi',
    'bấm nút tải xuống hay nút mở',
    'bấm nút',
    'nhấn nút gửi được không',
    'dừng',
    'đừng',
    'hãy nhập xin chào',
    'Click Save.',
  ])
    expect(vietnameseRequest(said), said).toBeNull();
});

it('knows a plain request, with what people say around it', () => {
  for (const [said, is] of [
    ['Open Calculator.', { do: 'open', app: 'calculator' }],
    ['Okay, can you open the Calculator app for me please?', { do: 'open', app: 'calculator' }],
    ['Scroll down a bit more.', { do: 'scroll', direction: 'down' }],
    ['Copy that.', { do: 'key', key: 'Ctrl+C' }],
    ['Now paste it here', { do: 'key', key: 'Ctrl+V' }],
    ['Press enter.', { do: 'key', key: 'Enter' }],
    ['Press page down', { do: 'key', key: 'Pagedown' }],
    ['Go back.', { do: 'key', key: 'Alt+Left', browser: true }],
    ['Minimize this window.', { do: 'key', key: 'Win+Down' }],
    ['Snap left.', { do: 'key', key: 'Win+Left' }],
    ['Switch window.', { do: 'key', key: 'Alt+Tab' }],
    ['Find on page.', { do: 'key', key: 'Ctrl+F' }],
    ['Reopen closed tab.', { do: 'key', key: 'Ctrl+Shift+T', browser: true }],
    ['Reset zoom.', { do: 'key', key: 'Ctrl+0', browser: true }],
    ['Focus the address bar.', { do: 'key', key: 'Ctrl+L', browser: true }],
    ['Full screen.', { do: 'key', key: 'F11', browser: true }],
    ['Click the Save button.', { do: 'press', name: 'save' }],
  ] as const)
    expect(plainRequest(said), said).toEqual(is);
});

it('leaves everything else to the bot', () => {
  for (const said of [
    'Open Calculator and work out 48 times 7.',
    'Do not open Calculator.',
    'Open the file from yesterday.',
    'Open my bank website.',
    'Click the second one in the list.',
    'Press Notepad twice.',
    'Click on Save three times please.',
    'Tap Plus 4 times.',
    'Press the Add button twice.',
    'Scroll down until you see the prices.',
    'Copy this to a new sheet.',
    'Save it as a PDF.',
    'What is on my screen?',
    'Delete it.',
    'Yes.',
    '',
  ])
    expect(plainRequest(said), said).toBeNull();
});

it('hears the app while the sentence goes on', () => {
  expect(opensFirst('Open Calculator and')).toBe('calculator');
  expect(opensFirst('Okay, open Notepad, then write')).toBe('notepad');
  for (const said of ['Open Calculator', 'Open', 'Do not open Calculator and', 'Open the file in'])
    expect(opensFirst(said), said).toBeNull();
});

it('takes an app only when there is one of that name', () => {
  const all = ['Calculator', 'Google Chrome', 'Chrome Remote Desktop', 'Notepad', 'Notepad++'];
  expect(appCalled('calculator', [], all)).toBe('Calculator');
  expect(appCalled('notepad', [], all)).toBe('Notepad');
  expect(appCalled('chrome', [], all)).toBeNull();
  expect(appCalled('chrome', ['Google Chrome'], all)).toBe('Google Chrome');
  expect(appCalled('calc', [], all)).toBeNull();
});

it('knows an app by its sound, when only one sounds like it', () => {
  const all = ['Grok', 'PyCharm', 'DaVinci Resolve', 'Paint', 'Spotify', 'Obsidian', 'Slack'];
  expect(appCalled('grock', [], all)).toBe('Grok');
  expect(appCalled('pi charm', [], all)).toBe('PyCharm');
  expect(appCalled('devincy resolve', [], all)).toBe('DaVinci Resolve');
  // Another word, or too short to be sure.
  for (const other of ['print', 'pain', 'spot', 'ok']) expect(appCalled(other, [], all)).toBeNull();
  expect(appCalled('slick', [], [...all, 'Slick'])).toBe('Slick');
  expect(appCalled('sleek', [], [...all, 'Slick'])).toBeNull();
  // The English approximation must not throw away a correction in another language.
  expect(appCalled('paint じゃない', [], all)).toBeNull();
  expect(appCalled('paint', [], ['Paint別'])).toBeNull();
  expect(appCalled('paint 2', [], all)).toBeNull();
  expect(appCalled('grock', [], ['Grok+'])).toBeNull();
  expect(appCalled('電卓', [], ['電卓'])).toBe('電卓');
});

it('matches a control by normalized spelling or sound only when unique', () => {
  const names = ['OpenCode', 'Save as…', 'PyCharm', 'Cancel'];
  expect(controlCalled('open code', names)).toBe('OpenCode');
  expect(controlCalled('save as', names)).toBe('Save as…');
  expect(controlCalled('pi charm', names)).toBe('PyCharm');
  expect(controlCalled('open code', ['OpenCode', 'Open Code'])).toBe('Open Code');
  expect(controlCalled('opencode', ['Open-Code', 'Open Code'])).toBeNull();
  expect(controlCalled('save', ['Save', 'Save'])).toBeNull();
  expect(controlCalled('ok', names)).toBeNull();
});

it('keeps digits, symbols, letters and distinct vowels when choosing what to press', () => {
  for (const [said, other] of [
    ['Delete 2', 'Delete 1'],
    ['Delete', 'Delete 1'],
    ['Send', 'Sound'],
    ['Start', 'Sort'],
    ['Copy', 'Copy +'],
    ['Pay 1.5', 'Pay 15'],
    ['Save', 'Save 別'],
    ['Save', 'Save as…'],
    ['Open', 'Open+'],
    ['Play', 'Play/Pause'],
  ] as const)
    expect(controlCalled(said, [other]), said).toBeNull();
  expect(controlCalled('delete 2', ['Delete 1', 'Delete 2'])).toBe('Delete 2');
  expect(controlCalled('save as', ['Save As...'])).toBe('Save As...');
  expect(controlCalled('project bot', ['Project-Bot'])).toBe('Project-Bot');
});
