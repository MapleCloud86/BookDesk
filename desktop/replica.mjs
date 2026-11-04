/* 独立字段的因果版本：接收顺序不影响结果，删除不会被离线编辑覆盖。 */
export const targetKey = (collection, entity, field) => JSON.stringify([collection, entity, field])
export const stableJSON = (value) => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item)
const same = (a, b) => stableJSON(a) === stableJSON(b)
const compare = (a, b) => a.clock - b.clock || a.device.localeCompare(b.device) || a.id.localeCompare(b.id)

export function flatten(key, value) {
  const fields = new Map()
  const add = (collection, entity, field, item) => fields.set(targetKey(collection, entity, field), item)
  const entity = (collection, item) => {
    if (!item || typeof item.id !== 'string' || !item.id) throw new Error('记录缺少有效 ID')
    add(collection, item.id, '$alive', true)
    for (const [field, data] of Object.entries(item)) {
      if (data === undefined || field === 'fileUrl') continue
      if (collection === 'book' && field === 'tags') {
        for (const tag of data) add(collection, item.id, `tag:${tag}`, true)
      } else add(collection, item.id, field, data)
    }
  }
  if (key === 'library') {
    for (const item of value?.books ?? []) entity('book', item)
    for (const item of value?.categories ?? []) entity('category', item)
    for (const item of value?.annotations ?? []) entity('note', item)
  } else if (key === 'sessions') {
    for (const item of value ?? []) entity('session', item)
  } else if (/^session:.+:events$/.test(key)) {
    const sid = key.slice(8, -7)
    let parentId = null
    for (const item of value ?? []) {
      if (typeof item.id !== 'string') throw new Error('事件缺少 ID')
      const { seq: _seq, ...data } = item
      const eid = JSON.stringify([sid, item.id])
      add('event', eid, '$alive', true)
      add('event', eid, 'data', { ...data, parentId: data.parentId ?? parentId })
      parentId = item.id
    }
  } else if (/^reading-position:.+$/.test(key)) {
    add('position', key.slice('reading-position:'.length), '$alive', value !== null)
    if (value !== null) {
      const { farthest, ...anchor } = value
      add('position', key.slice('reading-position:'.length), 'data', anchor)
      add('position', key.slice('reading-position:'.length), 'farthest', Math.max(0, Math.min(1, farthest ?? value.progress ?? 0)))
    }
  } else return null
  return fields
}

export function changes(before, after) {
  const out = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (same(before.get(key), after.get(key))) continue
    const [collection, entity, field] = JSON.parse(key)
    // Removing an entity changes membership only; offline field writes cannot restore it.
    if (!after.has(targetKey(collection, entity, '$alive')) && field !== '$alive') continue
    if (!after.has(key)) out.push({ key, value: field === '$alive' || field.startsWith('tag:') ? false : null, unset: field !== '$alive' && !field.startsWith('tag:') })
    else out.push({ key, value: after.get(key), unset: false })
  }
  return out
}

export function registers(revisions) {
  const byId = new Map(revisions.map((op) => [op.id, op]))
  const grouped = new Map()
  for (const op of revisions) {
    const list = grouped.get(op.key) ?? []
    list.push(op); grouped.set(op.key, list)
  }
  const result = new Map()
  for (const [key, list] of grouped) {
    const superseded = new Set()
    const visit = (id) => {
      if (superseded.has(id)) return
      superseded.add(id)
      for (const parent of byId.get(id)?.parents ?? []) visit(parent)
    }
    for (const op of list) for (const parent of op.parents) visit(parent)
    const tips = list.filter((op) => !superseded.has(op.id)).sort(compare)
    if (!tips.length) throw new Error('同步版本存在循环')
    const field = JSON.parse(key)[2]
    const winner = JSON.parse(key)[0] === 'position' && field === 'farthest'
      ? [...list].sort((a, b) => a.value - b.value || compare(a, b)).at(-1)
      : field === '$alive' && tips.some((op) => op.value === false)
      ? tips.find((op) => op.value === false) : tips.at(-1)
    result.set(key, { tips, winner, birth: [...list].sort(compare)[0] })
  }
  return result
}

export function project(regs, decodeContainer = (value) => value) {
  const collections = new Map()
  for (const [key, register] of regs) {
    const [collection, id, field] = JSON.parse(key)
    const group = collections.get(collection) ?? new Map()
    const item = group.get(id) ?? { fields: {}, birth: register.birth }
    if (!register.winner.unset) item.fields[field] = ['event', 'position'].includes(collection) && field === 'data' ? decodeContainer(register.winner.value) : register.winner.value
    if (compare(register.birth, item.birth) < 0) item.birth = register.birth
    group.set(id, item); collections.set(collection, group)
  }
  const complete = (name, id, fields) => {
    const text = (value) => typeof value === 'string' || Boolean(value?.$shuanAsset)
    // CloudKit delivers fields in separate batches; incomplete records must not reach React.
    if (name === 'event') return fields.data && fields.data.id === JSON.parse(id)[1] && typeof fields.data.type === 'string' && fields.data.payload
    if (fields.id !== id) return false
    if (name === 'book') return text(fields.title) && fields.cover && typeof fields.format === 'string'
    if (name === 'category') return text(fields.name)
    if (name === 'note') return ['documentId', 'blockId', 'quote', 'note', 'color'].every((field) => text(fields[field]))
    if (name === 'session') return text(fields.title) && typeof fields.createdAt === 'number'
    return true
  }
  const items = (name) => [...(collections.get(name)?.entries() ?? [])].filter(([id, item]) => item.fields.$alive === true && complete(name, id, item.fields))
  const unpack = ([, item]) => {
    const { $alive: _alive, ...data } = item.fields
    if (Object.keys(data).some((key) => key.startsWith('tag:'))) {
      data.tags = Object.keys(data).filter((key) => key.startsWith('tag:') && data[key] === true).map((key) => key.slice(4)).sort()
      for (const key of Object.keys(data)) if (key.startsWith('tag:')) delete data[key]
    }
    return data
  }
  const values = new Map()
  if (['book', 'category', 'note'].some((name) => collections.has(name))) values.set('library', {
    books: items('book').map(unpack).map((item) => ({ ...item, tags: item.tags ?? [] })).sort((a, b) => b.addedAt - a.addedAt || a.id.localeCompare(b.id)),
    categories: items('category').map(unpack).sort((a, b) => a.id.localeCompare(b.id)),
    annotations: items('note').map(unpack).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
  })
  if (collections.has('session')) values.set('sessions', items('session').map(unpack).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)))
  const events = new Map()
  for (const [eid, item] of items('event').sort((a, b) => compare(a[1].birth, b[1].birth))) {
    const [sid] = JSON.parse(eid)
    const list = events.get(sid) ?? []
    list.push({ ...item.fields.data, seq: list.length + 1 }); events.set(sid, list)
  }
  // Empty event keys must survive explicit clearing and session deletion.
  for (const eid of collections.get('event')?.keys() ?? []) {
    const [sid] = JSON.parse(eid)
    if (!events.has(sid)) events.set(sid, [])
  }
  for (const [sid, list] of events) values.set(`session:${sid}:events`, list)
  for (const [id, item] of collections.get('position')?.entries() ?? []) values.set(`reading-position:${id}`, item.fields.$alive ? { ...item.fields.data, farthest: item.fields.farthest ?? 0 } : null)
  return values
}

export function validateRevision(op) {
  if (!op || op.version !== 1 || !/^[\w-]{1,100}$/.test(op.id) || !/^[\w-]{1,100}$/.test(op.device) || !Number.isSafeInteger(op.clock) || op.clock < 1 || !Array.isArray(op.parents) || op.parents.length > 1000 || op.parents.some((id) => typeof id !== 'string' || id === op.id)) throw new Error('同步记录格式错误')
  let parts
  try { parts = JSON.parse(op.key) } catch { throw new Error('同步目标格式错误') }
  if (!Array.isArray(parts) || parts.length !== 3 || !['book', 'category', 'note', 'session', 'event', 'position'].includes(parts[0]) || parts.some((part) => typeof part !== 'string' || !part || part.length > 1000) || ['__proto__', 'constructor', 'prototype'].includes(parts[2])) throw new Error('同步目标无效')
}
