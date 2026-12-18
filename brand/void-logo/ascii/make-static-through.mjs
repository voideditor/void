// Writes the through versions of the static logos (the cube as a translucent volume, its band winding through the inside):
// logo-small-through.txt, logo-medium-through.txt, logo-large-through.txt, logo-ansi-through.txt,
// logo-ansi-light-through.txt, logo-braille-through.txt, logo-blocks-through.ans. node make-static-through.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stillFrame, toText, toAnsi } from './ascii-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const still = (size, o = {}) => stillFrame(size, { ...o, through: true });
const write = (name, text) => {
  fs.writeFileSync(path.join(here, name), text.endsWith('\n') ? text : text + '\n');
  console.log('wrote', name);
};

write('logo-small-through.txt', toText(still(20)));
write('logo-medium-through.txt', toText(still(40)));
write('logo-large-through.txt', toText(still(64)));
write('logo-ansi-through.txt', toAnsi(still(40), 'truecolor', { trim: true }));
write('logo-ansi-light-through.txt', toAnsi(still(40, { theme: 'light' }), 'truecolor', { trim: true }));
write('logo-braille-through.txt', toText(still(26, { mode: 'braille' })));
write('logo-blocks-through.ans', toAnsi(still(40, { mode: 'blocks' }), 'truecolor', { trim: true, bg: true }));
