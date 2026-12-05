/**
 * 评论数据清洗层（纯函数，可单测）
 *
 * 实测脏数据形态（来自 1008 条真实采集结果）：
 * - 表情是文本占位符：[玫瑰]、[赞]、[流泪]，甚至空名 "[]"，会污染词频与去重
 * - 纯表情/纯符号评论："[玫瑰][玫瑰][玫瑰]"、"???"、"[]"，语义为空但长度不为 0
 * - 文本被平台截断在 500 字
 * - 少量评论没有文本（图片/贴纸评论）
 * - HTML 实体、零宽字符、\r\n、全角空格混在文本里
 * - 互动数偶尔是 "1.2万" 这类人类可读串
 */

/** 抖音表情占位符：[玫瑰] / [赞] / []（空名） */
const EMOJI_RE = /\[([^[\]]{0,8})\]/g;
/** 零宽、方向控制、BOM 等不可见字符 */
const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
/** 平台文本上限，达到即认为被截断 */
export const TEXT_LIMIT = 500;

const ENTITIES = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ',
};

/** 营销/引流特征词，用于标记而非删除 */
const SPAM_WORDS = [
  '加微信', '加vx', '加VX', '加V', '加v', '私信我', '私我', '主页有', '主页看',
  '代刷', '接单', '刷单', '兼职', '日赚', '免费领', '领券', '优惠券', '下单',
  '点击链接', '链接在', '淘宝搜', '拼多多', '带货', '招代理', '收徒',
];

const QUESTION_WORDS = ['?', '？', '怎么', '为什么', '什么', '吗', '呢', '如何', '能不能', '是否', '哪里', '多久', '是不是'];

function decodeEntities(text) {
  return text
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

/**
 * 把原始文本拆成「可读文本 + 表情列表」。
 * 保留 [表情] 占位符在 display 里（用户看到的就是这个），
 * 但 emojis 单独抽出来供统计，cleanText 用于词频与判定。
 */
export function parseEmojis(text) {
  const emojis = [];
  let invalid = 0;
  const display = String(text ?? '').replace(EMOJI_RE, (match, name) => {
    const n = String(name || '').trim();
    if (!n) { invalid += 1; return ''; }
    emojis.push(n);
    return match;
  });
  return { display, emojis, invalidEmojis: invalid };
}

/** 基础文本清洗：实体、不可见字符、换行、空白 */
export function normalizeWhitespace(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u3000/g, ' ')
    .replace(INVISIBLE_RE, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n').map((line) => line.trim()).join('\n')
    .trim();
}

/** 计数清洗：兼容 "1,234"、"1.2万"、"3.4w"、"1.1亿"、null */
export function parseCount(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const s = String(value).trim().toLowerCase().replace(/[,，\s]/g, '');
  const m = s.match(/^(-?\d+(?:\.\d+)?)(万|w|亿|k)?$/);
  if (!m) {
    const n = Number(s);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  }
  const base = Number(m[1]);
  const unit = m[2];
  const factor = unit === '亿' ? 1e8 : unit === '万' || unit === 'w' ? 1e4 : unit === 'k' ? 1e3 : 1;
  return Math.max(0, Math.round(base * factor));
}

/** 清洗规则版本：规则变化时递增，采集库会按新规则重洗历史数据 */
export const CLEAN_VERSION = 3;

/** Unicode 表情（🌹👍😂）——不属于「文本」，但也不该算「符号」 */
const PICT_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

/** 是否含中文/字母/数字（判断「纯符号」用） */
function hasMeaningfulChar(text) {
  return /[\u4e00-\u9fa5a-zA-Z0-9０-９Ａ-Ｚａ-ｚ]/.test(text);
}

/**
 * 完整清洗一条文本，返回可直接落库的字段。
 * - text：展示用，保留 [表情]，去脏字符
 * - cleanText：去掉表情占位符，用于词频/分诊/搜索
 * - emojis：表情名列表
 * - flags：数据质量问题标记（不删数据，只标注）
 */
export function cleanText(input) {
  const original = String(input ?? '');
  const decoded = normalizeWhitespace(decodeEntities(original));
  const { display, emojis, invalidEmojis } = parseEmojis(decoded);
  const text = normalizeWhitespace(display);
  const cleanText = normalizeWhitespace(text.replace(EMOJI_RE, ' '));

  const flags = [];
  if (!text && !emojis.length) flags.push('空文本');
  if (!cleanText && emojis.length) flags.push('纯表情');
  if (cleanText) {
    // 去掉只剩 @ 的提及残留再判断，避免 "@" 被当成有效内容
    const probe = cleanText.replace(/@+/g, ' ').trim();
    if (!hasMeaningfulChar(probe)) flags.push(PICT_RE.test(cleanText) ? '纯表情' : '纯符号');
  }
  if (original.length >= TEXT_LIMIT) flags.push('已截断');
  // 空名占位符 [] 会被剥离，这里标注出来，避免用户以为文本被无故吞掉
  if (invalidEmojis) flags.push('含空表情');
  if (SPAM_WORDS.some((w) => cleanText.includes(w) || text.includes(w))) flags.push('疑似引流');
  if (QUESTION_WORDS.some((w) => cleanText.includes(w))) flags.push('问句');

  return {
    text,
    cleanText,
    emojis,
    flags,
    // 语义为空：没有文字也没有有效表情，筛选时可直接跳过
    empty: !text && !emojis.length,
    // 纯表情/纯符号：有内容但对文本分析没有价值
    lowInfo: flags.includes('纯表情') || flags.includes('纯符号'),
    truncated: flags.includes('已截断'),
    spam: flags.includes('疑似引流'),
    question: flags.includes('问句'),
  };
}

/** 去掉表情占位符与链接，供词频统计使用 */
export function forWordFreq(text) {
  return String(text ?? '')
    .replace(EMOJI_RE, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ');
}
