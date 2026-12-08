const fetch = require('node-fetch');

/**
 * Extensible dual-provider AI integration layer.
 * Uses primary provider (default: Gemini) with automatic fallback to secondary
 * provider (default: OpenAI), and returns deterministic fallback notice if
 * neither provider key is configured or reachable.
 */

async function callGemini({ systemPrompt, userPrompt, model }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY not configured');
  }
  const targetModel = model || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    timeout: 20000,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1200,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('Gemini returned empty response');
  }
  return {
    provider: 'gemini',
    model: targetModel,
    text: text.trim(),
  };
}

async function callOpenAI({ systemPrompt, userPrompt, model }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY not configured');
  }
  const targetModel = model || process.env.OPENAI_MODEL || 'gpt-6-luna';
  const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    timeout: 20000,
    body: JSON.stringify({
      model: targetModel,
      temperature: 0.2,
      max_tokens: 1200,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`OpenAI API HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  const text = json?.choices?.[0]?.message?.content;
  if (!text) {
    throw new Error('OpenAI returned empty response');
  }
  return {
    provider: 'openai',
    model: targetModel,
    text: text.trim(),
  };
}

async function generateGroundedNarrative({ systemPrompt, userPrompt }) {
  const primary = (process.env.AI_PRIMARY_PROVIDER || 'gemini').toLowerCase();
  const order = primary === 'openai' ? ['openai', 'gemini'] : ['gemini', 'openai'];
  const errors = [];

  for (const provider of order) {
    try {
      if (provider === 'gemini') {
        const result = await callGemini({ systemPrompt, userPrompt });
        return { ...result, fallbackUsed: provider !== order[0], errors };
      }
      if (provider === 'openai') {
        const result = await callOpenAI({ systemPrompt, userPrompt });
        return { ...result, fallbackUsed: provider !== order[0], errors };
      }
    } catch (err) {
      errors.push({ provider, error: err.message });
    }
  }

  return {
    provider: 'deterministic',
    model: 'storler-metric-engine',
    fallbackUsed: true,
    text: null,
    errors,
  };
}

module.exports = {
  callGemini,
  callOpenAI,
  generateGroundedNarrative,
};
