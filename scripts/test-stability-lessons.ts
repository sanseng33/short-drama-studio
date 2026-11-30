/**
 * Stability lessons (P1–P12, studio-side only).
 * Run: npx tsx scripts/test-stability-lessons.ts
 */
import assert from 'node:assert/strict'
import { STORYBOARD_SYSTEM } from '../src/lib/llm'
import { DECORATIVE_LIGHT_BAN, LIFE_MOTION_HARD_CONSTRAINT } from '../src/lib/pictureRules'
import { renderPrompt } from '../src/lib/shotAnnotate'
import { positivePromptHasBan, stabilityWarnings } from '../src/lib/stability'
import { buildVideoPipelineExport, type VideoPipelineExport } from '../src/lib/videoExport'
import type { Character, Project, Shot } from '../src/types'

let pass = 0
const t = (name: string, fn: () => void) => {
  fn()
  pass++
  console.log('✓', name)
}

const hero: Character = {
  id: 'c1',
  name: '林天成',
  role: '主角',
  tags: [],
  visualLock: '圆脸短黑发，塌鼻梁',
  costume: '长风衣',
  signatureProp: '车钥匙',
}
const other: Character = {
  id: 'c2',
  name: '林薇',
  role: '配角',
  tags: [],
  visualLock: '低马尾',
  costume: '衬衫',
  signatureProp: '手机',
}

const shot = (p: Partial<Shot> & Pick<Shot, 'id'>): Shot => ({
  shotNo: 1,
  size: '中景',
  durationSec: 6,
  visual: '客厅',
  action: '他看着前方',
  dialogue: '',
  camera: '固定',
  emotion: '',
  seedancePrompt: '主体：他看着前方。',
  characterIds: ['c1'],
  location: '客厅',
  timeOfDay: '白天',
  ...p,
})

const project = (shots: Shot[], characters: Character[] = [hero]): Project => ({
  id: 'p',
  title: '稳定性',
  genre: '都市',
  platform: '红果',
  episodeCount: 1,
  secondsPerEp: 75,
  style: '真人都市',
  logline: '',
  locations: ['客厅'],
  characters,
  outline: [],
  scripts: {},
  storyboards: { 1: shots },
  selectedEpisode: 1,
  updatedAt: '2026-11-30T00:00:00.000Z',
})

const BANNED = '禁止金色火花、星芒、魔法粒子、发光粒子、彩色或红色光渗漏、装饰性光斑与装饰性光效'

t('positive prompt drops bans and keeps a complete picture without negativePrompt', () => {
  const exp = buildVideoPipelineExport(project([
    shot({
      id: 's-ban',
      seedancePrompt: `主体：他站着。限制：${BANNED}，禁止面部与头发融化，禁止整段静止，画面无字幕。DO NOT display any subtitles.`,
      voiceMode: 'onscreen',
    }),
  ]), { mergeToSegments: false })
  const s = exp.shots.find((x) => x.id === 's-ban' || x.id.startsWith('s-ban'))!
  assert.ok(!positivePromptHasBan(s.prompt), s.prompt)
  assert.ok(!s.prompt.includes('禁止金色火花') && !s.prompt.includes('禁止面部与头发融化') && !s.prompt.includes('画面无字幕'), s.prompt)
  assert.ok(!/DO NOT display any subtitles/i.test(s.prompt), s.prompt)
  assert.ok(s.prompt.includes(DECORATIVE_LIGHT_BAN), s.prompt)
  assert.ok(s.negativePrompt && s.negativePrompt.includes('金色火花') && !s.prompt.includes(s.negativePrompt), s.negativePrompt)
})

t('single-character identity lock is injected; a tight shot skips full costume and room dressing', () => {
  const wide = renderPrompt('竖屏9:16，6秒单镜。主体：一个人站着。', 'full', {
    onscreen: ['c1'],
    wardrobeState: { c1: 'default' },
    chars: [hero],
    tight: false,
  })
  assert.ok(wide.prompt.includes('圆脸短黑发') && wide.prompt.includes('塌鼻梁') && wide.prompt.includes('长风衣'), wide.prompt)
  const tight = renderPrompt('竖屏9:16，6秒单镜。主体：一个人站着。环境陈设：旧沙发和落地灯。', 'closeup_dialogue', {
    onscreen: ['c1'],
    wardrobeState: { c1: 'default' },
    chars: [hero],
    tight: true,
  })
  assert.ok(tight.prompt.includes('圆脸短黑发') && tight.prompt.includes('塌鼻梁'), tight.prompt)
  assert.ok(!tight.prompt.includes('长风衣') && !tight.prompt.includes('环境陈设'), tight.prompt)
  const exp = buildVideoPipelineExport(project([
    shot({ id: 's-cu', size: '特写', seedancePrompt: '主体：他看着前方。环境陈设：整间客厅的沙发。' }),
    shot({ id: 's-ws', size: '全景', shotNo: 2, seedancePrompt: '主体：他看着前方。' }),
  ]), { mergeToSegments: false })
  const cu = exp.shots.find((x) => x.id === 's-cu')!
  const ws = exp.shots.find((x) => x.id === 's-ws')!
  assert.ok(cu.prompt.includes('圆脸短黑发') && !cu.prompt.includes('长风衣') && !cu.prompt.includes('环境陈设'), cu.prompt)
  assert.ok(ws.prompt.includes('圆脸短黑发') && ws.prompt.includes('长风衣'), ws.prompt)
})

t('fidelity mode leaves a locked prompt intact and still checks lip-sync wording', () => {
  const body = '主体：他站着。时间轴：0-3秒他抬头，随后他挥手。限制：保持已审过的句子。'
  const common = {
    action: '他抬头，随后他挥手',
    dialogue: '林天成：喂',
    voiceMode: 'offscreen',
    seedancePrompt: body,
    characterIds: ['c1'],
  }
  const exp = buildVideoPipelineExport(project([
    shot({ id: 's-lock', ...common, promptLocked: true }),
    shot({ id: 's-open', shotNo: 2, ...common }),
  ]), { mergeToSegments: false })
  const locked = exp.shots.filter((s) => s.id === 's-lock' || s.promptLocked)
  assert.equal(locked.length, 1)
  assert.ok(locked[0].prompt.includes('随后他挥手') && locked[0].prompt.includes('时间轴：'), locked[0].prompt)
  assert.ok(!locked[0].prompt.includes(LIFE_MOTION_HARD_CONSTRAINT), locked[0].prompt)
  assert.equal(locked[0].negativePrompt, undefined)
  const open = exp.shots.filter((s) => s.id.startsWith('s-open'))
  assert.ok(open.length >= 2, `unlocked action split, got ${open.map((s) => s.id).join(',')}`)
  assert.ok(open.some((s) => s.prompt.includes(LIFE_MOTION_HARD_CONSTRAINT)), open.map((s) => s.prompt).join('\n'))
  const bad: VideoPipelineExport = {
    schema: 'short-drama-studio/video-pipeline@1',
    project: { id: 'p', title: 't', style: '真人都市', platform: '红果', secondsPerEp: 60, settingFacts: [] },
    characters: [],
    shots: [{
      episode: 1, shotNo: 1, id: 'lip', characterIds: ['c1'], prompt: '(S1) says: <d>你好</d> fully_copy',
      visual: '', action: '', durationSec: 6, dialogue: '林天成：再见', speaker: 'c1', speakerName: '林天成',
      voiceOnly: [], sfx: [], overlayText: [], camera: '固定', size: '近景', emotion: '', refImage: null,
      voiceMode: 'onscreen', promptLocked: true,
    }],
    warnings: [],
  }
  const found = stabilityWarnings(bad)
  assert.ok(found.some((f) => f.kind === 'lip_sync' && f.severity === 'warning' && /逐字/.test(f.detail)))
  assert.ok(found.some((f) => f.kind === 'lip_sync' && /fully_copy/.test(f.detail)))
  assert.ok(found.every((f) => f.severity === 'warning'))
})

t('stability lints warn and do not throw', () => {
  const pack: VideoPipelineExport = {
    schema: 'short-drama-studio/video-pipeline@1',
    project: { id: 'p', title: 't', style: '真人都市', platform: '红果', secondsPerEp: 60, settingFacts: [] },
    characters: [hero, other] as VideoPipelineExport['characters'],
    shots: [{
      episode: 1, shotNo: 1, id: 'w1', characterIds: ['c1', 'c2'],
      prompt: '两人握手，禁止金色火花、星芒、魔法粒子、发光粒子、彩色或红色光渗漏、装饰性光斑与装饰性光效。',
      visual: '', action: '握手', durationSec: 5, dialogue: '林薇：我等了你整整一个下午你怎么才来。', speaker: 'c2', speakerName: '林薇',
      voiceOnly: [], sfx: [], overlayText: [], camera: '固定', size: '中景', emotion: '', refImage: null,
      startState: { c1: { pos: 'left', facing: 'right', pose: '站', gaze: 'c2', hands: '空手' } },
      blockingHint: { positions: { c1: 'right' }, holding: { c1: '手机' } },
    }],
    warnings: [],
  }
  const found = stabilityWarnings(pack)
  const kinds = new Set(found.map((f) => f.kind))
  assert.ok(kinds.has('positive_ban'), [...kinds].join(','))
  assert.ok(kinds.has('hand_crowd'))
  assert.ok(kinds.has('blocking_contradiction'))
  assert.ok(kinds.has('mouth_delay'))
  assert.ok(found.every((f) => f.severity === 'warning'))
})

t('storyboard system prompt carries the rewritten rules and a short glossary', () => {
  assert.ok(STORYBOARD_SYSTEM.includes('默认固定机位'))
  assert.ok(!/禁止连续 ≥3 镜/.test(STORYBOARD_SYSTEM))
  assert.ok(!STORYBOARD_SYSTEM.includes('禁止金色火花'))
  assert.ok(!/最后约 1 秒只保持姿态/.test(STORYBOARD_SYSTEM))
  assert.ok(STORYBOARD_SYSTEM.includes('手可以不入画'))
  assert.ok(STORYBOARD_SYSTEM.includes('指尖碰到杯沿后停住'))
  assert.ok(STORYBOARD_SYSTEM.includes('【镜头语言附录】'))
  assert.ok(STORYBOARD_SYSTEM.includes('1.5'))
  assert.ok(STORYBOARD_SYSTEM.includes('不写全身服装'))
  assert.ok(STORYBOARD_SYSTEM.includes(DECORATIVE_LIGHT_BAN))
})

console.log(`\n${pass} passed`)
