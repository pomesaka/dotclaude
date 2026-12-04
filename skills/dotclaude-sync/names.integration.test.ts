import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadCommonWords } from './names'

const dir = mkdtempSync(join(tmpdir(), 'names-'))
const dictionary = join(dir, 'words')
writeFileSync(dictionary, 'memory\nBoston\nlantern\n')
afterAll(() => rmSync(dir, { recursive: true }))

test.each<{ name: string; path: string; word: string; want: boolean }>([
  { name: '小文字の行は一般の語', path: dictionary, word: 'memory', want: true },
  { name: '頭が大文字の行（固有名詞）は一般の語にしない', path: dictionary, word: 'boston', want: false },
  { name: '引く語は小文字にしてから比べる', path: dictionary, word: 'Memory', want: true },
  { name: '行に無い語', path: dictionary, word: 'zentrovia', want: false },
  { name: '辞書が読めなければ一般の語は無い', path: join(dir, 'missing'), word: 'memory', want: false },
])('$name', ({ path, word, want }) => {
  expect(loadCommonWords(path)(word)).toBe(want)
})
