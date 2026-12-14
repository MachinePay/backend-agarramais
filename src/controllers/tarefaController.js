import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import {
  Tarefa,
  TarefaRepeticao,
  Usuario,
  Loja,
  RegistroDinheiro,
  FeriasPonto,
  Manutencao,
} from "../models/index.js";
import { ROLE_PONTO } from "../constants/roles.js";
import { hojeBrasilia } from "../utils/dataBrasilia.js";
import { somarDias, diaDaSemana } from "../utils/ponto.js";
import { saldoDosPeriodos } from "../utils/ferias.js";

// Tarefas do calendário (ver models/Tarefa.js). Admin cria, edita, move e
// cancela; as pessoas da tarefa aceitam, recusam e marcam Feito.

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const ABERTAS = ["PENDENTE", "ACEITA"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const dataBr = (dia) => (dia ? dia.split("-").reverse().join("/") : "");
const ehAdmin = (usuario) => usuario?.role === "ADMIN";

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const responder = (res, e, padrao) => {
  if (e.status) return res.status(e.status).json({ error: e.message });
  console.error(`[Tarefas] ${padrao}:`, e);
  return res.status(500).json({ error: padrao });
};

const passo = (req, acao, detalhe = null) => ({
  em: new Date().toISOString(),
  porId: req?.usuario?.id || null,
  porNome: req?.usuario?.nome || "Sistema",
  acao,
  detalhe,
});
const comPasso = (tarefa, item) => [...(tarefa.historico || []), item];

// Prazo da tarefa: o último dia
export const prazoDaTarefa = (t) => t.dataFim || t.data;

// Tarefas que caem no intervalo (dia único ou período que cruza)
export const filtroPeriodoTarefa = (inicio, fim) => ({
  [Op.or]: [
    { dataFim: null, data: { [Op.between]: [inicio, fim] } },
    { dataFim: { [Op.ne]: null }, data: { [Op.lte]: fim }, dataFim: { [Op.gte]: inicio } },
  ],
});

// Nomes dos usuários (id -> nome) das tarefas
export const nomesDosUsuarios = async (tarefas) => {
  const ids = [...new Set(tarefas.flatMap((t) => [...(t.pessoasIds || []), t.criadoPorId, t.feitaPorId, t.aceitaPorId]).filter(Boolean))];
  if (!ids.length) return new Map();
  const usuarios = await Usuario.findAll({ where: { id: ids }, attributes: ["id", "nome"], raw: true });
  return new Map(usuarios.map((u) => [u.id, u.nome]));
};

export const formatarTarefa = (t, nomes, usuario) => {
  const hoje = hojeBrasilia();
  const dados = t.get ? t.get({ plain: true }) : t;
  const pessoasIds = dados.pessoasIds || [];
  return {
    id: dados.id,
    codigo: `TAR-${String(dados.id).padStart(4, "0")}`,
    titulo: dados.titulo,
    descricao: dados.descricao,
    data: dados.data,
    dataFim: dados.dataFim,
    hora: dados.hora,
    lojaId: dados.lojaId,
    loja: dados.loja ? { id: dados.loja.id, nome: dados.loja.nome } : null,
    status: dados.status,
    pessoas: pessoasIds.map((id) => ({ id, nome: nomes.get(id) || "Usuário removido" })),
    criadoPor: dados.criadoPorId ? { id: dados.criadoPorId, nome: nomes.get(dados.criadoPorId) || "Usuário removido" } : null,
    aceitaEm: dados.aceitaEm,
    feitaEm: dados.feitaEm,
    feitaPor: dados.feitaPorId ? { id: dados.feitaPorId, nome: nomes.get(dados.feitaPorId) || "Usuário removido" } : null,
    motivoRecusa: dados.motivoRecusa,
    automatica: dados.automatica,
    origem: dados.origem,
    link: dados.link,
    repeticaoId: dados.repeticaoId,
    historico: dados.historico || [],
    atrasada: ABERTAS.includes(dados.status) && prazoDaTarefa(dados) < hoje,
    minha: !!usuario && pessoasIds.includes(usuario.id),
  };
};

const INCLUDE = [{ model: Loja, as: "loja", attributes: ["id", "nome"], required: false }];

const listarFormatadas = async (where, usuario, order = [["data", "ASC"], ["hora", "ASC"], ["id", "ASC"]]) => {
  const tarefas = await Tarefa.findAll({ where, include: INCLUDE, order });
  const nomes = await nomesDosUsuarios(tarefas);
  return tarefas.map((t) => formatarTarefa(t, nomes, usuario));
};

// ---------- Repetições ----------

const caiNoDia = (rep, dia) => {
  if (rep.frequencia === "DIARIA") return true;
  if (rep.frequencia === "SEMANAL") return (rep.diasSemana || []).map(Number).includes(diaDaSemana(dia));
  if (rep.frequencia === "MENSAL") {
    const d = Number(dia.slice(8, 10));
    const [ano, mes] = dia.split("-").map(Number);
    const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    // dia 31 em mês de 30 dias cai no último dia
    return d === Math.min(Number(rep.diaMes) || 1, ultimo);
  }
  return false;
};

const statusInicial = (pessoasIds, criadorId) =>
  !pessoasIds.length || (pessoasIds.length === 1 && pessoasIds[0] === criadorId) ? "ACEITA" : "PENDENTE";

// Cria as tarefas das repetições até `ate` (no mínimo 45 dias à frente)
export const gerarRepeticoes = async (ate) => {
  const hoje = hojeBrasilia();
  let limite = ate && ate > somarDias(hoje, 45) ? ate : somarDias(hoje, 45);
  if (limite > somarDias(hoje, 400)) limite = somarDias(hoje, 400);
  const reps = await TarefaRepeticao.findAll({
    where: { ativa: true, [Op.or]: [{ geradaAte: null }, { geradaAte: { [Op.lt]: limite } }] },
  });
  for (const rep of reps) {
    const de = rep.geradaAte ? somarDias(rep.geradaAte, 1) : rep.inicio;
    const ateRep = rep.fim && rep.fim < limite ? rep.fim : limite;
    const novas = [];
    for (let dia = de < rep.inicio ? rep.inicio : de; dia <= ateRep; dia = somarDias(dia, 1)) {
      if (!caiNoDia(rep, dia)) continue;
      novas.push({
        titulo: rep.titulo,
        descricao: rep.descricao,
        data: dia,
        hora: rep.hora,
        lojaId: rep.lojaId,
        pessoasIds: rep.pessoasIds || [],
        status: statusInicial(rep.pessoasIds || [], rep.criadoPorId),
        criadoPorId: rep.criadoPorId,
        repeticaoId: rep.id,
        historico: [{ em: new Date().toISOString(), porId: null, porNome: "Sistema", acao: "Criada pela repetição", detalhe: null }],
      });
    }
    await sequelize.transaction(async (transaction) => {
      if (novas.length) await Tarefa.bulkCreate(novas, { transaction });
      await rep.update({ geradaAte: ateRep, ...(rep.fim && ateRep >= rep.fim ? { ativa: false } : {}) }, { transaction });
    });
  }
};

// ---------- Tarefas automáticas ----------

let ultimaSincronizacao = 0;

const criarOuAtualizarAutomatica = async (origem, dados, concluida, motivoConcluida) => {
  const existente = await Tarefa.findOne({ where: { origem } });
  if (!existente) {
    if (concluida) return;
    await Tarefa.create({
      ...dados,
      origem,
      automatica: true,
      pessoasIds: [],
      status: "ACEITA",
      historico: [{ em: new Date().toISOString(), porId: null, porNome: "Sistema", acao: "Criada pelo sistema", detalhe: null }],
    });
    return;
  }
  if (!ABERTAS.includes(existente.status)) return;
  if (concluida) {
    await existente.update({
      status: "FEITA",
      feitaEm: new Date(),
      historico: comPasso(existente, { em: new Date().toISOString(), porId: null, porNome: "Sistema", acao: "Concluída pelo sistema", detalhe: motivoConcluida }),
    });
    return;
  }
  // Mantém o texto e o prazo em dia (ex.: lojas que ainda faltam)
  const mudou = ["titulo", "descricao", "data", "dataFim"].some((c) => (dados[c] ?? null) !== (existente[c] ?? null));
  if (mudou) await existente.update({ titulo: dados.titulo, descricao: dados.descricao, data: dados.data, dataFim: dados.dataFim ?? null });
};

// Fechamento do mês anterior: do dia 1 ao 5, até toda loja ter registro
const sincronizarFechamento = async (hoje) => {
  const [ano, mes] = hoje.split("-").map(Number);
  const anterior = new Date(Date.UTC(ano, mes - 2, 1));
  const refAno = anterior.getUTCFullYear();
  const refMes = anterior.getUTCMonth() + 1;
  const ref = `${refAno}-${String(refMes).padStart(2, "0")}`;
  const primeiroDoMes = `${hoje.slice(0, 7)}-01`;
  const lojas = await Loja.findAll({ where: { ativo: true, teste: false }, attributes: ["id", "nome"], order: [["nome", "ASC"]], raw: true });
  if (!lojas.length) return;
  // Registros do mês de referência (início do período dentro do mês)
  const registros = await RegistroDinheiro.findAll({
    where: {
      inicio: { [Op.gte]: new Date(`${ref}-01T00:00:00-03:00`), [Op.lt]: new Date(`${primeiroDoMes}T00:00:00-03:00`) },
    },
    attributes: ["lojaId"],
    raw: true,
  });
  const comRegistro = new Set(registros.map((r) => String(r.lojaId)));
  const faltam = lojas.filter((l) => !comRegistro.has(String(l.id)));
  await criarOuAtualizarAutomatica(
    `FECHAMENTO:${ref}`,
    {
      titulo: `Fechamento de ${MESES[refMes - 1]}: registrar o dinheiro das lojas`,
      descricao: faltam.length
        ? `Faltam ${faltam.length} de ${lojas.length} lojas: ${faltam.map((l) => l.nome).join(", ")}.`
        : "Todas as lojas registradas.",
      data: primeiroDoMes,
      dataFim: `${hoje.slice(0, 7)}-05`,
      link: "/registrar-dinheiro",
    },
    faltam.length === 0,
    "Todas as lojas têm o dinheiro registrado.",
  );
};

// Férias que vencem em até 90 dias (ou já vencidas) com saldo
const sincronizarFerias = async (hoje) => {
  const funcionarios = await Usuario.findAll({
    where: { ativo: true, dataAdmissao: { [Op.ne]: null }, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] },
    attributes: ["id", "nome", "dataAdmissao"],
    raw: true,
  });
  if (!funcionarios.length) return;
  const lancamentos = await FeriasPonto.findAll({
    where: { usuarioId: funcionarios.map((f) => f.id), calendario: "CONTABIL" },
    attributes: ["usuarioId", "calendario", "tipo", "dias", "periodoInicio"],
    raw: true,
  });
  const abertas = await Tarefa.findAll({ where: { origem: { [Op.like]: "FERIAS:%" }, status: ABERTAS }, attributes: ["origem"], raw: true });
  const vistas = new Set();
  for (const f of funcionarios) {
    const periodos = saldoDosPeriodos(f.dataAdmissao, lancamentos.filter((l) => l.usuarioId === f.id), hoje);
    for (const p of periodos) {
      const origem = `FERIAS:${f.id}:${p.inicio}`;
      const quitado = p.situacao === "QUITADO";
      const perto = (p.situacao === "DISPONIVEL" || p.situacao === "VENCIDO") && somarDias(p.limite, -90) <= hoje;
      if (!perto && !quitado) continue;
      vistas.add(origem);
      const inicio = somarDias(p.limite, -90) > hoje ? somarDias(p.limite, -90) : hoje;
      await criarOuAtualizarAutomatica(
        origem,
        {
          titulo: `Marcar férias de ${f.nome} (${p.situacao === "VENCIDO" ? "venceu" : "vence"} ${dataBr(p.limite)})`,
          descricao: `Período ${dataBr(p.inicio)} a ${dataBr(p.fim)}: faltam ${p.saldo} dia(s). Depois do prazo a CLT manda pagar em dobro.`,
          data: p.situacao === "VENCIDO" ? p.limite : inicio,
          dataFim: p.situacao === "VENCIDO" ? null : p.limite,
          link: "/controle-ponto?aba=ferias",
        },
        quitado,
        "As férias desse período foram lançadas.",
      );
    }
  }
  // Período que deixou de existir (admissão mudou): fecha a tarefa
  for (const t of abertas) if (!vistas.has(t.origem)) await criarOuAtualizarAutomatica(t.origem, {}, true, "O período não existe mais.");
};

// Manutenções pendentes com prazo
const sincronizarManutencoes = async () => {
  const manutencoes = await Manutencao.findAll({
    where: { status: "PENDENTE", prazo: { [Op.ne]: null } },
    include: [{ model: Loja, as: "loja", attributes: ["nome"], required: false }],
  });
  for (const m of manutencoes) {
    await criarOuAtualizarAutomatica(
      `MANUTENCAO:${m.id}`,
      {
        titulo: `Manutenção: ${m.titulo}${m.loja?.nome ? ` (${m.loja.nome})` : ""}`,
        descricao: m.descricao || null,
        data: m.prazo,
        dataFim: null,
        link: "/manutencao",
      },
      false,
    );
  }
  // As que foram resolvidas
  const abertas = await Tarefa.findAll({ where: { origem: { [Op.like]: "MANUTENCAO:%" }, status: ABERTAS }, attributes: ["origem"], raw: true });
  if (!abertas.length) return;
  const resolvidas = await Manutencao.findAll({
    where: { id: abertas.map((t) => t.origem.split(":")[1]), status: "RESOLVIDA" },
    attributes: ["id"],
    raw: true,
  });
  for (const m of resolvidas) await criarOuAtualizarAutomatica(`MANUTENCAO:${m.id}`, {}, true, "A manutenção foi resolvida.");
};

// Roda no máximo a cada 5 minutos (chamado ao abrir calendário/tarefas)
export const sincronizarTarefasAutomaticas = async ({ forcar = false } = {}) => {
  if (!forcar && Date.now() - ultimaSincronizacao < 5 * 60 * 1000) return;
  ultimaSincronizacao = Date.now();
  const hoje = hojeBrasilia();
  for (const [nome, fn] of [
    ["fechamento", () => sincronizarFechamento(hoje)],
    ["férias", () => sincronizarFerias(hoje)],
    ["manutenções", () => sincronizarManutencoes()],
  ]) {
    try {
      await fn();
    } catch (e) {
      console.error(`[Tarefas] automáticas (${nome}):`, e.message);
    }
  }
};

// ---------- Validação ----------

const lerPessoas = async (ids) => {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  if (!lista.length) return [];
  const existentes = await Usuario.findAll({ where: { id: lista, ativo: true }, attributes: ["id"], raw: true });
  if (existentes.length !== lista.length) throw erro(400, "Alguma pessoa escolhida não existe ou está inativa.");
  return lista;
};

const lerCampos = async (body, { parcial = false } = {}) => {
  const campos = {};
  if (!parcial || body.titulo !== undefined) {
    const titulo = String(body.titulo || "").trim();
    if (!titulo) throw erro(400, "Dê um título para a tarefa.");
    if (titulo.length > 200) throw erro(400, "Título muito longo (máximo 200 letras).");
    campos.titulo = titulo;
  }
  if (!parcial || body.descricao !== undefined) campos.descricao = String(body.descricao || "").trim() || null;
  if (!parcial || body.data !== undefined) {
    if (!DIA.test(body.data || "")) throw erro(400, "Escolha o dia da tarefa.");
    campos.data = body.data;
  }
  if (!parcial || body.dataFim !== undefined) {
    if (body.dataFim && !DIA.test(body.dataFim)) throw erro(400, "Último dia inválido.");
    campos.dataFim = body.dataFim || null;
  }
  if (!parcial || body.hora !== undefined) {
    if (body.hora && !HORA.test(body.hora)) throw erro(400, "Horário inválido (use HH:MM).");
    campos.hora = body.hora || null;
  }
  if (!parcial || body.lojaId !== undefined) {
    if (body.lojaId) {
      const loja = await Loja.findByPk(body.lojaId, { attributes: ["id"] });
      if (!loja) throw erro(400, "Loja não encontrada.");
    }
    campos.lojaId = body.lojaId || null;
  }
  if (!parcial || body.pessoasIds !== undefined) campos.pessoasIds = await lerPessoas(body.pessoasIds);
  return campos;
};

const conferirPeriodo = (data, dataFim) => {
  if (dataFim && dataFim < data) throw erro(400, "O último dia não pode ser antes do primeiro.");
  if (dataFim && dataFim === data) return null;
  return dataFim;
};

const lerRepeticao = (r, data) => {
  if (!r || !r.frequencia) return null;
  if (!["DIARIA", "SEMANAL", "MENSAL"].includes(r.frequencia)) throw erro(400, "Repetição inválida.");
  const diasSemana = r.frequencia === "SEMANAL" ? [...new Set((r.diasSemana || []).map(Number).filter((d) => d >= 0 && d <= 6))] : [];
  if (r.frequencia === "SEMANAL" && !diasSemana.length) throw erro(400, "Escolha os dias da semana em que a tarefa se repete.");
  const diaMes = r.frequencia === "MENSAL" ? Number(r.diaMes || data.slice(8, 10)) : null;
  if (r.frequencia === "MENSAL" && !(diaMes >= 1 && diaMes <= 31)) throw erro(400, "Dia do mês inválido.");
  if (r.fim && !DIA.test(r.fim)) throw erro(400, "Data final da repetição inválida.");
  if (r.fim && r.fim < data) throw erro(400, "A repetição não pode acabar antes de começar.");
  return { frequencia: r.frequencia, diasSemana, diaMes, fim: r.fim || null };
};

const buscar = async (id) => {
  const tarefa = await Tarefa.findByPk(id, { include: INCLUDE });
  if (!tarefa) throw erro(404, "Tarefa não encontrada.");
  return tarefa;
};

const responderTarefa = async (res, tarefa, usuario, status = 200) => {
  await tarefa.reload({ include: INCLUDE });
  const nomes = await nomesDosUsuarios([tarefa]);
  return res.status(status).json(formatarTarefa(tarefa, nomes, usuario));
};

// Pode aceitar/recusar/marcar feito: admin ou uma das pessoas
const conferirPessoa = (tarefa, usuario) => {
  if (ehAdmin(usuario)) return;
  if (!(tarefa.pessoasIds || []).includes(usuario.id)) throw erro(403, "Essa tarefa não é sua.");
};

// ---------- Endpoints ----------

const tarefaController = {
  // GET /tarefas?inicio&fim — admin vê todas; os outros, só as deles.
  // Sem período (Minhas tarefas): abertas até 30 dias à frente e as feitas
  // nos últimos 7 dias.
  async listar(req, res) {
    try {
      await sincronizarTarefasAutomaticas();
      const hoje = hojeBrasilia();
      const { inicio, fim } = req.query;
      const minhas = !ehAdmin(req.usuario) || req.query.escopo === "minhas";
      if (inicio || fim) {
        if (!DIA.test(inicio || "") || !DIA.test(fim || "") || inicio > fim) throw erro(400, "Período inválido.");
        await gerarRepeticoes(fim);
      } else {
        await gerarRepeticoes();
      }
      const where = { status: { [Op.ne]: "CANCELADA" } };
      const and = [];
      if (inicio) and.push(filtroPeriodoTarefa(inicio, fim));
      else
        and.push({
          [Op.or]: [
            { status: ABERTAS, data: { [Op.lte]: somarDias(hoje, 30) } },
            { status: ["FEITA", "RECUSADA"], updated_at: { [Op.gte]: new Date(Date.now() - 7 * 86400000) } },
          ],
        });
      if (minhas) and.push(sequelize.literal(`"Tarefa"."pessoas_ids" @> ${sequelize.escape(JSON.stringify([String(req.usuario.id)]))}::jsonb`));
      where[Op.and] = and;
      return res.json(await listarFormatadas(where, req.usuario));
    } catch (e) {
      return responder(res, e, "Erro ao listar tarefas");
    }
  },

  // GET /tarefas/opcoes — pessoas e lojas para o formulário
  async opcoes(req, res) {
    try {
      const [usuarios, lojas] = await Promise.all([
        Usuario.findAll({ where: { ativo: true }, attributes: ["id", "nome", "role"], order: [["nome", "ASC"]], raw: true }),
        Loja.findAll({ where: { ativo: true, teste: false }, attributes: ["id", "nome"], order: [["nome", "ASC"]], raw: true }),
      ]);
      return res.json({ usuarios, lojas });
    } catch (e) {
      return responder(res, e, "Erro ao carregar opções");
    }
  },

  // POST /tarefas (admin) — com `repetir` cria a repetição e as tarefas
  async criar(req, res) {
    try {
      const campos = await lerCampos(req.body);
      campos.dataFim = conferirPeriodo(campos.data, campos.dataFim);
      const repetir = lerRepeticao(req.body.repetir, campos.data);
      if (repetir) {
        if (campos.dataFim) throw erro(400, "Tarefa que se repete é de um dia só (tire o último dia).");
        const rep = await TarefaRepeticao.create({
          titulo: campos.titulo,
          descricao: campos.descricao,
          hora: campos.hora,
          lojaId: campos.lojaId,
          pessoasIds: campos.pessoasIds,
          ...repetir,
          inicio: campos.data,
          criadoPorId: req.usuario.id,
        });
        await gerarRepeticoes();
        const primeira = await Tarefa.findOne({ where: { repeticaoId: rep.id }, order: [["data", "ASC"]], include: INCLUDE });
        if (!primeira) throw erro(400, "Nenhum dia da repetição cai no período escolhido.");
        return responderTarefa(res, primeira, req.usuario, 201);
      }
      const tarefa = await Tarefa.create({
        ...campos,
        status: statusInicial(campos.pessoasIds, req.usuario.id),
        criadoPorId: req.usuario.id,
        historico: [passo(req, "Criou a tarefa")],
      });
      return responderTarefa(res, tarefa, req.usuario, 201);
    } catch (e) {
      return responder(res, e, "Erro ao criar tarefa");
    }
  },

  // PUT /tarefas/:id (admin)
  async editar(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      if (["FEITA", "CANCELADA"].includes(tarefa.status)) throw erro(400, "Tarefa feita ou cancelada não pode ser editada.");
      const campos = await lerCampos(req.body, { parcial: true });
      const data = campos.data ?? tarefa.data;
      campos.dataFim = conferirPeriodo(data, campos.dataFim !== undefined ? campos.dataFim : tarefa.dataFim);
      const mudouPessoas =
        campos.pessoasIds && JSON.stringify([...campos.pessoasIds].sort()) !== JSON.stringify([...(tarefa.pessoasIds || [])].sort());
      if (mudouPessoas) {
        Object.assign(campos, { status: statusInicial(campos.pessoasIds, req.usuario.id), aceitaEm: null, aceitaPorId: null, motivoRecusa: null });
      }
      await tarefa.update({ ...campos, historico: comPasso(tarefa, passo(req, "Editou", mudouPessoas ? "mudou as pessoas" : null)) });
      return responderTarefa(res, tarefa, req.usuario);
    } catch (e) {
      return responder(res, e, "Erro ao editar tarefa");
    }
  },

  // PATCH /tarefas/:id/mover { data } (admin) — período anda junto
  async mover(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      if (!DIA.test(req.body.data || "")) throw erro(400, "Dia inválido.");
      if (["FEITA", "CANCELADA"].includes(tarefa.status)) throw erro(400, "Tarefa feita ou cancelada não pode ser movida.");
      if (req.body.data === tarefa.data) return responderTarefa(res, tarefa, req.usuario);
      const dias = Math.round((new Date(`${req.body.data}T12:00:00Z`) - new Date(`${tarefa.data}T12:00:00Z`)) / 86400000);
      await tarefa.update({
        data: req.body.data,
        dataFim: tarefa.dataFim ? somarDias(tarefa.dataFim, dias) : null,
        historico: comPasso(tarefa, passo(req, "Moveu", `de ${dataBr(tarefa.data)} para ${dataBr(req.body.data)}`)),
      });
      return responderTarefa(res, tarefa, req.usuario);
    } catch (e) {
      return responder(res, e, "Erro ao mover tarefa");
    }
  },

  async aceitar(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      conferirPessoa(tarefa, req.usuario);
      if (!["PENDENTE", "RECUSADA"].includes(tarefa.status)) throw erro(400, "Essa tarefa não está esperando aceite.");
      await tarefa.update({
        status: "ACEITA",
        aceitaEm: new Date(),
        aceitaPorId: req.usuario.id,
        motivoRecusa: null,
        historico: comPasso(tarefa, passo(req, "Aceitou")),
      });
      return responderTarefa(res, tarefa, req.usuario);
    } catch (e) {
      return responder(res, e, "Erro ao aceitar tarefa");
    }
  },

  async recusar(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      conferirPessoa(tarefa, req.usuario);
      if (!ABERTAS.includes(tarefa.status)) throw erro(400, "Essa tarefa não pode ser recusada.");
      const motivo = String(req.body.motivo || "").trim();
      if (!motivo) throw erro(400, "Diga o motivo da recusa.");
      await tarefa.update({ status: "RECUSADA", motivoRecusa: motivo, historico: comPasso(tarefa, passo(req, "Recusou", motivo)) });
      return responderTarefa(res, tarefa, req.usuario);
    } catch (e) {
      return responder(res, e, "Erro ao recusar tarefa");
    }
  },

  async feito(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      conferirPessoa(tarefa, req.usuario);
      if (!ABERTAS.includes(tarefa.status)) throw erro(400, "Essa tarefa não está aberta.");
      const obs = String(req.body.observacao || "").trim() || null;
      await tarefa.update({
        status: "FEITA",
        feitaEm: new Date(),
        feitaPorId: req.usuario.id,
        historico: comPasso(tarefa, passo(req, "Marcou Feito", obs)),
      });
      return responderTarefa(res, tarefa, req.usuario);
    } catch (e) {
      return responder(res, e, "Erro ao concluir tarefa");
    }
  },

  // POST /tarefas/:id/reabrir (admin): feita/recusada volta a ficar aberta
  async reabrir(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      if (!["FEITA", "RECUSADA", "CANCELADA"].includes(tarefa.status)) throw erro(400, "Essa tarefa já está aberta.");
      await tarefa.update({
        status: statusInicial(tarefa.pessoasIds || [], req.usuario.id),
        feitaEm: null,
        feitaPorId: null,
        motivoRecusa: null,
        historico: comPasso(tarefa, passo(req, "Reabriu")),
      });
      return responderTarefa(res, tarefa, req.usuario);
    } catch (e) {
      return responder(res, e, "Erro ao reabrir tarefa");
    }
  },

  async cancelar(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      if (tarefa.status === "CANCELADA") throw erro(400, "Essa tarefa já foi cancelada.");
      await tarefa.update({ status: "CANCELADA", historico: comPasso(tarefa, passo(req, "Cancelou", String(req.body.motivo || "").trim() || null)) });
      return responderTarefa(res, tarefa, req.usuario);
    } catch (e) {
      return responder(res, e, "Erro ao cancelar tarefa");
    }
  },

  // DELETE /tarefas/:id (admin) — tarefa do sistema só cancela
  async excluir(req, res) {
    try {
      const tarefa = await buscar(req.params.id);
      if (tarefa.automatica) throw erro(400, "Tarefa do sistema não pode ser apagada; cancele se não for fazer.");
      await tarefa.destroy();
      return res.json({ ok: true });
    } catch (e) {
      return responder(res, e, "Erro ao apagar tarefa");
    }
  },

  // POST /tarefas/repeticoes/:id/parar (admin): para de repetir e apaga os
  // próximos dias ainda não feitos (de amanhã em diante)
  async pararRepeticao(req, res) {
    try {
      const rep = await TarefaRepeticao.findByPk(req.params.id);
      if (!rep) throw erro(404, "Repetição não encontrada.");
      const amanha = somarDias(hojeBrasilia(), 1);
      const apagadas = await sequelize.transaction(async (transaction) => {
        await rep.update({ ativa: false, fim: hojeBrasilia() }, { transaction });
        return Tarefa.destroy({ where: { repeticaoId: rep.id, data: { [Op.gte]: amanha }, status: ABERTAS }, transaction });
      });
      return res.json({ ok: true, apagadas });
    } catch (e) {
      return responder(res, e, "Erro ao parar a repetição");
    }
  },
};

export default tarefaController;
