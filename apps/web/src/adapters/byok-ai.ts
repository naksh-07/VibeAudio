import { formatTimecode } from '@vibeaudio/core';
import type { RagSearchHit } from './contracts.ts';
import { classifyHost } from './sync-client.ts';

export type ByokProvider = 'none' | 'gemini' | 'openai';

export interface ByokAiConfig {
  provider: ByokProvider;
  apiKey: string;
  model: string;
  baseUrl?: string; // optional HTTPS OpenAI-compatible base URL
}

export const DEFAULT_BYOK_CONFIG: ByokAiConfig = {
  provider: 'none',
  apiKey: '',
  model: ''
};

function isSafeHttpsEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && classifyHost(u.hostname) === 'public';
  } catch {
    return false;
  }
}

/**
 * Optional local-only BYOK Spoiler-Free AI companion.
 * Sends ONLY the already-spoiler-guarded transcript excerpts (`chapter < cur || endMs <= positionMs`).
 * Gemini safety filters are set to `BLOCK_NONE` for faithful literary/dramatic fiction analysis.
 */
export async function askByokSpoilerFreeAi(opts: {
  config: ByokAiConfig;
  bookTitle: string;
  chapterLabel: string;
  positionMs: number;
  question: string;
  hits: RagSearchHit[];
}): Promise<{ ok: boolean; answer: string; error?: string }> {
  const { config, bookTitle, chapterLabel, positionMs, question, hits } = opts;
  const key = config.apiKey.trim();
  if (config.provider === 'none' || !key) {
    return { ok: false, answer: '', error: 'No API key configured.' };
  }
  if (hits.length === 0) {
    return {
      ok: true,
      answer: 'No matching transcript excerpts were found before your current position (zero spoilers guaranteed).'
    };
  }

  const contextBlock = hits
    .slice(0, 12)
    .map((h) => `[Ch ${h.chapterIndex + 1} · ${formatTimecode(h.startMs)}] ${h.text}`)
    .join('\n');

  const systemPrompt =
    `You are a spoiler-free audiobook reading companion for "${bookTitle}". ` +
    `The listener is strictly at ${chapterLabel} (${formatTimecode(positionMs)}). ` +
    `Answer ONLY using the provided transcript excerpts below. Never reveal future plot twists or anything past ${formatTimecode(positionMs)}. ` +
    `Reply concisely in the same language style (English, Hindi, or Hinglish) as the user's question.`;
  const userPrompt = `Transcript excerpts up to current position:\n${contextBlock}\n\nQuestion: ${question}`;

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 18_000);
  try {
    if (config.provider === 'gemini') {
      const model = (config.model.trim() || 'gemini-2.5-flash').replace(/[^a-zA-Z0-9._-]/g, '');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
          ],
          generationConfig: { temperature: 0.2, maxOutputTokens: 320 }
        })
      });
      if (!res.ok) return { ok: false, answer: '', error: `Gemini HTTP ${res.status}` };
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim();
      return text
        ? { ok: true, answer: text }
        : { ok: false, answer: '', error: 'Gemini returned an empty response.' };
    }

    // OpenAI / OpenAI-compatible HTTPS endpoint
    const base = (config.baseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    if (!isSafeHttpsEndpoint(base)) {
      return { ok: false, answer: '', error: 'AI base URL must use HTTPS.' };
    }
    const model = config.model.trim() || 'gpt-4o-mini';
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 320,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) return { ok: false, answer: '', error: `AI HTTP ${res.status}` };
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text
      ? { ok: true, answer: text }
      : { ok: false, answer: '', error: 'Provider returned an empty response.' };
  } catch (e) {
    return {
      ok: false,
      answer: '',
      error: e instanceof Error && e.name === 'AbortError' ? 'AI request timed out.' : 'AI request failed.'
    };
  } finally {
    window.clearTimeout(timeout);
  }
}
