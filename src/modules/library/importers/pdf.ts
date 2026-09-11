import type { BookImporter, ImportedBook } from '../types'
import { deriveCover } from '../books'

/* ============================================================
   PDF 导入器：记录元数据并生成会话级对象 URL（阅读用）
   全文抽取留作扩展点（可接入 pdf.js 等）。
   ============================================================ */

export const pdfImporter: BookImporter = {
  format: 'pdf',
  name: 'PDF 导入器',
  async import(file: File): Promise<ImportedBook> {
    return {
      title: file.name.replace(/\.pdf$/i, ''),
      author: '佚名',
      cover: deriveCover(file.name.replace(/\.pdf$/i, '')),
      file: { name: file.name, size: file.size, mime: file.type || 'application/pdf' },
    }
  },
}
