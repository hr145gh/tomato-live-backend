import { AppError } from '../../lib/errors.js';
import { askWithTools } from '../../lib/llm.js';
import type { FunctionDeclaration } from '@google/genai';
import { classifyDelay } from './delay.js';
import { fallbackAnswer, type ExecuteSupportTool } from './fallback.js';
import {
  getEtaTool,
  getLatestCustomerOrder,
  getStatusTool,
  getSupportOrder,
  getTimelineTool,
  type SupportActor,
} from './repository.js';

const toolNames = ['get_order_status', 'get_order_timeline', 'get_rider_eta'] as const;
type ToolName = (typeof toolNames)[number];

const tools: FunctionDeclaration[] = toolNames.map((name) => ({
  name,
  description: `Read ${name === 'get_order_status' ? 'the current order and payment status' : name === 'get_order_timeline' ? 'the order event timeline' : 'the current rider ETA'} for the requested order.`,
  parametersJsonSchema: {
    type: 'object',
    properties: { order_id: { type: 'string', description: 'The order being discussed.' } },
    required: ['order_id'],
  },
}));

const systemPrompt = 'Answer only from tool results. If data is missing, say so. Never state a status, time, or reason that a tool did not return. Keep answers to two or three sentences.';

function isToolName(name: string): name is ToolName {
  return toolNames.some((toolName) => toolName === name);
}

export async function askSupport(
  question: string,
  requestedOrderId: string | undefined,
  actor: SupportActor,
) {
  const orderId = requestedOrderId ?? (actor.role === 'customer' ? await getLatestCustomerOrder(actor.id) : null);
  if (!orderId && actor.role === 'customer')
    return { answer: 'You have no orders yet.', order_id: null, sources: [], delay_reason: 'NONE' };
  if (!orderId) throw new AppError('VALIDATION_ERROR', 'order_id is required for admin support requests', 400);
  await getSupportOrder(orderId, actor);

  const sources = new Set<ToolName>();
  const executeTool: ExecuteSupportTool = async (name, args) => {
    if (!isToolName(name)) throw new AppError('INVALID_TOOL', 'Unknown support tool', 400);
    if (args.order_id !== orderId)
      throw new AppError('INVALID_TOOL_ORDER', 'Support tools may only access the requested order', 400);
    sources.add(name);
    if (name === 'get_order_status') return getStatusTool(orderId, actor);
    if (name === 'get_order_timeline') return getTimelineTool(orderId, actor);
    return getEtaTool(orderId, actor);
  };

  let answer: string;
  try {
    answer = await askWithTools(question, systemPrompt, tools, executeTool);
    if (!sources.has('get_order_status')) throw new Error('LLM did not check order status');
  } catch {
    answer = await fallbackAnswer(question, orderId, executeTool);
  }
  const events = await getTimelineTool(orderId, actor);
  sources.add('get_order_timeline');
  return {
    answer,
    order_id: orderId,
    sources: [...sources],
    delay_reason: classifyDelay(events),
  };
}
