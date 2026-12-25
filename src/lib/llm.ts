import { FunctionCallingConfigMode, GoogleGenAI, type Content, type FunctionDeclaration } from '@google/genai';
import { config, LLM_MODEL } from '../config.js';

type ToolCall = { id?: string; name: string; args: Record<string, unknown> };
type ToolExecutor = (name: string, args: Record<string, unknown>) => Promise<unknown>;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('LLM request timed out')), timeoutMs);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export async function askWithTools(
  question: string,
  systemPrompt: string,
  tools: FunctionDeclaration[],
  executeTool: ToolExecutor,
): Promise<string> {
  if (!config.LLM_API_KEY) throw new Error('LLM_API_KEY is not configured');
  const client = new GoogleGenAI({ apiKey: config.LLM_API_KEY });
  const contents: Content[] = [{ role: 'user', parts: [{ text: question }] }];
  const deadline = Date.now() + 20_000;
  for (let round = 0; round < 4; round += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new Error('LLM request timed out');
    const response = await withTimeout(client.models.generateContent({
      model: LLM_MODEL,
      contents,
      config: {
        systemInstruction: systemPrompt,
        tools: [{ functionDeclarations: tools }],
        // Requiring status first gives every answer an order-grounded starting point.
        toolConfig: {
          functionCallingConfig: {
            mode: round === 0 ? FunctionCallingConfigMode.ANY : FunctionCallingConfigMode.AUTO,
            ...(round === 0 ? { allowedFunctionNames: ['get_order_status'] } : {}),
          },
        },
      },
    }), remainingMs);
    const calls = response.functionCalls as ToolCall[] | undefined;
    if (!calls?.length) {
      if (typeof response.text === 'string' && response.text.trim()) return response.text.trim();
      throw new Error('LLM returned no answer');
    }
    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) contents.push(modelContent);
    const parts = await withTimeout(Promise.all(calls.map(async (call) => ({
      functionResponse: {
        name: call.name,
        id: call.id,
        response: { result: await executeTool(call.name, call.args ?? {}) },
      },
    }))), Math.max(1, deadline - Date.now()));
    contents.push({ role: 'user', parts });
  }
  throw new Error('LLM exceeded four tool-call rounds');
}
