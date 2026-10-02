import type { BookImporter, ImportedBook } from '../types'
import { deriveCover } from '../books'

/* ============================================================
   PDF 导入器：提取基础元数据；导入宿主在原文件编码后完成首轮正文与封面准备。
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
