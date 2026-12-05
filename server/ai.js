/** 可选的大模型接口：OpenAI 兼容 /chat/completions，未配置时用不上 */
export async function requestModel(cfg, prompt, options = {}) {
  if (!cfg?.apiKey) throw new Error('未配置模型 API Key');
  const baseUrl = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout || 60000);
  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: '你是严谨的中文内容运营分析师，只基于给定数据给结论，不编造数字。' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.4,
      }),
      signal: controller.signal,
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(body?.error?.message || `模型接口返回 ${resp.status}`);
    return body?.choices?.[0]?.message?.content || '';
  } finally {
    clearTimeout(timer);
  }
}

export async function testModel(cfg) {
  const text = await requestModel(cfg, '请只回复两个字：可用', { timeout: 30000 });
  return { ok: true, reply: text.slice(0, 100) };
}
