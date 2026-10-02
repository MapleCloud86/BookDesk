/* 生成真实 PDF 验收文件，不使用用户书籍。 */
export function pdfFixture(pages, chinese = false, images = [], drawings = []) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  if (chinese) {
    objects[2] = '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [4 0 R] >>'
    objects.push('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>')
  }
  const kids = []
  for (const rows of pages) {
    const page = objects.length + 1
    kids.push(`${page} 0 R`)
    const imageRows = images.filter((image) => image.page === kids.length)
    const imageRefs = imageRows.map((image) => ({ image, ref: page + 2 + imageRows.indexOf(image) }))
    const content = drawings.filter((drawing) => drawing.page === kids.length).map((drawing) => drawing.commands).join('\n') + '\n' + rows.map(([text, x, y, size = 12]) => `BT /F1 ${size} Tf ${x} ${y} Td ${chinese ? `<${Buffer.from(text, 'utf16le').swap16().toString('hex')}>` : `(${text.replace(/[()\\]/g, '\\$&')})`} Tj ET`).join('\n') + imageRefs.map(({ image }, index) => `\nq ${image.clip ? `${image.clip.join(' ')} re W n` : ''} ${image.matrix ? image.matrix.join(' ') : `${image.width} 0 0 ${image.height} ${image.x} ${image.y}`} cm /Im${index} Do Q`).join('')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> /XObject << ${imageRefs.map(({ ref }, index) => `/Im${index} ${ref} 0 R`).join(' ')} >> >> /Contents ${page + 1} 0 R >>`)
    objects.push(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`)
    imageRefs.forEach(({ image }) => {
      const rgb = [...(image.color || [230, 40, 20]), 0, 120, 220, 255, 220, 20, 50, 180, 90].map((byte) => byte.toString(16).padStart(2, '0')).join('') + '>'
      objects.push(`<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${rgb.length} >>\nstream\n${rgb}\nendstream`)
    })
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`
  let out = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(out)); out += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(out).toString('base64')
}
