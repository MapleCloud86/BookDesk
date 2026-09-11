import type { BookFormat, BookImporter } from '../types'

/* ============================================================
   书案 · 导入器注册表
   按格式注册导入器，与阅读器/面板同属扩展点体系。
   新增一种格式（如 mobi）只需 registerImporter 一次。
   ============================================================ */

const importers = new Map<BookFormat, BookImporter>()

export function registerImporter(importer: BookImporter): void {
  importers.set(importer.format, importer)
}

export function getImporter(format: BookFormat): BookImporter | undefined {
  return importers.get(format)
}

export function getImporterFormats(): BookFormat[] {
  return [...importers.keys()]
}
