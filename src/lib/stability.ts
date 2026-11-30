/**
 * Stability checks for the official storyboard path (分镜表 → LLM → video-pipeline pack).
 *
 * Picture text in `prompt` stays positive and complete. `negativePrompt` is an optional
 * side channel for a receiver that runs cfg > 1. The current receiver reads only `prompt`
 * at cfg 1, so a pack must still render if that field is ignored.
 *
 * Findings here are warnings. They do not block generation or export.
 */
import { dialogueNeedSec, DIALOGUE_MOUTH_OPEN_RESERVE_SEC } from './dialogueTiming'

/** Exclusions a cfg>1 receiver may use. Never copied into `prompt`. */
export const CFG_NEGATIVE_SIDECHANNEL =
  '金色火花，星芒，魔法粒子，发光粒子，彩色或红色光渗漏，装饰性光斑，装饰性光效，字幕，画面文字，面部与头发融化，二次元漫画脸，整段画面静止'

const BAN_PATTERNS: RegExp[] = [
  /禁止金色火花、星芒、魔法粒子、发光粒子、彩色或红色光渗漏、装饰性光斑与装饰性光效/g,
  /禁止面部与头发融化变形/g,
  /禁止面部与头发融化/g,
  /禁止整段静止/g,
  /禁止二次元漫画脸/g,
  /禁止二次元[^，。；;\n]*/g,
  /无任何文字、字幕、汉字、字母、数字、Logo；服装无标志、校徽、刺绣字样/g,
  /无任何文字、字幕、汉字、字母、数字、Logo/g,
  /服装无任何标志、校徽、刺绣字样/g,
  /服装无标志、校徽、刺绣字样/g,
  /无任何文字、字幕/g,
  /无任何文字/g,
  /画面中没有任何文字、字幕、标志、水印或标签。?/g,
  /画面禁止出现任何字幕、汉字、字母、数字、Logo、系统面板文字/g,
  /实拍画面，无字幕。/g,
  /画面下方三分之一干净，没有字幕条或对白字幕。?/g,
  /没有字幕条或对白字幕/g,
  /画面无字幕/g,
  /无字幕无水印/g,
  /DO NOT display any subtitles[^。\n]*/gi,
]

export function positivePromptHasBan(prompt: string): boolean {
  const p = prompt || ''
  return BAN_PATTERNS.some((re) => {
    re.lastIndex = 0
    return re.test(p)
  })
}

/** Lift known ban clauses out of picture text. The caller may store them on `negativePrompt`. */
export function stripPositiveBans(prompt: string): { prompt: string; lifted: string[] } {
  let p = prompt || ''
  const lifted: string[] = []
  for (const re of BAN_PATTERNS) {
    re.lastIndex = 0
    p = p.replace(re, (m) => {
      lifted.push(m.replace(/[。\s]+$/g, ''))
      return ''
    })
  }
  p = p.replace(/限制\s*[：:][^\n。]*/g, (clause) => {
    const body = clause.replace(/^限制\s*[：:]/, '').replace(/^[，,；;、\s]+|[，,；;、\s]+$/g, '')
    return body ? `限制：${body}` : ''
  })
  p = p
    .replace(/[，、,]{2,}/g, '，')
    .replace(/[；;]{2,}/g, '；')
    .replace(/，。/g, '。')
    .replace(/：，/g, '：')
    .replace(/[，、]\s*(?=[。；;\n]|$)/g, '')
    .replace(/\n[。．]+\n/g, '\n')
    .replace(/([^\n])\n。/g, '$1\n')
    .replace(/[。．]{2,}/g, '。')
  return { prompt: p, lifted }
}

export function mergeNegativePrompt(existing: string | undefined, lifted: string[] = []): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of [existing || '', CFG_NEGATIVE_SIDECHANNEL, ...lifted].join('，').split(/[，,]/)) {
    const t = raw.trim().replace(/[。；;]+$/g, '')
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out.join('，')
}

/** Static look clauses from `visualLock` (the identity lock). Not a second field. */
export function identityLockClauses(c: { visualLock?: string; name?: string; baseName?: string }): string[] {
  const names = [c.name, c.baseName].map((n) => (n || '').trim()).filter((n) => n.length >= 2)
  return (c.visualLock || '')
    .replace(/^[^：:，,]{0,12}[：:]/, '')
    .split(/[，,；;、]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && !names.some((n) => s.includes(n)) && !/禁止|不要|不出现|无字幕|无任何文字/.test(s))
    .slice(0, 3)
}

export function missingIdentityClauses(prompt: string, c: { visualLock?: string; name?: string; baseName?: string }): string[] {
  const p = prompt || ''
  return identityLockClauses(c).filter((cl) => !p.includes(cl))
}

export function isTightFraming(size?: string, camera?: string): boolean {
  return /中近景|近景|特写|大特写/.test(`${size || ''} ${camera || ''}`)
}

export interface LipSyncInput {
  id?: string
  prompt?: string
  dialogue?: string
  voiceMode?: string
  speakerOffscreen?: boolean
}

export interface StabilityFinding {
  id: string
  kind: 'positive_ban' | 'identity_lock' | 'hand_crowd' | 'blocking_contradiction' | 'mouth_delay' | 'lip_sync'
  detail: string
  severity: 'warning'
}

/** `<d>` inner text must match the dialogue. Does not invent a Ref2VA line when `<d>` is absent. */
export function lipSyncFindings(shot: LipSyncInput): StabilityFinding[] {
  const prompt = shot.prompt || ''
  const id = shot.id || ''
  const out: StabilityFinding[] = []
  const push = (detail: string) => out.push({ id, kind: 'lip_sync', detail, severity: 'warning' })
  if (/fully_copy/i.test(prompt) || prompt.includes('仅作声音参考')) {
    push('提示词含 fully_copy 或「仅作声音参考」，与当面口型句式冲突')
  }
  const dialogue = (shot.dialogue || '').replace(/^[^：:\n]{1,16}[：:]/, '').trim()
  for (const m of prompt.matchAll(/<d>([\s\S]*?)<\/d>/g)) {
    const spoken = m[1].replace(/^\[(?:Chinese|中文)\]\s*/, '')
    if (!dialogue || spoken !== dialogue) push(`<d> 内文须与台词逐字相同，当前为 ${JSON.stringify(m[1])}`)
  }
  const off = /^(offscreen|inner)$/i.test(shot.voiceMode || '') || Boolean(shot.speakerOffscreen)
  if (off && /says\s*:\s*<d>/i.test(prompt) && !/off-screen voiceover/i.test(prompt)) {
    push('画外或内心应写成 says in an off-screen voiceover，而不是当面 says: <d>')
  }
  if (!off && dialogue && /<d>/.test(prompt) && /off-screen voiceover/i.test(prompt)) {
    push('当面台词被写成了 off-screen voiceover')
  }
  return out
}

export interface BlockingAlignInput {
  pos?: unknown
  hands?: unknown
}

/**
 * Keep `blockingHint`, but positions / holding follow startState when both exist.
 * Door, window and other keys on the hint stay. Conflicts are reported, not thrown.
 */
export function alignBlockingHint(
  startState: Record<string, BlockingAlignInput> | undefined,
  blocking: Record<string, unknown> | undefined,
): { blocking: Record<string, unknown> | undefined; conflicts: string[] } {
  if (!startState || !Object.keys(startState).length) return { blocking, conflicts: [] }
  const out: Record<string, unknown> = blocking ? { ...blocking } : {}
  const positions = { ...((out.positions as Record<string, unknown>) || {}) }
  const holding = { ...((out.holding as Record<string, unknown>) || {}) }
  const conflicts: string[] = []
  for (const [id, st] of Object.entries(startState)) {
    if (!st || typeof st !== 'object') continue
    const pos = st.pos == null ? '' : String(st.pos)
    const hands = st.hands == null ? '' : String(st.hands)
    if (pos && positions[id] != null && String(positions[id]) !== pos) {
      conflicts.push(`positions.${id}：blockingHint 为 ${String(positions[id])}，startState 为 ${pos}`)
    }
    if (pos) positions[id] = pos
    if (hands && holding[id] != null && String(holding[id]) !== hands) {
      conflicts.push(`holding.${id}：blockingHint 为 ${String(holding[id])}，startState 为 ${hands}`)
    }
    if (hands) holding[id] = hands
  }
  if (Object.keys(positions).length) out.positions = positions
  if (Object.keys(holding).length) out.holding = holding
  return { blocking: Object.keys(out).length ? out : undefined, conflicts }
}

export interface StabilityShot {
  id: string
  prompt?: string
  characterIds?: string[]
  dialogue?: string
  durationSec?: number
  voiceMode?: string
  speakerOffscreen?: boolean
  startState?: Record<string, BlockingAlignInput>
  blockingHint?: { positions?: Record<string, unknown>; holding?: Record<string, unknown> }
  dialogueLines?: { text?: string }[]
}

export interface StabilityPack {
  characters: { id: string; visualLock?: string; name?: string; baseName?: string; costume?: string }[]
  shots: StabilityShot[]
}

/** Pack QA. Every item is a warning; nothing here is a hard gate. */
export function stabilityWarnings(exp: StabilityPack): StabilityFinding[] {
  const byId = new Map(exp.characters.map((c) => [c.id, c]))
  const out: StabilityFinding[] = []
  for (const s of exp.shots) {
    const prompt = s.prompt || ''
    const id = s.id
    if (positivePromptHasBan(prompt)) {
      out.push({ id, kind: 'positive_ban', severity: 'warning', detail: '正面 prompt 仍含字幕、光效或融化类禁令' })
    }
    const ids = s.characterIds || []
    if (ids.length === 1) {
      const c = byId.get(ids[0])
      const missing = c ? missingIdentityClauses(prompt, c) : []
      if (missing.length) {
        out.push({ id, kind: 'identity_lock', severity: 'warning', detail: `在场角色的视觉锁定未写入 prompt：${missing.join('，')}` })
      }
    }
    if (ids.length >= 2 && /手|握|牵|递/.test(prompt)) {
      out.push({ id, kind: 'hand_crowd', severity: 'warning', detail: '同框不少于两人且正文写了手部交递，容易多出胳膊' })
    }
    const aligned = alignBlockingHint(s.startState, s.blockingHint as Record<string, unknown> | undefined)
    for (const detail of aligned.conflicts) {
      out.push({ id, kind: 'blocking_contradiction', severity: 'warning', detail })
    }
    const lines = [s.dialogue, ...(s.dialogueLines || []).map((l) => l.text || '')].map((t) => (t || '').trim()).filter(Boolean)
    if (lines.length) {
      const need = dialogueNeedSec(lines) + DIALOGUE_MOUTH_OPEN_RESERVE_SEC
      const have = Number(s.durationSec) || 0
      if (have + 1e-6 < need) {
        out.push({
          id,
          kind: 'mouth_delay',
          severity: 'warning',
          detail: `对白镜时长 ${have}s 未留开口延迟（约需 ${need.toFixed(1)}s，含 ${DIALOGUE_MOUTH_OPEN_RESERVE_SEC}s）`,
        })
      }
    }
    out.push(...lipSyncFindings(s))
  }
  return out
}
