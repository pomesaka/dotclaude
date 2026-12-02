import { describe, expect, test } from 'bun:test'
import { type Flow, parseCovers, pickFlows } from './verify-flows'

describe('parseCovers', () => {
  test.each([
    { name: '1行', source: '// covers: a/b.tsx\nimport x from "y"', want: ['a/b.tsx'] },
    { name: 'カンマで並べる', source: '// covers: a/b.tsx, a/c.css\n', want: ['a/b.tsx', 'a/c.css'] },
    {
      name: '説明の行の後と、2行に分けたもの',
      source: '// 流れ11: シートの端\n// covers: a/b.tsx\n// covers: a/**/*.css\nimport x from "y"',
      want: ['a/b.tsx', 'a/**/*.css'],
    },
    { name: '補助のファイル', source: '// covers: none\nexport const x = 1', want: 'none' },
    { name: '書いていない', source: '// 流れ1\nimport x from "y"', want: null },
    { name: 'コードの後にある行は読まない', source: 'import x from "y"\n// covers: a/b.tsx', want: null },
  ])('$name', ({ source, want }) => {
    expect(parseCovers(source)).toEqual(want)
  })
})

describe('pickFlows', () => {
  const flows: Flow[] = [
    { name: 'tray.mjs', covers: ['app/src/slot-tray.tsx'] },
    { name: 'styles.mjs', covers: ['app/src/**/*.css'] },
    { name: 'lib.mjs', covers: 'none' },
    { name: 'old.mjs', covers: null },
  ]
  test.each([
    {
      name: '1つのファイルだけ変わった',
      changed: ['app/src/slot-tray.tsx'],
      want: { run: ['tray.mjs'], skip: ['styles.mjs'], undeclared: ['old.mjs'] },
    },
    {
      name: 'glob に当たる',
      changed: ['app/src/web/styles.css', 'README.md'],
      want: { run: ['styles.mjs'], skip: ['tray.mjs'], undeclared: ['old.mjs'] },
    },
    {
      name: '何も変わっていない',
      changed: [],
      want: { run: [], skip: ['tray.mjs', 'styles.mjs'], undeclared: ['old.mjs'] },
    },
  ])('$name', ({ changed, want }) => {
    expect(pickFlows(flows, changed)).toEqual(want)
  })
})
