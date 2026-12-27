// Only the synthetic practice material. The private deck is never served by Vite.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { buildCurriculum } from './local-curriculum.mjs';

export function gameDeck() {
  const rows = buildCurriculum().lessons.flatMap(lesson => lesson.words.map((word, index) => {
    const sentence = lesson.grammar.questions[index % 3].model.replace(/（[^）]*）/gu, '').trim();
    const block = lesson.article.blocks[index % 3];
    const fields = [lesson.id, word.headword, word.meaningCn, sentence, block.text, block.translation];
    if (fields.some(value => /[\r\n\t]/u.test(value))) throw new Error(lesson.id + ' 包含非法分隔符');
    return fields.join('\t');
  }));
  return rows.join('\n')+'\n';
}

export function prepareGameDeck(directory) {
  const deck = gameDeck();
  const digest = createHash('sha256').update(deck).digest('hex');
  const file = join(directory,'games-'+digest+'.tsv');
  try {
    writeFileSync(file,deck,{mode:0o600,flag:'wx'});
  } catch (error) {
    if (error.code!=='EEXIST') throw error;
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink!==1 || stat.size!==Buffer.byteLength(deck)
        || readFileSync(file,'utf8')!==deck) throw new Error('Existing deck differs from the synthetic source');
  }
  return file;
}
