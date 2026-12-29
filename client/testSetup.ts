// Looking for something on a screen gives up after a second by itself, which is too little on a busy computer
// (PM-1697). A test that really waits in vain still ends, at its own limit.
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/react');
  configure({ asyncUtilTimeout: 10_000 });
}
