/* 书案 · 共享属性栏回归：由 nav-verify 提供隔离页面与自启服务。 */
import assert from 'node:assert/strict'

export async function verifyInspector(page, url) {
  const books = await page.evaluate(async () => {
    const { seedBooks, seedCategories } = await import('/src/modules/library/books.ts')
    const { saveLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    const books = seedBooks.slice(0, 2)
    await saveLibrarySnapshot({ books, categories: seedCategories, annotations: [], view: 'table' })
    return books.map(({ id, title }) => ({ id, title }))
  })
  await page.goto(url)
  await page.reload()
  const input = page.locator('textarea').first()
  await input.fill(`@《${books[0].title}》`)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.locator('.dsh-bookref[role="link"]').filter({ hasText: books[0].title }).first().click()
  await page.getByText('书籍属性', { exact: true }).waitFor()

  await page.getByRole('button', { name: '图书馆', exact: true }).click()
  await page.locator(`[data-book-id="${books[1].id}"]`).click()
  assert.equal(await page.getByText('元数据', { exact: true }).count(), 1, '对话与图书馆不得重复挂载属性栏')
  const pane = page.locator('aside').filter({ has: page.getByText('书籍属性', { exact: true }) })
  await pane.getByText(books[1].title, { exact: true }).waitFor()
  await pane.getByPlaceholder('添加标签…').fill('共享属性验收')
  await pane.getByPlaceholder('添加标签…').press('Enter')
  await pane.getByRole('button', { name: '移除标签 共享属性验收', exact: true }).waitFor()
  await pane.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal(await page.getByText('书籍属性', { exact: true }).count(), 0)

  await page.locator(`[data-book-id="${books[1].id}"]`).click()
  await pane.getByRole('button', { name: '移除标签 共享属性验收', exact: true }).waitFor()
  await page.getByRole('checkbox', { name: `选择 ${books[0].title}`, exact: true }).click()
  await pane.getByText('已选 2 本', { exact: true }).waitFor()
  assert.equal(await page.getByText('书籍属性', { exact: true }).count(), 1)
  await page.getByRole('checkbox', { name: `选择 ${books[0].title}`, exact: true }).click()
  await page.getByRole('checkbox', { name: `选择 ${books[1].title}`, exact: true }).click()
  assert.equal(await page.getByText('书籍属性', { exact: true }).count(), 0)
  console.log('✓ 属性栏统一：对话 → 图书馆切换、编辑、关闭再打开、多选与取消选择')
}
