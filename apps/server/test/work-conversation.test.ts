import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { joinByInvitation, ORIGIN } from "./harness";
import { ask, begin, calculator, choose, progress, say, tool, workConversation } from "./work-conversation";

setDefaultTimeout(30_000);
let f: Awaited<ReturnType<typeof workConversation>>;
beforeEach(async () => {
  f = await workConversation(ORIGIN);
});
afterEach(async () => {
  await f?.t.close();
});

const choices = () => choose("Capa", "Qual cor?", ["Azul", "Verde"]);
const pick = (id: string) => f.api(`/choices/${id}/answer`, { json: { picks: [1] } });
const block = (id: string) => f.api(`/artifacts/${id}/reply`, { json: { text: "Usar R$ 100.", clientId: "price-1" } });
const quote = (id: string, replyTo: string, body: string) =>
  f.read<{ id: string }>(`/channels/${id}/messages`, { json: { body, replyTo } });
const setThreads = (replyInThreads: boolean) =>
  f.read(`/channels/${f.channelId}`, { method: "PATCH", json: { replyInThreads } });
const cards = () => f.t.db.select().from(schema.agentQuestions).where(eq(schema.agentQuestions.orgId, f.orgId));

async function makeCard(kind: "choices" | "block", channelId = f.dm, threadId?: string) {
  f.script(begin("A campanha"), kind === "choices" ? choices() : calculator(), say("Confira o material da campanha."));
  await f.send(channelId, channelId === f.dm ? "Prepara a campanha" : "@dev prepara a campanha", threadId);
  await f.drain();
  const report = (await f.rows(channelId)).find((m) => m.meta.workEnd);
  const work = (await f.jobs()).find((w) => w.resultMessageId === report?.id);
  const id = (report?.meta.artifacts as { id: string }[] | undefined)?.[0]?.id;
  if (!report || !work || !id) throw new Error("missing report or card");
  return { report, work, id };
}

for (const kind of ["choices", "block"] as const) {
  test(`an old ${kind} card on a main report sends its answer there, even after an upgrade`, async () => {
    const { id, work, report } = await makeCard(kind);
    await f.legacyUpdates(work, id);
    f.script(say("Seleção aplicada."));
    const send = kind === "choices" ? pick : block;
    expect((await send(id)).status).toBe(kind === "choices" ? 200 : 201);
    await f.drain();
    const rows = await f.rows(f.dm);
    expect(rows.filter((m) => m.meta.choiceReply || m.meta.blockReply)).toHaveLength(1);
    expect(rows.find((m) => m.body === "Seleção aplicada.")?.threadId).toBeNull();
    expect(rows.find((m) => m.id === report.id)?.meta).toEqual(report.meta);
    expect(rows.filter((m) => m.threadId)).toHaveLength(0);
    expect(await f.threadRoots(f.dm)).toHaveLength(0);
    expect((await send(id)).status).toBe(kind === "choices" ? 409 : 201);
    await f.drain();
  });

  test(`an explicit DM thread keeps progress, the ${kind} card and the subsequent agent turn together`, async () => {
    f.script(say("Vamos lá."));
    const root = await f.send(f.dm, "Vamos lançar um produto");
    await f.drain();
    const { id, work, report } = await makeCard(kind, f.dm, root.id);
    expect(work).toMatchObject({ homeThreadId: root.id, ownThread: false });
    expect(report.threadId).toBe(root.id);
    f.script(say("Opção salva."));
    expect((await (kind === "choices" ? pick : block)(id)).ok).toBe(true);
    await f.drain();
    const rows = await f.rows(f.dm);
    expect(rows.find((m) => m.body === "Opção salva.")?.threadId).toBe(root.id);
    expect(
      rows
        .filter((m) => m.meta.choiceReply || m.meta.blockReply || m.meta.longWork || m.meta.workEnd)
        .every((m) => m.threadId === root.id),
    ).toBe(true);
    expect(await f.threadRoots(f.dm)).toEqual([root.id]);
  });

  test(`a ${kind} reply in the channel never joins a queued run answering below another message`, async () => {
    const { id } = await makeCard(kind, f.channelId);
    await setThreads(true);
    const other = await f.send(f.channelId, "@dev revisa o roteiro");
    expect((await (kind === "choices" ? pick : block)(id)).ok).toBe(true);
    const click = (await f.rows(f.channelId)).find((m) => m.meta.choiceReply || m.meta.blockReply);
    if (!click) throw new Error("missing click");
    const runs = await f.t.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.orgId, f.orgId));
    const inThread = runs.find((r) => r.triggerMessageId === other.id);
    const inChannel = runs.find((r) => r.triggerMessageId === click.id);
    expect(inThread).toMatchObject({ replyInThread: true, pendingMessageIds: [] });
    expect(inChannel).toMatchObject({ replyInThread: false, threadRootId: click.id });
    f.script(say("Uma resposta."), say("Outra resposta."));
    await f.drain();
    const history = await f.rows(f.channelId);
    expect(history.find((m) => m.agentRunId === inChannel?.id)?.threadId).toBeNull();
    expect(history.find((m) => m.agentRunId === inThread?.id)?.threadId).toBe(other.id);
  });

  test(`a ${kind} click on a main report after a channel setting change never closes another waiting question`, async () => {
    const { id } = await makeCard(kind, f.channelId);
    f.script(begin("As legendas"), ask("Qual idioma?", ["Inglês", "Espanhol"]));
    await f.send(f.channelId, "@dev prepara as legendas");
    await f.drain();
    await setThreads(true);
    f.script(say("Anotei a escolha."));
    expect((await (kind === "choices" ? pick : block)(id)).ok).toBe(true);
    await f.drain();
    expect((await cards()).map((q) => q.status)).toEqual(["open"]);
    expect((await f.rows(f.channelId)).find((m) => m.body === "Anotei a escolha.")?.threadId).toBeNull();
    expect(await f.threadRoots(f.channelId)).toHaveLength(0);
  });
}

test("an unrelated card in a legacy updates thread stays there when its id is absent from the report", async () => {
  const { id, work, report } = await makeCard("choices");
  await f.legacyUpdates(work, id);
  await f.t.db
    .update(schema.messages)
    .set({ meta: { ...report.meta, artifacts: [] } })
    .where(eq(schema.messages.id, report.id));
  f.script(say("Verde no material."));
  expect((await pick(id)).status).toBe(200);
  await f.drain();
  const rows = await f.rows(f.dm);
  expect(rows.find((m) => m.meta.choiceReply)?.threadId).toBe(work.anchorMessageId);
  expect(rows.find((m) => m.body === "Verde no material.")?.threadId).toBe(work.anchorMessageId);
});

test("a deliberate thread stays separate even while the same agent works in the main timeline", async () => {
  const root = await f.send(f.channelId, "@dev organiza a divulgação");
  f.script(begin("A divulgação"), ask("Qual tema?", ["Tecnologia", "Cultura"]));
  await f.drain();
  f.script(begin("O vídeo"), progress("Editei a introdução."), ask("Incluo a capa?", ["Sim", "Não"]));
  await f.send(f.channelId, "@dev ajusta o vídeo", root.id);
  await f.drain();
  const all = await cards();
  const main = all.find((q) => q.threadId === null);
  const inThread = all.find((q) => q.threadId === root.id);
  if (!main || !inThread || !main.messageId) throw new Error("missing question");
  f.script(say("O tema é cultura."));
  await quote(f.channelId, main.messageId, "Cultura");
  await f.drain();
  expect((await cards()).find((q) => q.id === inThread.id)?.status).toBe("open");
  f.script(say("A capa foi incluída."));
  const answers = await Promise.all(
    ["Sim", "Não"].map((choice) => f.api(`/questions/${inThread.id}/answer`, { json: { choice } })),
  );
  expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
  await f.drain();
  const rows = await f.rows(f.channelId);
  expect(rows.filter((m) => m.meta.workEnd)).toHaveLength(2);
  expect(rows.find((m) => m.body === "O tema é cultura.")?.threadId).toBeNull();
  expect(rows.find((m) => m.body === "A capa foi incluída.")?.threadId).toBe(root.id);
  expect(rows.filter((m) => m.meta.workUpdate).map((m) => m.threadId)).toEqual([root.id]);
});

test("retrying a DM answer cannot answer a thread, but a separate send of the same words can", async () => {
  const options = ["Sim", "Não"];
  f.script(begin("O vídeo"), ask("Incluo a narração no vídeo?", options));
  const root = await f.send(f.dm, "Prepara o vídeo");
  await f.drain();
  f.script(begin("O corte"), ask("Incluo a narração no corte também?", options));
  await f.send(f.dm, "Faz um corte para o celular", root.id);
  await f.drain();
  const open = await cards();
  const main = open.find((q) => !q.threadId);
  const thread = open.find((q) => q.threadId === root.id);
  if (!main || !thread) throw new Error("expected a question in each conversation");

  const send = (clientId: string, threadId?: string) =>
    f.read<{ id: string }>(`/channels/${f.dm}/messages`, { json: { body: "Sim", clientId, threadId } });
  f.script(say("Vídeo com narração."));
  const answer = await send("video-answer");
  await f.drain();
  expect((await send("video-answer")).id).toBe(answer.id);
  await f.drain();
  expect((await cards()).find((q) => q.id === thread.id)?.status).toBe("open");
  expect((await cards()).find((q) => q.id === main.id)?.status).toBe("answered");

  f.script(say("Corte com narração."));
  const other = await send("cut-answer", root.id);
  await f.drain();
  expect(other.id).not.toBe(answer.id);
  const rows = await f.rows(f.dm);
  expect(rows.filter((m) => m.body === "Sim")).toMatchObject([
    { id: answer.id, threadId: null, meta: { answersQuestionId: main.id } },
    { id: other.id, threadId: root.id, meta: { answersQuestionId: thread.id } },
  ]);
  expect(rows.filter((m) => m.meta.workEnd)).toMatchObject([
    { body: "Vídeo com narração.", threadId: null },
    { body: "Corte com narração.", threadId: root.id },
  ]);
  expect(await f.threadRoots(f.dm)).toEqual([root.id]);
});

for (const inThread of [false, true]) {
  test(`a reply about one job can't withdraw another job's question ${inThread ? "in a thread" : "in the same DM"}`, async () => {
    f.script(say("Vamos preparar os materiais."));
    const root = await f.send(f.dm, "Vamos lançar a coleção");
    await f.drain();
    const options = ["Azul", "Verde"];
    f.script(begin("O catálogo"), ask("Qual cor para a capa?", options));
    await f.send(f.dm, "Prepara o catálogo", inThread ? root.id : undefined);
    await f.drain();
    const [other] = await cards();
    if (!other) throw new Error("missing question");
    f.script(begin("O site"), ask("Qual cor para o menu?", options));
    await f.send(f.dm, "Prepara o site");
    await f.drain();
    const site = (await f.jobs()).find((w) => w.title === "O site");
    if (!site) throw new Error("missing job");
    // The model can see a previous card in the history. Even the exact id cannot retire it from here.
    f.script(
      tool("withdraw_request", { id: other.id, reason: "O site vai usar o padrão" }),
      say("Vou conferir o menu."),
    );
    const text = await quote(f.dm, site.anchorMessageId, "Confere o menu do site antes de escolher");
    await f.t.drain();
    const rows = await f.rows(f.dm);
    expect(rows.find((m) => m.id === text.id)?.meta.replyToWorkId).toBe(site.id);
    expect((await cards()).find((q) => q.id === other.id)?.status).toBe("open");
    expect((await cards()).filter((q) => q.status === "open")).toHaveLength(2);
    expect(rows.filter((m) => m.meta.workEnd)).toHaveLength(0);
    expect(rows.find((m) => m.body === "Vou conferir o menu.")?.threadId).toBeNull();
    expect(await f.threadRoots(f.dm)).toEqual(inThread ? [root.id] : []);
    await f.drain();

    // A real change of plan on this card should still retire its own question and answer only once.
    const own = (await cards()).find((q) => q.id !== other.id);
    if (!own) throw new Error("missing menu question");
    const answered = "O menu usará a cor padrão.";
    const change = "Não precisa escolher a cor do menu, usa o padrão";
    f.coverage.set(change, answered);
    f.script(
      tool("withdraw_request", { id: own.id, reason: "O menu vai usar o padrão" }),
      say(answered),
      say(answered),
    );
    const correction = await quote(f.dm, site.anchorMessageId, change);
    await f.drain();
    const after = await f.rows(f.dm);
    expect((await cards()).find((q) => q.id === own.id)?.status).toBe("canceled");
    expect((await f.api(`/questions/${own.id}/answer`, { json: { choice: "Azul" } })).status).toBe(409);
    expect((await cards()).find((q) => q.id === other.id)?.status).toBe("open");
    const replies = after.filter((m) => m.body === answered);
    expect(replies.map((m) => m.threadId)).toEqual([null]);
    expect(replies[0]?.meta.workEnd).toMatchObject({ status: "done" });
    expect(after.find((m) => m.id === correction.id)?.meta.steeredWorkIds).toEqual([site.id]);
    const steps = await f.t.db.select().from(schema.agentRunSteps).where(eq(schema.agentRunSteps.runId, own.runId));
    expect(
      steps.filter((s) => (s.data.steeredMessageIds as string[] | undefined)?.includes(correction.id)),
    ).toHaveLength(1);
    expect(await f.threadRoots(f.dm)).toEqual(inThread ? [root.id] : []);
  });
}

for (const steerFirst of [true, false]) {
  test(`a change of plan is read once when the agent ${steerFirst ? "steers then withdraws" : "withdraws then steers"} in the same thread`, async () => {
    f.script(say("Vamos preparar o catálogo."));
    const root = await f.send(f.dm, "Lançamento");
    await f.drain();
    f.script(begin("O catálogo"), ask("Qual cor para a capa?", ["Azul", "Verde"]));
    await f.send(f.dm, "Revisa a capa", root.id);
    await f.drain();
    const [job] = await f.jobs();
    const [question] = await cards();
    if (!job || !question) throw new Error("missing request");
    const change = "Pode usar a cor padrão, sem aprovação da cor. Manda o link também.";
    const answer = "Usei a cor padrão. Veja https://example.com/catalogo";
    f.coverage.set(change, answer);
    const steer = tool("steer_work", { work_id: job.id });
    const withdraw = tool("withdraw_request", { id: question.id });
    f.script(...(steerFirst ? [steer, withdraw] : [withdraw, steer]), say(answer), say(answer));
    const correction = await f.read<{ id: string }>(`/channels/${f.dm}/messages`, {
      json: { body: change, threadId: root.id, replyTo: job.anchorMessageId },
    });
    await f.drain();
    const rows = await f.rows(f.dm);
    expect(await cards()).toMatchObject([{ id: question.id, status: "canceled" }]);
    expect(rows.find((m) => m.id === correction.id)?.meta.steeredWorkIds).toEqual([job.id]);
    const steps = await f.t.db
      .select()
      .from(schema.agentRunSteps)
      .where(eq(schema.agentRunSteps.runId, question.runId));
    expect(
      steps.filter((s) => (s.data.steeredMessageIds as string[] | undefined)?.includes(correction.id)),
    ).toHaveLength(1);
    expect(rows.filter((m) => m.body === answer)).toMatchObject([
      { threadId: root.id, meta: { workEnd: { status: "done" } } },
    ]);
    expect(rows.filter((m) => !m.threadId)).toHaveLength(2);
    expect(await f.threadRoots(f.dm)).toEqual([root.id]);
  });
}

test("another member quoting the right card cannot withdraw the asker's decision in a channel", async () => {
  const member = await joinByInvitation(f.t, f.owner, f.orgId, "teammate@example.com");
  f.script(begin("A vitrine"), ask("Qual cor para o fundo?", ["Azul", "Verde"]));
  await f.send(f.channelId, "@dev prepara a vitrine");
  await f.drain();
  const [job] = await f.jobs();
  const [question] = await cards();
  if (!job || !question) throw new Error("missing request");
  f.script(tool("withdraw_request", { id: question.id }), say("A decisão de cor continua aberta."));
  const path = `/api/app/organizations/${f.orgId}/channels/${f.channelId}/messages`;
  const sent = await member(path, {
    json: { body: "@dev não precisa escolher, usa o padrão", replyTo: job.anchorMessageId },
  });
  expect(sent.status).toBe(201);
  const message = (await sent.json()) as { id: string };
  await f.drain();
  const rows = await f.rows(f.channelId);
  expect(rows.find((m) => m.id === message.id)?.meta.replyToWorkId).toBe(job.id);
  expect(rows.filter((m) => m.meta.workEnd)).toHaveLength(0);
  expect(rows.find((m) => m.body === "A decisão de cor continua aberta.")?.threadId).toBeNull();
  expect(await cards()).toMatchObject([{ id: question.id, status: "open" }]);
  expect(await f.jobs()).toMatchObject([{ id: job.id, status: "live" }]);
});

for (const complete of [true, false]) {
  test(`a correction in a deliberate thread gets ${complete ? "no extra" : "one missing"} answer in that thread`, async () => {
    f.script(say("Vamos preparar o material."));
    const root = await f.send(f.dm, "Vamos lançar a coleção");
    await f.drain();
    const main = (await f.rows(f.dm)).filter((m) => !m.threadId).map((m) => m.id);
    const release = Promise.withResolvers<void>();
    const draft = "A versão antiga está pronta.";
    const correction = "Troca a capa e manda o endereço de leitura";
    const address = "Para ler, acesse https://example.com/catalogo";
    const full = `Capa trocada. ${address}`;
    const report = complete ? full : "Troquei a capa.";
    f.coverage.set(correction, full);
    f.script(begin("O catálogo"), { ...say(draft), hold: release.promise });
    await f.send(f.dm, "Revisa o catálogo", root.id);
    const running = f.t.drain();
    let sentId: string;
    try {
      for (let i = 0; i < 300 && f.remaining() > 0; i++) await Bun.sleep(20);
      expect(f.remaining()).toBe(0);
      const [work] = await f.jobs();
      if (!work) throw new Error("missing job");
      f.script(tool("steer_work", { work_id: work.id }), say("Vou ajustar o catálogo."));
      const sent = await f.read<{ id: string }>(`/channels/${f.dm}/messages`, {
        json: { threadId: root.id, replyTo: work.anchorMessageId, body: correction },
      });
      sentId = sent.id;
      await f.drain();
      expect((await f.rows(f.dm)).find((m) => m.id === sentId)?.meta.steeredWorkIds).toEqual([work.id]);
      f.script(say(report));
      if (!complete) f.script(say(address));
    } finally {
      release.resolve();
      await running;
    }
    await f.drain();
    const rows = await f.rows(f.dm);
    expect(rows.filter((m) => !m.threadId).map((m) => m.id)).toEqual(main);
    expect(await f.threadRoots(f.dm)).toEqual([root.id]);
    expect(rows.some((m) => m.body === draft)).toBe(false);
    expect(rows.filter((m) => m.meta.workEnd)).toMatchObject([{ body: report, threadId: root.id }]);
    const followUps = rows.filter((m) => (m.meta.notice as { kind?: string })?.kind === "work_follow_up");
    expect(followUps).toHaveLength(complete ? 0 : 1);
    if (!complete) expect(followUps[0]?.meta.notice).toMatchObject({ refs: { asks: sentId } });
    expect(rows.filter((m) => m.body === address || m.body === full)).toHaveLength(1);
  });
}

test("a work draft survives a silent continuation with one copy of its file", async () => {
  const draft = "Aqui está o simulador. Vou verificar mais uma vez.";
  f.drafts.add(draft);
  f.script(begin("O lançamento"), calculator(), say(draft), say(""));
  await f.send(f.dm, "Faz um simulador de preço");
  await f.drain();
  const rows = await f.rows(f.dm);
  expect(rows.filter((m) => m.body === draft)).toHaveLength(1);
  expect(rows.find((m) => m.body === draft)?.meta.workEnd).toBeDefined();
  expect(rows.filter((m) => m.meta.artifacts)).toHaveLength(1);
  expect(await f.threadRoots(f.dm)).toHaveLength(0);
});

test("replying to a completed channel report without a mention reaches its agent in place", async () => {
  f.script(begin("O roteiro"), say("Revisei as duas primeiras cenas."));
  await f.send(f.channelId, "@dev revisa o roteiro");
  await f.drain();
  const result = (await f.rows(f.channelId)).find((m) => m.meta.workEnd);
  if (!result) throw new Error("missing result");
  await setThreads(true);
  f.script(say("A terceira cena também foi revisada."));
  const more = await quote(f.channelId, result.id, "Revisa a terceira cena também");
  await f.drain();
  const rows = await f.rows(f.channelId);
  expect(rows.find((m) => m.id === more.id)?.meta.forWork).toBe(true);
  expect(rows.filter((m) => m.body === "A terceira cena também foi revisada.").map((m) => m.threadId)).toEqual([null]);
  expect(await f.threadRoots(f.channelId)).toHaveLength(0);
});

test("a reply to the preview before a question addresses that job without deciding either open question", async () => {
  const options = ["Natural", "Animado"];
  const intro = "Segue o roteiro de abertura.";
  f.script(
    begin("A narração"),
    progress("Revisei o roteiro."),
    tool("create_artifact", { kind: "document", title: "Roteiro", markdown: "# Abertura" }),
    { ...ask("Qual tom prefere para a narração?", options), chunks: [intro] },
  );
  await f.send(f.channelId, "@dev prepara a narração");
  await f.drain();
  const [job] = await f.jobs();
  const preview = (await f.rows(f.channelId)).find((m) => m.body === intro);
  if (!job || !preview?.agentRunId) throw new Error("missing preview");
  expect(preview.meta.artifacts).toHaveLength(1);
  expect(preview.threadId).toBeNull();
  expect(preview.meta.workEnd).toBeUndefined();

  f.script(begin("A chamada"), ask("Qual tom prefere para a chamada?", options));
  await f.send(f.channelId, "@dev prepara a chamada também");
  await f.drain();
  await setThreads(true);
  const note = await quote(f.channelId, preview.id, "Mantém o nome da campanha");
  const posted = (await f.rows(f.channelId)).find((m) => m.id === note.id);
  expect(posted?.meta.replyToWorkId).toBe(job.id);
  expect(posted?.meta.answersQuestionId).toBeUndefined();
  f.script(say("Vou manter o nome."));
  await f.drain();
  expect((await cards()).map((q) => q.status)).toEqual(["open", "open"]);
  expect(await f.threadRoots(f.channelId)).toEqual([]);

  // A historical preview is still readable here. It cannot target the job in its new conversation.
  expect((await f.api(`/runs/${preview.agentRunId}/work-thread`, { json: { inThread: true } })).ok).toBe(true);
  const later = await quote(f.channelId, preview.id, "Me passa o título");
  const rows = await f.rows(f.channelId);
  expect(rows.find((m) => m.id === later.id)?.meta.replyToWorkId).toBeUndefined();
  expect(rows.find((m) => m.id === preview.id)?.threadId).toBeNull();
  expect(rows.filter((m) => m.meta.artifacts)).toHaveLength(1);
});

test("a new DM request never answers the only waiting job, but a typed option can", async () => {
  f.script(begin("A capa"), ask("Qual é o formato?", ["Vertical", "Horizontal"]));
  await f.send(f.dm, "Prepara a capa do vídeo");
  await f.drain();
  const [question] = await cards();
  if (!question) throw new Error("missing question");

  f.script(begin("As legendas"), say("Legendas prontas."));
  const other = await f.send(f.dm, "Em paralelo, prepara as legendas.");
  await f.drain();
  expect(await cards()).toMatchObject([{ id: question.id, status: "open" }]);
  const reports = (await f.rows(f.dm)).filter((m) => m.meta.workEnd);
  expect(reports).toHaveLength(1);
  expect(reports[0]?.meta.replyTo).toMatchObject({ messageId: other.id });
  expect((await f.jobs()).filter((w) => w.status === "live").map((w) => w.title)).toEqual(["A capa"]);

  f.script(say("Capa pronta em formato vertical."));
  const answer = await f.send(f.dm, "vertical");
  await f.drain();
  expect(await cards()).toMatchObject([{ id: question.id, status: "answered", answer: "vertical" }]);
  expect((await f.rows(f.dm)).find((m) => m.id === answer.id)?.meta.answersQuestionId).toBe(question.id);
  expect((await f.jobs()).filter((w) => w.status === "done")).toHaveLength(2);
  expect(await f.threadRoots(f.dm)).toHaveLength(0);
});

test("the same option on two jobs waits for a target, including a reply to a specific progress card", async () => {
  const same = ["Incluir", "Remover"];
  f.script(begin("O anúncio"), ask("Incluo o título no anúncio?", same));
  await f.send(f.dm, "Prepara o anúncio");
  await f.drain();
  const [ad] = await f.jobs();
  const [title] = await cards();
  if (!ad || !title) throw new Error("missing job");
  f.script(begin("O roteiro"), ask("Incluo música no roteiro?", same));
  await f.send(f.dm, "Escreve o roteiro");
  await f.drain();
  f.script(say("Você se refere ao título ou à música?"));
  await f.send(f.dm, "Incluir");
  await f.drain();
  expect((await cards()).filter((q) => q.status === "open")).toHaveLength(2);
  f.script(say("Incluí o título no anúncio."));
  const selected = await quote(f.dm, ad.anchorMessageId, "incluir");
  await f.drain();
  const history = await f.rows(f.dm);
  expect(history.find((m) => m.id === selected.id)?.meta).toMatchObject({
    replyToWorkId: ad.id,
    answersQuestionId: title.id,
  });
  expect((await cards()).find((q) => q.id === title.id)).toMatchObject({ status: "answered", answer: "incluir" });
  expect((await cards()).find((q) => q.id !== title.id)?.status).toBe("open");
  expect(history.filter((m) => m.meta.workEnd)).toMatchObject([{ threadId: null, meta: { workEnd: { id: ad.id } } }]);
  expect(await f.threadRoots(f.dm)).toHaveLength(0);
});

for (const state of ["removed", "relocated", "expired"] as const) {
  test(`a ${state} background question cannot consume a typed option from the main conversation`, async () => {
    f.script(begin("O anúncio"), ask("Incluo música?", ["Incluir", "Remover"]));
    const root = await f.send(f.dm, "Prepara o anúncio");
    await f.drain();
    const [question] = await cards();
    if (!question?.messageId) throw new Error("missing card");
    if (state === "expired") {
      await f.t.db
        .update(schema.agentQuestions)
        .set({ expiresAt: new Date(0) })
        .where(eq(schema.agentQuestions.id, question.id));
    } else {
      await f.t.db
        .update(schema.messages)
        .set(state === "relocated" ? { threadId: root.id } : { deletedAt: new Date() })
        .where(eq(schema.messages.id, question.messageId));
    }
    f.script(say("O que você quer incluir?"));
    const text = await f.send(f.dm, "Incluir");
    await f.drain();
    expect((await f.rows(f.dm)).find((m) => m.id === text.id)?.meta.answersQuestionId).toBeUndefined();
    expect((await cards()).find((q) => q.id === question.id)?.answer).toBeNull();
  });
}

test("even on the same job, an option on two different questions needs a specific question", async () => {
  const options = ["Manter", "Trocar"];
  const first = ask("Como fica o título?", options);
  const second = ask("E a capa?", options);
  f.script(begin("O catálogo"), { chunks: [], toolUses: [...(first.toolUses ?? []), ...(second.toolUses ?? [])] });
  await f.send(f.dm, "Prepara o catálogo");
  await f.drain();
  const [job] = await f.jobs();
  const all = await cards();
  expect(all).toHaveLength(2);
  const title = all.find((q) => q.text === "Como fica o título?");
  if (!job || !title?.messageId) throw new Error("missing card");
  f.script(say("Você quer manter o título ou a capa?"));
  const both = await quote(f.dm, job.anchorMessageId, "Manter");
  await f.drain();
  expect((await f.rows(f.dm)).find((m) => m.id === both.id)?.meta.answersQuestionId).toBeUndefined();
  expect((await cards()).filter((q) => q.status === "open")).toHaveLength(2);
  await quote(f.dm, title.messageId, "Manter");
  await f.drain();
  expect((await cards()).find((q) => q.id === title.id)?.status).toBe("answered");
  expect((await cards()).find((q) => q.id !== title.id)?.status).toBe("open");
});

test("a free-form background question waits for its own card or a direct reply", async () => {
  f.script(begin("O roteiro"), ask("Qual é o objetivo da campanha?", []));
  await f.send(f.dm, "Escreve o roteiro.");
  await f.drain();
  const [question] = await cards();
  if (!question?.messageId) throw new Error("missing question");

  f.script(say("Tenho tempo, sim."));
  await f.send(f.dm, "Tem tempo para outra tarefa?");
  await f.drain();
  expect(await cards()).toMatchObject([{ id: question.id, status: "open" }]);

  f.script(say("O roteiro da oficina está pronto."));
  await quote(f.dm, question.messageId, "Divulgar a oficina.");
  await f.drain();
  expect(await cards()).toMatchObject([{ id: question.id, status: "answered", answer: "Divulgar a oficina." }]);
  expect((await f.rows(f.dm)).filter((m) => m.meta.workEnd)).toHaveLength(1);
  expect(await f.threadRoots(f.dm)).toHaveLength(0);
});

test("stop and continue while the old worker is still closing, without a second stop or a stale draft", async () => {
  const release = Promise.withResolvers<void>();
  const draft = "O material estava pronto antes da correção.";
  f.drafts.add(draft);
  f.script(begin("O site"), say(draft), { chunks: ["Ainda editando."], hold: release.promise });
  const request = await f.send(f.dm, "Atualiza o site.");
  const running = f.t.drain();
  let workId: string;
  let continuation: string;
  try {
    for (let i = 0; i < 300 && f.remaining() > 0; i++) await Bun.sleep(20);
    expect(f.remaining()).toBe(0);
    const [work] = await f.jobs();
    if (!work) throw new Error("missing work");
    workId = work.id;
    const [run] = await f.t.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.workId, work.id));
    if (!run) throw new Error("missing run");
    expect((await f.api(`/runs/${run.id}/cancel`, { json: {} })).status).toBe(200);
    const [stopped] = (await f.rows(f.dm)).filter((m) => m.meta.workEnd);
    if (!stopped) throw new Error("missing stop");
    expect(stopped.meta.canceled).toBeDefined();
    expect(stopped.meta.replyTo).toMatchObject({ messageId: request.id });
    f.script(say("O site corrigido está publicado."));
    const proceed = await f.read<{ runId: string }>(`/runs/${run.id}/continue`, { json: {} });
    continuation = proceed.runId;
    expect((await f.api(`/runs/${run.id}/continue`, { json: {} })).status).toBe(409);
  } finally {
    release.resolve();
    await running;
  }
  await f.drain();
  expect(await f.jobs()).toMatchObject([{ id: workId, status: "done", ownThread: false }]);
  const timeline = await f.rows(f.dm);
  expect(timeline.some((m) => m.body.includes(draft) || m.body.includes("Ainda editando."))).toBe(false);
  const ends = timeline.filter((m) => m.meta.workEnd || m.meta.canceled);
  expect(ends).toHaveLength(2);
  expect(ends[0]?.meta.canceled).toMatchObject({ continuedRunId: continuation });
  expect(ends[1]?.meta).toMatchObject({ workEnd: { id: workId, status: "done" }, replyTo: { messageId: request.id } });
  expect(await f.threadRoots(f.dm)).toHaveLength(0);
});

test("only an authorized person can resume a member's failed job and simultaneous retries produce one reply", async () => {
  const requester = await joinByInvitation(f.t, f.owner, f.orgId, "requester@example.com");
  const teammate = await joinByInvitation(f.t, f.owner, f.orgId, "teammate@example.com");
  const org = `/api/app/organizations/${f.orgId}`;
  const draft = "A primeira revisão ainda não está pronta.";
  f.drafts.add(draft);
  f.script(begin("O material da campanha"), say(draft), {
    chunks: [],
    failMidStream: { error: "model_error", retryable: false, inputTokens: null },
  });
  const sent = await requester(`${org}/channels/${f.channelId}/messages`, { json: { body: "@dev revisa a campanha" } });
  expect(sent.status).toBe(201);
  await f.drain();
  const [failed] = (await f.rows(f.channelId)).filter((m) => m.meta.workEnd);
  if (!failed?.agentRunId) throw new Error("expected a failed job");
  expect(failed.meta.workEnd).toMatchObject({ status: "failed" });
  const path = `${org}/runs/${failed.agentRunId}/continue`;
  expect((await teammate(path, { json: {} })).status).toBe(403);
  const final = "O material está revisado.";
  f.script(say(final));
  const attempts = await Promise.all([requester(path, { json: {} }), requester(path, { json: {} })]);
  expect(attempts.filter((r) => r.ok)).toHaveLength(1);
  expect(attempts.filter((r) => r.status === 409)).toHaveLength(1);
  await f.drain();
  const rows = await f.rows(f.channelId);
  const answers = rows.filter((m) => m.body === final);
  expect(answers).toHaveLength(1);
  expect(answers[0]?.threadId).toBeNull();
  expect(rows.find((m) => m.id === failed.id)?.meta.workEnd).toMatchObject({ continuedRunId: answers[0]?.agentRunId });
  expect(await f.jobs()).toMatchObject([{ status: "done", resultMessageId: answers[0]?.id }]);
  expect(await f.threadRoots(f.channelId)).toHaveLength(0);
});

test("a failed rewrite never sends the draft as a successful report, and can resume beside the request", async () => {
  const draft = "É preciso ajustar o prazo do evento.";
  f.drafts.add(draft);
  f.script(begin("O anúncio"), say(draft), {
    chunks: [],
    failMidStream: { error: "model_error", retryable: false, inputTokens: null },
  });
  const request = await f.send(f.dm, "Confere o prazo do anúncio");
  await f.drain();
  const seen = await f.rows(f.dm);
  const [failure] = seen.filter((m) => m.meta.workEnd);
  if (!failure?.agentRunId) throw new Error("missing failure");
  expect(failure.meta).toMatchObject({ workEnd: { status: "failed" }, replyTo: { messageId: request.id } });
  expect(seen.some((m) => m.body === draft)).toBe(false);

  f.script(say("O anúncio mostra o prazo corrigido."));
  await f.read(`/runs/${failure.agentRunId}/continue`, { json: {} });
  await f.drain();
  const ends = (await f.rows(f.dm)).filter((m) => m.meta.workEnd);
  expect(ends).toHaveLength(2);
  expect(ends[1]?.meta).toMatchObject({ workEnd: { status: "done" }, replyTo: { messageId: request.id } });
  expect(await f.jobs()).toMatchObject([{ status: "done", resultMessageId: ends[1]?.id }]);
  expect((await f.api(`/runs/${failure.agentRunId}/continue`, { json: {} })).status).toBe(409);
  await f.drain();
  expect((await f.rows(f.dm)).filter((m) => m.meta.workEnd)).toHaveLength(2);
  expect(await f.threadRoots(f.dm)).toHaveLength(0);
});
