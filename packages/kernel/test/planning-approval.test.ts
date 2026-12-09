import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { type AgentInfo, type Attachment, type ProposedTask, type WsServerEvent } from '@agent-office/shared';
import { initDatabase } from '../src/db/database.js';
import { KernelRepository } from '../src/db/repository.js';
import { Orchestrator, type OrchestratorDeps } from '../src/supervisor/orchestrator.js';

const task: ProposedTask = {
  id: 'implementation', agentId: 'worker', title: '实现设置页',
  executionSpec: '仅在 settings.ts 中实现设置表单', targetFiles: ['settings.ts'],
};
const worker = { id: 'worker', name: 'worker', displayName: 'Worker', kind: 'cli', installed: true } as AgentInfo;
const supervisor = { ...worker, id: 'claude', name: 'claude', executablePath: '/planner-test-fixture' };

type DispatchCall = [string, ProposedTask[], string | undefined, unknown, { attachments?: Attachment[]; runId?: string; lockedAgentIds?: Record<string, string>; disablePrerequisites?: boolean }?];
function fixture(t: TestContext, requirePlanApproval: boolean) {
  const db = initDatabase(':memory:');
  t.after(() => db.close());
  const repo = new KernelRepository(db);
  const session = repo.createSession({ requirePlanApproval }, '/planning-test-fixture', 'claude');
  const events: WsServerEvent[] = [];
  const calls: DispatchCall[] = [];
  const orchestrator = new Orchestrator({
    repo,
    scanner: { getCachedCliStore: () => ({}), setAgentRuntimeOverlay: () => {} },
    uploadManager: { formatAttachmentsForCli: () => '' },
    broadcast: (event: WsServerEvent) => events.push(event),
    getSupervisorMcpConfigPath: () => undefined,
  } as unknown as OrchestratorDeps);
  Object.assign(orchestrator, {
    getAgents: () => [supervisor, worker],
    matchAndLoadSkill: async () => null,
    listPrerequisiteSkills: () => [],
    buildSessionMemoryBlock: () => '',
    tryDirectSupervisorReply: async () => '普通聊天回复',
    tryRunCliPlanner: async () => '不是有效的任务图 JSON',
    buildRepoMapContextBlock: async () => '',
    dispatchWorker: async () => { throw new Error('不应走 @ 直接派发'); },
    dispatchProposedTasks: async (...args: DispatchCall) => { calls.push(args); },
  });
  const addAttachment = (id: string) => repo.saveAttachment({
    id, sessionId: session.id, kind: 'document', filename: `${id}.md`,
    originalName: `${id}.md`, mimeType: 'text/markdown', size: 30,
    localPath: `/planning-test-fixture/${id}.md`, url: `/files/${id}`, createdAt: Date.now(),
  });
  const addPlan = () => orchestrator.proposeExecutionPlan({
    sessionId: session.id, planMarkdown: '## 设置页', proposedTasks: [task],
  });
  const messages = () => repo.listMessagesBySession(session.id);
  const planMessages = () => messages().filter((m) => m.planPayload);
  return { orchestrator, repo, session, events, calls, addPlan, addAttachment, planMessages, messages };
}

async function settleUntil(predicate: () => boolean) {
  for (let i = 0; i < 250; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(predicate(), '异步编排应完成并产生预期结果');
}

test('仅规划覆盖自动审批和点名直通，验证任务依赖实现任务', async (t) => {
  const { orchestrator, session, planMessages, events, calls } = fixture(t, false);
  const message = await orchestrator.handleUserMessage(session.id, {
    content: '@worker 只做方案，不要执行：实现 src/settings.ts', thinkingMode: 'low',
  });
  await settleUntil(() => planMessages().length > 0 || events.some((e) => e.type === 'ERROR'));
  assert.equal(planMessages()[0]?.type, 'PLAN_APPROVAL_CARD');
  const payload = planMessages()[0]?.planPayload;
  assert.equal(payload?.status, 'PENDING');
  assert.equal(payload?.originMessageId, message.id);
  assert.deepEqual(payload?.attachmentIds, []);
  assert.deepEqual(payload?.proposedTasks.map((item) => [item.role, item.dependsOn]), [
    ['implement', []], ['verify', ['task_1']],
  ]);
  assert.deepEqual(calls, []);
});

test('文字确认仅派发唯一待确认方案并保留原始目标与附件', async (t) => {
  const { orchestrator, session, addAttachment, planMessages, calls, events } = fixture(t, false);
  const original = addAttachment('original');
  const latest = addAttachment('latest');
  const content = '只做方案，不要执行：实现附件中的设置页';
  // 从真实模型边界返回可执行任务图；测试不依赖任何已登录终端。
  Object.assign(orchestrator, {
    tryRunCliPlanner: async () => JSON.stringify({ planMarkdown: '## 附件中的设置页', proposedTasks: [
      { ...task, dependsOn: [], role: 'implement', acceptanceCriteria: ['设置页可加载'], writeScope: ['settings.ts'] },
    ] }),
  });
  await orchestrator.handleUserMessage(session.id, { content, attachmentIds: [original.id], thinkingMode: 'high' });
  await settleUntil(() => planMessages().length > 0 || events.some((e) => e.type === 'ERROR'));
  const payload = planMessages()[0]?.planPayload;
  assert.ok(payload);
  assert.ok(payload.originalGoal?.includes('实现附件中的设置页'));
  // 一条后续消息使用其他附件，并且不能把已存方案的原始输入改掉。
  await orchestrator.handleUserMessage(session.id, { content: '另一个目标', attachmentIds: [latest.id], thinkingMode: 'low' });
  await settleUntil(() => planMessages().length === 2 || events.some((e) => e.type === 'ERROR'));
  // 本回合自动派发其自己的方案；确认动作不应发送其附件。
  calls.length = 0;
  await orchestrator.handleUserMessage(session.id, { content: '开始执行方案' });
  await settleUntil(() => calls.length > 0 || events.some((e) => e.type === 'ERROR'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.[2], payload.originalGoal);
  assert.deepEqual(calls[0]?.[4]?.attachments?.map((attachment) => attachment.id), ['original']);
  assert.equal(planMessages()[0]?.planPayload?.status, 'APPROVED');
});

test('文字确认不使用歧义方案，非精确确认不会批准', async (t) => {
  const { orchestrator, session, addPlan, events, messages, calls, planMessages } = fixture(t, true);
  await addPlan();
  await orchestrator.handleUserMessage(session.id, { content: '请解释“确认执行”是什么意思', thinkingMode: 'low' });
  await settleUntil(() => messages().some((message) => message.content === '普通聊天回复'));
  assert.equal(planMessages()[0]?.planPayload?.status, 'PENDING');
  await addPlan();
  await orchestrator.handleUserMessage(session.id, { content: '确认执行' });
  await settleUntil(() => events.some((event) => event.type === 'ERROR'));
  assert.ok(events.some((event) => event.type === 'ERROR' && /多个|不唯一/.test(event.message)));
  assert.equal(planMessages().filter((message) => message.planPayload?.status === 'PENDING').length, 2);
  assert.deepEqual(calls, []);
});

test('按钮审批不能根据跨会话的 messageId 执行待确认方案', async (t) => {
  const { orchestrator, repo, addPlan, calls, planMessages } = fixture(t, true);
  const plan = await addPlan();
  const otherSession = repo.createSession({}, '/planning-test-fixture', 'claude');
  await assert.rejects(orchestrator.approvePlan(otherSession.id, {
    planId: plan.planId, messageId: planMessages()[0]?.id,
  }), /not found|不匹配/);
  assert.equal(planMessages()[0]?.planPayload?.status, 'PENDING');
  assert.deepEqual(calls, []);
});

test('复杂任务的无效模型 JSON 不能自动派发，并解释失败来源', async (t) => {
  const { orchestrator, session, planMessages, messages, calls, events } = fixture(t, false);
  await orchestrator.handleUserMessage(session.id, { content: '重构管理后台设置页并拆出独立验证', thinkingMode: 'high' });
  await settleUntil(() => planMessages().length > 0 || events.some((e) => e.type === 'ERROR'));
  assert.deepEqual(calls, []);
  assert.ok(messages().some((message) => /CLI.*JSON|JSON.*CLI/.test(message.content)));
  assert.equal(planMessages()[0]?.planPayload?.proposedTasks.length, 0);
});

const validTask = {
  ...task, dependsOn: [], role: 'implement', acceptanceCriteria: ['设置页可加载'], writeScope: ['settings.ts'],
};

test('取消后不能批准，修订后继续沿用旧方案的来源', async (t) => {
  const { orchestrator, session, addAttachment, calls, planMessages, events } = fixture(t, true);
  const original = addAttachment('original');
  const content = '重构原始设置页';
  const prompts: string[] = [];
  Object.assign(orchestrator, {
    tryRunCliPlanner: async (_agent: AgentInfo, prompt: string) => {
      prompts.push(prompt);
      return JSON.stringify({ planMarkdown: '## 原始设置页', proposedTasks: [validTask] });
    },
  });
  const origin = await orchestrator.handleUserMessage(session.id, { content, attachmentIds: [original.id], thinkingMode: 'high' });
  await settleUntil(() => planMessages().length === 1 || events.some((e) => e.type === 'ERROR'));
  const before = planMessages()[0];
  assert.ok(before?.planPayload);
  await orchestrator.revisePlan(session.id, { planId: before.planPayload.planId, messageId: before.id, feedback: '保留旧样式' });
  const revised = planMessages().at(-1);
  assert.ok(revised?.planPayload);
  assert.equal(revised.planPayload.originMessageId, origin.id);
  assert.equal(revised.planPayload.originalGoal, content);
  assert.deepEqual(revised.planPayload.attachmentIds, ['original']);
  assert.match(prompts.at(-1) ?? '', /保留旧样式/);
  await assert.rejects(orchestrator.approvePlan(session.id, { planId: before.planPayload.planId }), /已被修订/);
  await orchestrator.cancelPlan(session.id, { planId: revised.planPayload.planId });
  await assert.rejects(orchestrator.approvePlan(session.id, { planId: revised.planPayload.planId }), /已取消/);
  assert.deepEqual(calls, []);
});

test('严格模型图不能丢弃含坏依赖的任务后继续派发', async (t) => {
  const { orchestrator, session, planMessages, calls, events } = fixture(t, false);
  Object.assign(orchestrator, {
    tryRunCliPlanner: async () => JSON.stringify({ planMarkdown: '## 模型方案', proposedTasks: [
      validTask, { ...validTask, id: 'check', role: 'verify', targetFiles: [], writeScope: [], dependsOn: ['missing'] },
    ] }),
  });
  await orchestrator.handleUserMessage(session.id, { content: '重构设置页面并完成核验', thinkingMode: 'high' });
  await settleUntil(() => planMessages().length > 0 || events.some((e) => e.type === 'ERROR'));
  assert.match(planMessages()[0]?.planPayload?.planningDiagnostics?.join('；') ?? '', /不存在的任务/);
  assert.deepEqual(calls, []);
});

test('显式规划采用常用自然语言变体，不启动工作线程', async (t) => {
  const { orchestrator, session, planMessages, calls, events } = fixture(t, false);
  await orchestrator.handleUserMessage(session.id, { content: '请只给出一个方案：怎么改设置页？', thinkingMode: 'low' });
  await settleUntil(() => planMessages().length > 0 || events.some((e) => e.type === 'ERROR' || (e.type === 'MESSAGE_UPDATED' && e.message.content === '普通聊天回复')));
  assert.equal(planMessages()[0]?.planPayload?.status, 'PENDING');
  assert.deepEqual(calls, []);
});


test('审批使用与计划绑定的 run ID，只有显式改派的成员才锁定', async (t) => {
  const { orchestrator, session, calls } = fixture(t, true);
  const secondTask = { ...task, id: 'second', title: '实现第二个表单' };
  const plan = await orchestrator.proposeExecutionPlan({
    sessionId: session.id, planMarkdown: '## 设置页', proposedTasks: [task, secondTask],
    disablePrerequisites: true,
  });
  await orchestrator.approvePlan(session.id, { planId: plan.planId, editedTasks: [task, { ...secondTask, agentId: 'claude' }] });
  await orchestrator.approvePlan(session.id, { planId: plan.planId });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.[4]?.runId, `run_${plan.planId}`);
  assert.equal(calls[0]?.[4]?.disablePrerequisites, true);
  assert.deepEqual(calls[0]?.[4]?.lockedAgentIds, { second: 'claude' });
});

test('UI 给出 targetAgentId 时，点名后的 /plan 仍先规划且不刷新后台摘要', async (t) => {
  const { orchestrator, session, planMessages, calls, events } = fixture(t, false);
  let refreshed = false;
  Object.assign(orchestrator, { maybeRefreshSessionRollingSummary: async () => { refreshed = true; } });
  await orchestrator.handleUserMessage(session.id, { content: '@worker /plan 实现设置页', targetAgentId: 'worker', thinkingMode: 'low' });
  await settleUntil(() => planMessages().length > 0 || calls.length > 0 || events.some((e) => e.type === 'ERROR'));
  assert.equal(planMessages()[0]?.planPayload?.status, 'PENDING', JSON.stringify({ calls, events }));
  assert.equal(planMessages()[0]?.planPayload?.originalGoal, '实现设置页');
  assert.equal(refreshed, false);
  assert.deepEqual(calls, []);
});
