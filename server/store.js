/**
 * 轻量本地存储：JSON 文件 + 原子写入。数据全部留在用户本机。
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DOUYIN_STUDIO_DATA_DIR || path.resolve(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

const DEFAULT_STATE = {
  version: 1,
  config: {
    cliPath: '',
    model: { enabled: false, baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini' },
    autoRefresh: true,
  },
  drafts: [],
  topics: [],
  audit: [],
  snapshots: {},
};

let state = null;
let writeQueue = Promise.resolve();

export async function initStore() {
  await mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await readFile(STORE_FILE, 'utf8');
    state = { ...structuredClone(DEFAULT_STATE), ...JSON.parse(raw) };
    state.config = { ...DEFAULT_STATE.config, ...(state.config || {}) };
    state.config.model = { ...DEFAULT_STATE.config.model, ...(state.config.model || {}) };
  } catch {
    state = structuredClone(DEFAULT_STATE);
    await persist();
  }
  return state;
}

async function persist() {
  const target = STORE_FILE;
  const tmp = `${target}.tmp`;
  // 上一次写入失败不能让整条队列永久处于 rejected 状态
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    await writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
    await rename(tmp, target);
  });
  return writeQueue;
}

export function getState() {
  if (!state) throw new Error('存储未初始化');
  return state;
}

function safeMerge(target, patch) {
  for (const [key, value] of Object.entries(patch || {})) {
    // 阻止 __proto__ / constructor / prototype 原型污染
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    target[key] = value;
  }
  return target;
}

export async function updateConfig(patch) {
  const cfg = getState().config;
  safeMerge(cfg, patch);
  if (patch?.model) {
    cfg.model = safeMerge({ ...cfg.model }, patch.model);
  }
  await persist();
  return cfg;
}

export async function addItem(collection, item) {
  const record = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date().toISOString(), ...item };
  getState()[collection].unshift(record);
  await persist();
  return record;
}

export async function updateItem(collection, id, patch) {
  const item = getState()[collection].find((x) => x.id === id);
  if (!item) return null;
  safeMerge(item, patch);
  item.updatedAt = new Date().toISOString();
  await persist();
  return item;
}

export async function removeItem(collection, id) {
  const list = getState()[collection];
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return false;
  list.splice(idx, 1);
  await persist();
  return true;
}

export async function saveSnapshot(key, value) {
  getState().snapshots[key] = { savedAt: new Date().toISOString(), value };
  await persist();
  return true;
}

/** 清空操作审计（保留其他数据） */
export async function clearAudit() {
  getState().audit.length = 0;
  await persist();
  return true;
}

export async function audit(entry) {
  const rec = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ...entry,
  };
  getState().audit.unshift(rec);
  if (getState().audit.length > 500) getState().audit.length = 500;
  await persist();
  return rec;
}
