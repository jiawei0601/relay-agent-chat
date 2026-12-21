// Both the editor and the server use the same routing rules.
export function route(text, members) {
  const requested = new Set()
  for (const match of text.matchAll(/(?:^|[\s，、,])@([\p{L}\p{M}\p{N}_-]+)/gu)) {
    const name = match[1]
    const agent = members.find(a => a.name.toLowerCase() === name.toLowerCase())
    if (!agent) return {error:'找不到啟用中的 @' + name + '，請從 @ 清單選取'}
    requested.add(agent.id)
  }
  const team = members.filter(a => !requested.size || requested.has(a.id))
  const common = []
  const parts = new Map()
  let group = common
  for (const line of text.split('\n')) {
    const start = line.match(/^\s*@([\p{L}\p{M}\p{N}_-]+)[\s:：，,]+(.*)$/u)
    if (!start) {
      group.push(line)
      continue
    }
    const owner = team.find(a => a.name.toLowerCase() === start[1].toLowerCase())
    if (!owner) return {error:'請確認分工對象'}
    if (!parts.has(owner.id)) parts.set(owner.id, [])
    group = parts.get(owner.id)
    group.push(start[2])
  }
  const split = team.length > 1 && team.every(a => parts.get(a.id)?.join('\n').trim())
  const tasks = team.map(a => split ? [...common, ...parts.get(a.id)].join('\n').trim() : text)
  return {team, tasks, split}
}
