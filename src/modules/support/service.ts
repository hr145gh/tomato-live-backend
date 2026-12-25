import { AppError } from '../../lib/errors.js';
import { askWithTools } from '../../lib/llm.js';
import type { FunctionDeclaration } from '@google/genai';
import { config } from '../../config.js';
import { classifyDelay } from './delay.js';
import { fallbackAnswer, type ExecuteSupportTool } from './fallback.js';
import { answerGivesEta, hasUngroundedStatus, isEtaUnavailableStatus } from './grounding.js';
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

const systemPrompt = 'Answer only from tool results. If data is missing, say so. Never state a status, time, or reason that a tool did not return. Do not give an ETA when the current status is PLACED, DELIVERED, or CANCELLED. Always call get_order_status first, and use exactly the order id you were given. Keep answers to two or three sentences.';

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
    return { answer: 'You have no orders yet.', order_id: null, sources: [], delay_reason: 'NONE', answered_by: 'fallback' as const };
  if (!orderId) throw new AppError('VALIDATION_ERROR', 'order_id is required for admin support requests', 400);
  await getSupportOrder(orderId, actor);

  const sources = new Set<ToolName>();
  const modelSources = new Set<ToolName>();
  const runTool = async (name: string, args: Record<string, unknown>, fromModel = false) => {
    if (!isToolName(name)) throw new AppError('INVALID_TOOL', 'Unknown support tool', 400);
    if (args.order_id !== orderId)
      throw new AppError('INVALID_TOOL_ORDER', 'Support tools may only access the requested order', 400);
    sources.add(name);
    if (fromModel) modelSources.add(name);
    if (name === 'get_order_status') return getStatusTool(orderId, actor);
    if (name === 'get_order_timeline') return getTimelineTool(orderId, actor);
    return getEtaTool(orderId, actor);
  };

  const executeTool: ExecuteSupportTool = (name, args) => runTool(name, args);
  const executeModelTool: ExecuteSupportTool = (name, args) => runTool(name, args, true);
  let answer = '';
  let modelError: unknown;
  try {
    answer = await askWithTools(`The customer is asking about order ${orderId}.\n${question}`, systemPrompt, tools, executeModelTool);
    if (modelSources.size === 0) throw new Error('LLM answered without calling a tool');
  } catch (error) {
    modelError = error;
  }

  const statusData = await getStatusTool(orderId, actor);
  sources.add('get_order_status');
  const events = await getTimelineTool(orderId, actor);
  sources.add('get_order_timeline');
  const groundedStatuses = [statusData.status];
  for (const event of events) {
    if (event.from_status) groundedStatuses.push(event.from_status);
    if (event.to_status) groundedStatuses.push(event.to_status);
  }
  if (!modelError && hasUngroundedStatus(answer, groundedStatuses))
    modelError = new Error('LLM returned an order status not present in tool data');
  if (!modelError && isEtaUnavailableStatus(statusData.status) && answerGivesEta(answer))
    modelError = new Error('LLM returned an ETA for a status where ETA is unavailable');

  let answered_by: 'model' | 'fallback' = 'model';
  if (modelError) {
    const message = modelError instanceof Error ? modelError.message : 'Unknown model error';
    const safeMessage = config.LLM_API_KEY
      ? message.replaceAll(config.LLM_API_KEY, '[redacted]')
      : message;
    console.error('Support model failed, using fallback:', safeMessage);
    answer = await fallbackAnswer(question, orderId, executeTool);
    answered_by = 'fallback';
  }
  return {
    answer,
    order_id: orderId,
    sources: [...sources],
    delay_reason: classifyDelay(events),
    answered_by,
  };
}
