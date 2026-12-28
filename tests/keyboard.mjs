// Makes a pipe look like a keyboard, so that a test can type.
process.stdin.isTTY = true;
process.stdin.setRawMode = () => process.stdin;
