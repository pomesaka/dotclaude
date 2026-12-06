import { describe, expect, test } from 'bun:test'
import { type Flow, findNested, parseCovers, pickFlows } from './verify-flows'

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

describe('findNested', () => {
  test.each([
    { name: 'scope からの子の結合子', source: "const b = await root.$(':scope > .fold')", want: [':scope > .fold'] },
    { name: '子の結合子の連鎖', source: 'page.locator(".tray > .slot > button")', want: ['.tray > .slot > button'] },
    { name: '空白の無い結合子', source: "page.locator('ul>li')", want: ['ul>li'] },
    { name: 'nth-child', source: "page.locator('li:nth-child(2)')", want: ['li:nth-child(2)'] },
    { name: 'first-child', source: 'page.locator(`.row:first-child`)', want: ['.row:first-child'] },
    { name: 'first-of-type', source: "page.locator('li:first-of-type')", want: ['li:first-of-type'] },
    { name: 'XPath', source: "page.locator('xpath=//ul/li')", want: ['xpath=//ul/li'] },
    { name: 'querySelector', source: "document.querySelector('.a > .b')", want: ['.a > .b'] },
    { name: 'nth で位置を取る', source: "page.getByRole('row').nth(2)", want: ['.nth(2)'] },
    { name: 'first で位置を取る', source: "page.getByRole('row').first().click()", want: ['.first()'] },
    { name: '役割で取る', source: "page.getByRole('button', { name: 'たたむ' })", want: [] },
    { name: 'data 属性で取る', source: "page.locator('[data-testid=fold]')", want: [] },
    { name: '子孫の結合子は入れ子の深さに頼らない', source: "page.locator('.tray button')", want: [] },
    { name: '判定の文の比較', source: "console.log('PASS width > 300')", want: [] },
    { name: 'evaluate の式の比較', source: "await page.evaluate('el.children.length > 2')", want: [] },
    { name: 'コメントの行', source: "// 前は root.$(':scope > .fold') で取っていた", want: [] },
  ])('$name', ({ source, want }) => {
    expect(findNested(source).map(nested => nested.selector)).toEqual([...want])
  })

  test('行の番号を数える', () => {
    expect(findNested("// covers: a.tsx\nimport x from 'y'\nawait page.locator('a > b')")).toEqual([
      { line: 3, selector: 'a > b' },
    ])
  })
})
