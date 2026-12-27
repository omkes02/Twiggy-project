import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";

export type LlmProviderName = "google" | "groq" | "openrouter" | "openai";

export interface ConfiguredModel {
  provider: LlmProviderName;
  modelId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: any;
}

/**
 * Selects the configured LLM provider via env vars.
 * Supports Gemini (default), Groq, OpenRouter, and OpenAI.
 */
export function getConfiguredModel(): ConfiguredModel {
  const rawProvider = (process.env.LLM_PROVIDER ?? "google").toLowerCase();

  if (rawProvider === "groq") {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error("GROQ_API_KEY is missing.");
    const modelId = process.env.LLM_MODEL ?? "llama-3.3-70b-versatile";
    const groq = createOpenAI({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey,
    });
    return { provider: "groq", modelId, model: groq.chat(modelId) };
  }

  if (rawProvider === "openrouter") {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) throw new Error("OPENROUTER_API_KEY is missing.");
    const modelId = process.env.LLM_MODEL ?? "google/gemini-2.5-flash";
    const openrouter = createOpenAI({
      baseURL: "https://openrouter.ai/api/v1",
      apiKey,
    });
    return { provider: "openrouter", modelId, model: openrouter.chat(modelId) };
  }

  if (rawProvider === "openai") {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("OPENAI_API_KEY is missing.");
    const modelId = process.env.LLM_MODEL ?? "gpt-4o-mini";
    const openai = createOpenAI({ apiKey });
    return { provider: "openai", modelId, model: openai(modelId) };
  }

  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY is missing.");
  const modelId = process.env.LLM_MODEL ?? "gemini-3.5-flash-lite";
  const google = createGoogleGenerativeAI({ apiKey });
  return { provider: "google", modelId, model: google(modelId) };
}

export function isLlmConfigured(): boolean {
  const rawProvider = (process.env.LLM_PROVIDER ?? "google").toLowerCase();
  if (rawProvider === "groq") return Boolean(process.env.GROQ_API_KEY);
  if (rawProvider === "openrouter") return Boolean(process.env.OPENROUTER_API_KEY);
  if (rawProvider === "openai") return Boolean(process.env.OPENAI_API_KEY);
  return Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
}
