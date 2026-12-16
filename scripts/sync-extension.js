// Copies the shared note renderer + styles from public/ into extension/ so both stay identical.
import { copyFile } from 'node:fs/promises';
for (const f of ['note.js', 'note.css']) {
  await copyFile(new URL(`../public/${f}`, import.meta.url), new URL(`../extension/${f}`, import.meta.url));
  console.log(`copied public/${f} -> extension/${f}`);
}
