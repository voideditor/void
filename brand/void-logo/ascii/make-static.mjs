// Writes the static logos: logo-small.txt, logo-medium.txt, logo-large.txt (plain ASCII), logo-ansi.txt (truecolor),
// logo-braille.txt and logo-blocks.ans. node make-static.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stillFrame as still, toText, toAnsi } from './ascii-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const write = (name, text) => {
  fs.writeFileSync(path.join(here, name), text.endsWith('\n') ? text : text + '\n');
  console.log('wrote', name);
};

write('logo-small.txt', toText(still(20)));
write('logo-medium.txt', toText(still(40)));
write('logo-large.txt', toText(still(64)));
write('logo-ansi.txt', toAnsi(still(40), 'truecolor', { trim: true }));
write('logo-ansi-light.txt', toAnsi(still(40, { theme: 'light' }), 'truecolor', { trim: true }));
write('logo-braille.txt', toText(still(26, { mode: 'braille' })));
write('logo-blocks.ans', toAnsi(still(40, { mode: 'blocks' }), 'truecolor', { trim: true, bg: true }));
