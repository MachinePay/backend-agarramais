import { Op } from "sequelize";
import { RegistroPonto, LocalPonto, Usuario, FeriadoPonto, ConfigPonto, FeriasPonto } from "../models/index.js";
import { lerJornadaPonto } from "./usuarioController.js";
import { ROLE_PONTO, fazPonto } from "../constants/roles.js";
import {
  TIPOS_PONTO,
  TOLERANCIA_MIN,
  SEGUNDOS_ENTRE_BATIDAS,
  diaEmBrasilia,
  momentoEmBrasilia,
  somarDias,
  configPonto,
  feriadosEntre,
  feriadosNacionais,
  limitesDoMes,
  normalizarRegras,
  normalizarExcecoesRegras,
  normalizarValores,
  localMaisProximo,
  proximasBatidas,
  resumirDia,
  montarMes,
  extrairCoordenadas,
} from "../utils/ponto.js";
import {
  CALENDARIOS_FERIAS,
  TIPOS_FERIAS,
  diasEntre,
  saldoDosPeriodos,
  TIPO_JA_USADO,
  conferirLancamento,
  datasDaContabilidade,
  periodoParaRecesso,
} from "../utils/ferias.js";
import { randomUUID } from "node:crypto";

// Domínios aceitos ao seguir um link de mapa (google.com, google.com.br,
// maps.app.goo.gl, goo.gl...)
const hostDoGoogleMaps = (host) =>
  host === "goo.gl" ||
  host.endsWith(".goo.gl") ||
  /^([a-z0-9-]+\.)*google\.com(\.[a-z]{2})?$/.test(host);

const DIA_VALIDO = /^\d{4}-\d{2}-\d{2}$/;
const MES_VALIDO = /^\d{4}-\d{2}$/;
const HORA_VALIDA = /^([01]\d|2[0-3]):[0-5]\d$/;

const numero = (valor) => {
  if (valor === null || valor === undefined || valor === "") return null;
  const convertido = Number(valor);
  return Number.isFinite(convertido) ? convertido : null;
};

const texto = (valor, max) => {
  const limpo = String(valor ?? "").trim();
  return limpo ? limpo.slice(0, max) : null;
};

const ATRIBUTOS_USUARIO = [
  "id",
  "nome",
  "email",
  "telefone",
  "ativo",
  "createdAt",
  "jornadaDiariaMinutos",
  "almocoMinutos",
  "diasTrabalho",
  "horarioEntrada",
  "horarioSaida",
  "role",
  "batePonto",
  "pontoDesde",
  "dataAdmissao",
  "regrasPonto",
  "valoresPonto",
  "salario",
];

const incluirDetalhes = [
  { model: LocalPonto, as: "local", attributes: ["id", "nome", "raioMetros"] },
  { model: Usuario, as: "criadoPor", attributes: ["id", "nome"] },
  { model: Usuario, as: "removidaPor", attributes: ["id", "nome"] },
];

// DECIMAL vem como texto do Postgres
const formatar = (registro) => {
  const dados = registro.toJSON ? registro.toJSON() : registro;
  return {
    ...dados,
    latitude: dados.latitude === null ? null : Number(dados.latitude),
    longitude: dados.longitude === null ? null : Number(dados.longitude),
  };
};

const formatarLocal = (local) => {
  const dados = local.toJSON ? local.toJSON() : local;
  return { ...dados, latitude: Number(dados.latitude), longitude: Number(dados.longitude) };
};

const locaisAtivos = async () =>
  (await LocalPonto.findAll({ where: { ativo: true }, order: [["nome", "ASC"]] })).map(formatarLocal);

const funcionariosDoPonto = (where = {}) =>
  Usuario.findAll({
    where: { ativo: true, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }], ...where },
    attributes: ATRIBUTOS_USUARIO,
    order: [["nome", "ASC"]],
  });

const ultimaBatidaValida = (usuarioId, transaction) =>
  RegistroPonto.findOne({
    where: { usuarioId, removida: false },
    order: [["dataHora", "DESC"]],
    transaction,
  });

// Batidas válidas de vários funcionários, por dia de referência
const batidasEntre = async (usuarioIds, inicio, fim, { comRemovidas = false } = {}) =>
  (
    await RegistroPonto.findAll({
      where: {
        usuarioId: { [Op.in]: usuarioIds },
        dataReferencia: { [Op.between]: [inicio, fim] },
        ...(comRemovidas ? {} : { removida: false }),
      },
      include: incluirDetalhes,
      order: [["dataHora", "ASC"]],
    })
  ).map(formatar);

const agruparPorUsuario = (batidas) => {
  const mapa = new Map();
  for (const batida of batidas) {
    if (!mapa.has(batida.usuarioId)) mapa.set(batida.usuarioId, []);
    mapa.get(batida.usuarioId).push(batida);
  }
  return mapa;
};

// Pagamento padrão da empresa: { regras, valores } (aba Pagamento)
const carregarPagamentoGeral = async () => (await ConfigPonto.findByPk("pagamento"))?.valor || {};

// Feriados (nacionais + cadastrados) entre dois dias: Map dia -> nome
const carregarFeriados = async (inicio, fim) =>
  feriadosEntre(
    inicio,
    fim,
    await FeriadoPonto.findAll({ where: { data: { [Op.between]: [inicio, fim] } }, attributes: ["data", "nome"], raw: true }),
  );

// Dias de férias do calendário informal (o que vale para o ponto) entre
// dois dias: Map usuarioId -> Map dia -> { calendario, id }
const carregarFerias = async (usuarioIds, inicio, fim) => {
  const mapa = new Map();
  if (!usuarioIds.length) return mapa;
  const lista = await FeriasPonto.findAll({
    where: {
      usuarioId: { [Op.in]: usuarioIds },
      calendario: "INFORMAL",
      tipo: "GOZO",
      dataInicio: { [Op.lte]: fim },
      dataFim: { [Op.gte]: inicio },
    },
    raw: true,
  });
  for (const f of lista) {
    if (!mapa.has(f.usuarioId)) mapa.set(f.usuarioId, new Map());
    const dias = mapa.get(f.usuarioId);
    const de = f.dataInicio > inicio ? f.dataInicio : inicio;
    const ate = f.dataFim < fim ? f.dataFim : fim;
    for (let dia = de; dia <= ate; dia = somarDias(dia, 1)) dias.set(dia, { calendario: f.calendario, id: f.id });
  }
  return mapa;
};
const SEM_FERIAS = new Map();

// Situação do funcionário agora. status:
// TRABALHANDO, ALMOCO, ENCERROU, PENDENTE (jornada esquecida aberta),
// ATRASADO, AGUARDANDO (ainda não bateu), FERIAS ou FOLGA
const situacaoAgora = (usuario, batidas, agora = new Date(), feriados = new Map(), geral = {}, ferias = SEM_FERIAS) => {
  const config = configPonto(usuario, geral);
  const hoje = diaEmBrasilia(agora);
  const ontem = somarDias(hoje, -1);
  const doDia = (dia) => batidas.filter((b) => b.dataReferencia === dia);
  const resumoOntem = resumirDia({ dia: ontem, batidas: doDia(ontem), config, agora, feriados, ferias });
  // Jornada aberta desde ontem (virou a meia-noite trabalhando) conta como a atual
  const dia =
    resumoOntem.situacao === "EM_ANDAMENTO"
      ? resumoOntem
      : resumirDia({ dia: hoje, batidas: doDia(hoje), config, agora, feriados, ferias });
  const ultima = dia.batidas[dia.batidas.length - 1] || null;

  let status;
  let atrasoMinutos = dia.atrasoMinutos;
  if (dia.situacao === "EM_ANDAMENTO") status = ultima.tipo === "SAIDA_ALMOCO" ? "ALMOCO" : "TRABALHANDO";
  else if (dia.situacao === "COMPLETO") status = "ENCERROU";
  else if (dia.situacao === "INCOMPLETO") status = "PENDENTE";
  else if (dia.ferias) status = "FERIAS";
  else if (!dia.diaDeTrabalho) status = "FOLGA";
  else {
    status = "AGUARDANDO";
    if (config.horarioEntrada) {
      const passou = Math.floor((agora - momentoEmBrasilia(hoje, config.horarioEntrada)) / 60000);
      if (passou > TOLERANCIA_MIN) {
        status = "ATRASADO";
        atrasoMinutos = passou;
      }
    }
  }

  // Alertas do momento
  const alertas = [];
  if (status === "ALMOCO" && dia.almocoMinutos > config.almocoMinutos + TOLERANCIA_MIN) {
    alertas.push(`Almoço passou ${dia.almocoMinutos - config.almocoMinutos} min do combinado`);
  }
  if (status === "TRABALHANDO" && dia.diaDeTrabalho && dia.trabalhadoMinutos > config.jornadaMinutos + TOLERANCIA_MIN) {
    alertas.push(`Passou ${dia.trabalhadoMinutos - config.jornadaMinutos} min da jornada`);
  }
  if (status === "ATRASADO") alertas.push(`Atrasado ${atrasoMinutos} min`);
  if (status === "PENDENTE") alertas.push("Esqueceu de bater a saída");
  for (const batida of dia.batidas) {
    if (batida.foraDoLocal) alertas.push(`Bateu longe da loja (${batida.distanciaMetros} m)`);
  }

  return { config, status, dia, ultima, atrasoMinutos, alertas };
};

const usuarioPublico = (usuario) => {
  const dados = usuario.toJSON ? usuario.toJSON() : { ...usuario };
  delete dados.senha;
  return dados;
};

const pontoController = {
  // ---------- Funcionário ----------

  // Tela de bater ponto: só a situação de agora e a próxima batida
  async meu(req, res) {
    try {
      const usuario = req.usuario;
      if (!fazPonto(usuario)) {
        return res.status(403).json({ error: "O ponto não está ligado no seu cadastro. Fale com o administrador." });
      }
      const agora = new Date();
      const hoje = diaEmBrasilia(agora);
      const [ultima, batidas, locais] = await Promise.all([
        ultimaBatidaValida(usuario.id),
        batidasEntre([usuario.id], somarDias(hoje, -1), hoje),
        LocalPonto.count({ where: { ativo: true } }),
      ]);
      const situacao = situacaoAgora(
        usuario,
        batidas,
        agora,
        await carregarFeriados(somarDias(hoje, -1), hoje),
        await carregarPagamentoGeral(),
        (await carregarFerias([usuario.id], somarDias(hoje, -1), hoje)).get(usuario.id),
      );
      res.json({
        usuario: { id: usuario.id, nome: usuario.nome },
        status: situacao.status,
        desde: situacao.ultima?.dataHora || null,
        abertoDesde: situacao.dia.abertoDesde,
        almocoDesde: situacao.dia.almocoDesde,
        trabalhadoMinutos: situacao.dia.trabalhadoMinutos,
        almocoMinutos: situacao.dia.almocoMinutos,
        almocoCombinadoMinutos: situacao.config.almocoMinutos,
        proximas: proximasBatidas(ultima, agora),
        temLocais: locais > 0,
        agora,
      });
    } catch (error) {
      console.error("Erro ao carregar ponto:", error);
      res.status(500).json({ error: "Erro ao carregar o ponto" });
    }
  },

  // Bater o ponto. Hora e distância da loja são decididas aqui no servidor.
  // Longe da loja: devolve 422 com precisaJustificativa e a distância; o
  // celular pede o motivo e manda de novo com `justificativa`.
  async bater(req, res) {
    const usuario = req.usuario;
    if (!fazPonto(usuario)) {
      return res.status(403).json({ error: "O ponto não está ligado no seu cadastro. Fale com o administrador." });
    }
    const { tipo } = req.body;
    const latitude = numero(req.body.latitude);
    const longitude = numero(req.body.longitude);
    const precisao = numero(req.body.precisao);
    const justificativa = texto(req.body.justificativa, 500);

    if (!TIPOS_PONTO.includes(tipo)) {
      return res.status(400).json({ error: "Tipo de batida inválido." });
    }
    if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      return res.status(400).json({
        error: "Não foi possível ler sua localização. Libere a localização no celular e tente de novo.",
      });
    }

    try {
      const transaction = await RegistroPonto.sequelize.transaction();
      try {
        // Uma batida por vez por funcionário (dois toques ao mesmo tempo)
        await RegistroPonto.sequelize.query("SELECT pg_advisory_xact_lock(hashtext(:chave))", {
          replacements: { chave: `ponto_${usuario.id}` },
          transaction,
        });
        const agora = new Date();
        const ultima = await ultimaBatidaValida(usuario.id, transaction);
        const permitidas = proximasBatidas(ultima, agora);
        if (!permitidas.includes(tipo)) {
          await transaction.rollback();
          return res.status(409).json({
            error: "Essa batida não é a próxima. A tela foi atualizada, confira e tente de novo.",
            proximas: permitidas,
          });
        }
        if (ultima && agora - new Date(ultima.dataHora) < SEGUNDOS_ENTRE_BATIDAS * 1000) {
          await transaction.rollback();
          return res.status(409).json({
            error: "Você acabou de bater o ponto. Espere um minuto para a próxima batida.",
          });
        }

        const proximo = localMaisProximo(latitude, longitude, await locaisAtivos());
        if (!proximo.dentro && (!justificativa || justificativa.length < 5)) {
          await transaction.rollback();
          return res.status(422).json({
            precisaJustificativa: true,
            distanciaMetros: proximo.distancia,
            local: proximo.local ? { id: proximo.local.id, nome: proximo.local.nome } : null,
            error: "Você está longe da loja. Escreva o motivo para bater o ponto.",
          });
        }

        const registro = await RegistroPonto.create(
          {
            usuarioId: usuario.id,
            tipo,
            dataHora: agora,
            dataReferencia: tipo === "ENTRADA" ? diaEmBrasilia(agora) : ultima.dataReferencia,
            latitude,
            longitude,
            precisaoMetros: precisao === null ? null : Math.round(precisao),
            localPontoId: proximo.local?.id || null,
            distanciaMetros: proximo.distancia,
            foraDoLocal: !proximo.dentro,
            justificativa: proximo.dentro ? null : justificativa,
            origem: "FUNCIONARIO",
            criadoPorId: usuario.id,
            ip: String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim().slice(0, 64),
            dispositivo: String(req.headers["user-agent"] || "").slice(0, 255),
          },
          { transaction },
        );
        await transaction.commit();

        const completo = await RegistroPonto.findByPk(registro.id, { include: incluirDetalhes });
        res.status(201).json(formatar(completo));
      } catch (error) {
        if (!transaction.finished) await transaction.rollback();
        throw error;
      }
    } catch (error) {
      console.error("Erro ao bater ponto:", error);
      res.status(500).json({ error: "Erro ao registrar o ponto" });
    }
  },

  // ---------- Administrador ----------

  // Agora: situação de cada funcionário, ao vivo
  async agora(req, res) {
    try {
      const agora = new Date();
      const hoje = diaEmBrasilia(agora);
      const funcionarios = await funcionariosDoPonto();
      const batidas = funcionarios.length
        ? await batidasEntre(funcionarios.map((f) => f.id), somarDias(hoje, -1), hoje)
        : [];
      const porUsuario = agruparPorUsuario(batidas);
      const feriados = await carregarFeriados(somarDias(hoje, -1), hoje);
      const geral = await carregarPagamentoGeral();
      const ferias = await carregarFerias(funcionarios.map((f) => f.id), somarDias(hoje, -1), hoje);
      const lista = funcionarios.map((funcionario) => {
        const s = situacaoAgora(funcionario, porUsuario.get(funcionario.id) || [], agora, feriados, geral, ferias.get(funcionario.id));
        return {
          usuario: usuarioPublico(funcionario),
          status: s.status,
          ultima: s.ultima,
          batidas: s.dia.batidas,
          dia: s.dia.dia,
          trabalhadoMinutos: s.dia.trabalhadoMinutos,
          almocoMinutos: s.dia.almocoMinutos,
          abertoDesde: s.dia.abertoDesde,
          almocoDesde: s.dia.almocoDesde,
          atrasoMinutos: s.atrasoMinutos,
          alertas: s.alertas,
        };
      });
      res.json({ agora, hoje, funcionarios: lista });
    } catch (error) {
      console.error("Erro ao carregar painel do ponto:", error);
      res.status(500).json({ error: "Erro ao carregar o painel do ponto" });
    }
  },

  // Mês: totais de cada funcionário
  async mes(req, res) {
    try {
      const agora = new Date();
      const mes = MES_VALIDO.test(req.query.mes || "") ? req.query.mes : diaEmBrasilia(agora).slice(0, 7);
      const funcionarios = await funcionariosDoPonto();
      const inicio = `${mes}-01`;
      const batidas = funcionarios.length
        ? await batidasEntre(funcionarios.map((f) => f.id), inicio, somarDias(inicio, 31))
        : [];
      const porUsuario = agruparPorUsuario(batidas);
      const feriados = await carregarFeriados(inicio, limitesDoMes(mes).fim);
      const geral = await carregarPagamentoGeral();
      const ferias = await carregarFerias(funcionarios.map((f) => f.id), inicio, limitesDoMes(mes).fim);
      const linhas = funcionarios.map((funcionario) => {
        const resultado = montarMes({
          mes,
          batidas: porUsuario.get(funcionario.id) || [],
          config: configPonto(funcionario, geral),
          agora,
          feriados,
          ferias: ferias.get(funcionario.id),
        });
        return { usuario: usuarioPublico(funcionario), totais: resultado.totais };
      });
      res.json({ mes, funcionarios: linhas });
    } catch (error) {
      console.error("Erro ao montar o mês do ponto:", error);
      res.status(500).json({ error: "Erro ao montar o mês do ponto" });
    }
  },

  // Espelho do mês de um funcionário, dia a dia (com as batidas removidas
  // à parte, para o histórico)
  async funcionario(req, res) {
    try {
      const agora = new Date();
      const usuario = await Usuario.findOne({
        where: { id: req.params.id, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] },
        attributes: ATRIBUTOS_USUARIO,
      });
      if (!usuario) return res.status(404).json({ error: "Funcionário não encontrado" });
      const mes = MES_VALIDO.test(req.query.mes || "") ? req.query.mes : diaEmBrasilia(agora).slice(0, 7);
      const inicio = `${mes}-01`;
      const todas = await batidasEntre([usuario.id], inicio, somarDias(inicio, 31), { comRemovidas: true });
      const resultado = montarMes({
        mes,
        batidas: todas.filter((b) => !b.removida),
        config: configPonto(usuario, await carregarPagamentoGeral()),
        agora,
        feriados: await carregarFeriados(inicio, limitesDoMes(mes).fim),
        ferias: (await carregarFerias([usuario.id], inicio, limitesDoMes(mes).fim)).get(usuario.id),
      });
      const removidas = todas.filter((b) => b.removida && b.dataReferencia.startsWith(mes));
      res.json({ usuario: usuarioPublico(usuario), ...resultado, removidas });
    } catch (error) {
      console.error("Erro ao montar o espelho do ponto:", error);
      res.status(500).json({ error: "Erro ao montar o espelho do ponto" });
    }
  },

  // Lançar batida esquecida: { usuarioId, dia, hora, tipo, motivo }
  async adicionarBatida(req, res) {
    try {
      const { usuarioId, dia, hora, tipo } = req.body;
      const motivo = texto(req.body.motivo, 255);
      if (!TIPOS_PONTO.includes(tipo)) return res.status(400).json({ error: "Tipo de batida inválido." });
      if (!DIA_VALIDO.test(dia || "") || !HORA_VALIDA.test(hora || "")) {
        return res.status(400).json({ error: "Informe o dia e a hora." });
      }
      if (!motivo || motivo.length < 3) return res.status(400).json({ error: "Escreva o motivo do ajuste." });
      const usuario = await Usuario.findOne({ where: { id: usuarioId, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] } });
      if (!usuario) return res.status(404).json({ error: "Funcionário não encontrado" });

      let dataHora = momentoEmBrasilia(dia, hora);
      // Saída/almoço antes da entrada do dia: foi depois da meia-noite
      if (tipo !== "ENTRADA") {
        const entrada = await RegistroPonto.findOne({
          where: { usuarioId, dataReferencia: dia, tipo: "ENTRADA", removida: false },
          order: [["dataHora", "ASC"]],
        });
        if (entrada && dataHora < new Date(entrada.dataHora)) dataHora = momentoEmBrasilia(somarDias(dia, 1), hora);
      }
      if (dataHora > new Date()) return res.status(400).json({ error: "Não dá para lançar batida no futuro." });

      const registro = await RegistroPonto.create({
        usuarioId,
        tipo,
        dataHora,
        dataReferencia: dia,
        origem: "AJUSTE",
        criadoPorId: req.usuario.id,
        motivoAjuste: motivo,
      });
      res.status(201).json(formatar(await RegistroPonto.findByPk(registro.id, { include: incluirDetalhes })));
    } catch (error) {
      console.error("Erro ao lançar batida:", error);
      res.status(500).json({ error: "Erro ao lançar a batida" });
    }
  },

  // Corrigir horário/tipo: a original fica removida no histórico e entra uma
  // nova como ajuste. { hora, tipo?, motivo }
  async corrigirBatida(req, res) {
    try {
      const original = await RegistroPonto.findByPk(req.params.id);
      if (!original || original.removida) return res.status(404).json({ error: "Batida não encontrada" });
      const motivo = texto(req.body.motivo, 255);
      const tipo = req.body.tipo || original.tipo;
      const { hora } = req.body;
      if (!TIPOS_PONTO.includes(tipo)) return res.status(400).json({ error: "Tipo de batida inválido." });
      if (!HORA_VALIDA.test(hora || "")) return res.status(400).json({ error: "Informe a hora." });
      if (!motivo || motivo.length < 3) return res.status(400).json({ error: "Escreva o motivo do ajuste." });

      // Mantém o mesmo dia do calendário da batida original
      const diaOriginal = diaEmBrasilia(original.dataHora);
      const dataHora = momentoEmBrasilia(diaOriginal, hora);
      if (dataHora > new Date()) return res.status(400).json({ error: "Não dá para lançar batida no futuro." });

      const transaction = await RegistroPonto.sequelize.transaction();
      try {
        await original.update(
          {
            removida: true,
            removidaPorId: req.usuario.id,
            removidaEm: new Date(),
            motivoRemocao: `Corrigida: ${motivo}`.slice(0, 255),
          },
          { transaction },
        );
        const nova = await RegistroPonto.create(
          {
            usuarioId: original.usuarioId,
            tipo,
            dataHora,
            dataReferencia: original.dataReferencia,
            // Mantém onde foi batida de verdade
            latitude: original.latitude,
            longitude: original.longitude,
            precisaoMetros: original.precisaoMetros,
            localPontoId: original.localPontoId,
            distanciaMetros: original.distanciaMetros,
            foraDoLocal: original.foraDoLocal,
            justificativa: original.justificativa,
            origem: "AJUSTE",
            criadoPorId: req.usuario.id,
            motivoAjuste: motivo,
          },
          { transaction },
        );
        await transaction.commit();
        res.json(formatar(await RegistroPonto.findByPk(nova.id, { include: incluirDetalhes })));
      } catch (error) {
        if (!transaction.finished) await transaction.rollback();
        throw error;
      }
    } catch (error) {
      console.error("Erro ao corrigir batida:", error);
      res.status(500).json({ error: "Erro ao corrigir a batida" });
    }
  },

  // Tirar a batida da conta (continua no histórico). { motivo }
  async removerBatida(req, res) {
    try {
      const motivo = texto(req.body?.motivo, 255);
      if (!motivo || motivo.length < 3) return res.status(400).json({ error: "Escreva o motivo." });
      const registro = await RegistroPonto.findByPk(req.params.id);
      if (!registro || registro.removida) return res.status(404).json({ error: "Batida não encontrada" });
      await registro.update({
        removida: true,
        removidaPorId: req.usuario.id,
        removidaEm: new Date(),
        motivoRemocao: motivo,
      });
      res.json(formatar(await RegistroPonto.findByPk(registro.id, { include: incluirDetalhes })));
    } catch (error) {
      console.error("Erro ao remover batida:", error);
      res.status(500).json({ error: "Erro ao remover a batida" });
    }
  },

  // ---------- Pagamento (padrão da empresa e exceções por funcionário) ----------

  // Padrão + cada funcionário com a jornada e as exceções dele
  async pagamento(req, res) {
    try {
      const geral = await carregarPagamentoGeral();
      const funcionarios = await funcionariosDoPonto();
      res.json({
        geral: { regras: normalizarRegras(geral.regras), valores: normalizarValores(geral.valores) },
        funcionarios: funcionarios.map((f) => ({
          usuario: usuarioPublico(f),
          excecoes: {
            regras: normalizarExcecoesRegras(f.regrasPonto),
            valores: normalizarValores(f.valoresPonto, { parcial: true }),
          },
        })),
      });
    } catch (error) {
      console.error("Erro ao carregar pagamento do ponto:", error);
      res.status(500).json({ error: "Erro ao carregar a configuração de pagamento" });
    }
  },

  // Salva o padrão. { regras, valores, todosIguais }: todosIguais apaga as
  // exceções de todo mundo (todos passam a seguir o padrão).
  async salvarPagamento(req, res) {
    try {
      const valor = { regras: normalizarRegras(req.body.regras), valores: normalizarValores(req.body.valores) };
      const existente = await ConfigPonto.findByPk("pagamento");
      if (existente) await existente.update({ valor });
      else await ConfigPonto.create({ chave: "pagamento", valor });
      let zerados = 0;
      if (req.body.todosIguais === true) {
        [zerados] = await Usuario.update(
          { regrasPonto: null, valoresPonto: null },
          { where: { [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] } },
        );
      }
      res.json({ ...valor, zerados });
    } catch (error) {
      console.error("Erro ao salvar pagamento do ponto:", error);
      res.status(500).json({ error: "Erro ao salvar a configuração de pagamento" });
    }
  },

  // Tudo de um funcionário de uma vez: jornada (horários, dias, almoço) e
  // exceções de pagamento ({ regras, valores } só com o que for diferente)
  async salvarFuncionario(req, res) {
    try {
      const usuario = await Usuario.findOne({
        where: { id: req.params.id, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] },
      });
      if (!usuario) return res.status(404).json({ error: "Funcionário não encontrado" });
      // Admissão só pelo cadastro do usuário (confere as férias contábeis)
      const { regrasPonto, valoresPonto, batePonto, role, dataAdmissao, ...jornadaBody } = req.body;
      const jornada = lerJornadaPonto(jornadaBody, usuario);
      if (jornada.erro) return res.status(400).json({ error: jornada.erro });
      const dados = { ...jornada.dados };
      if (regrasPonto !== undefined) {
        const excecoes = normalizarExcecoesRegras(regrasPonto);
        dados.regrasPonto = Object.keys(excecoes).length ? excecoes : null;
      }
      if (valoresPonto !== undefined) {
        const valores = normalizarValores(valoresPonto, { parcial: true });
        dados.valoresPonto = Object.keys(valores).length ? valores : null;
      }
      await usuario.update(dados);
      const atualizado = await Usuario.findByPk(usuario.id, { attributes: ATRIBUTOS_USUARIO });
      res.json(usuarioPublico(atualizado));
    } catch (error) {
      console.error("Erro ao salvar funcionário do ponto:", error);
      res.status(500).json({ error: "Erro ao salvar" });
    }
  },

  // ---------- Feriados ----------

  // Nacionais (calculados) e cadastrados do ano
  async listarFeriados(req, res) {
    try {
      const ano = /^\d{4}$/.test(req.query.ano || "") ? Number(req.query.ano) : Number(diaEmBrasilia().slice(0, 4));
      const locais = await FeriadoPonto.findAll({
        where: { data: { [Op.between]: [`${ano}-01-01`, `${ano}-12-31`] } },
        order: [["data", "ASC"]],
      });
      res.json({ ano, nacionais: feriadosNacionais(ano), locais });
    } catch (error) {
      console.error("Erro ao listar feriados:", error);
      res.status(500).json({ error: "Erro ao listar os feriados" });
    }
  },

  async salvarFeriado(req, res) {
    try {
      const nome = texto(req.body.nome, 100);
      const { data } = req.body;
      if (!DIA_VALIDO.test(data || "")) return res.status(400).json({ error: "Informe a data." });
      if (!nome) return res.status(400).json({ error: "Informe o nome do feriado." });
      const existente = await FeriadoPonto.findOne({ where: { data } });
      const feriado = existente ? await existente.update({ nome }) : await FeriadoPonto.create({ data, nome });
      res.status(existente ? 200 : 201).json(feriado);
    } catch (error) {
      console.error("Erro ao salvar feriado:", error);
      res.status(500).json({ error: "Erro ao salvar o feriado" });
    }
  },

  async removerFeriado(req, res) {
    try {
      const feriado = await FeriadoPonto.findByPk(req.params.id);
      if (!feriado) return res.status(404).json({ error: "Feriado não encontrado" });
      await feriado.destroy();
      res.json({ ok: true });
    } catch (error) {
      console.error("Erro ao remover feriado:", error);
      res.status(500).json({ error: "Erro ao remover o feriado" });
    }
  },

  // ---------- Férias ----------

  // Tudo de férias: cada funcionário com a admissão e o saldo de cada
  // período aquisitivo, e todos os lançamentos (contábeis e informais)
  async listarFerias(req, res) {
    try {
      const hoje = diaEmBrasilia();
      const funcionarios = await funcionariosDoPonto();
      const lancamentos = funcionarios.length
        ? await FeriasPonto.findAll({
            where: { usuarioId: { [Op.in]: funcionarios.map((f) => f.id) } },
            include: [{ model: Usuario, as: "criadoPor", attributes: ["id", "nome"] }],
            order: [["dataInicio", "ASC"], ["createdAt", "ASC"]],
          })
        : [];
      const lista = lancamentos.map((l) => ({ ...l.toJSON(), ...datasDaContabilidade(l) }));
      res.json({
        hoje,
        funcionarios: funcionarios.map((f) => ({
          usuario: { id: f.id, nome: f.nome, dataAdmissao: f.dataAdmissao, role: f.role },
          periodos: saldoDosPeriodos(f.dataAdmissao, lista.filter((l) => l.usuarioId === f.id), hoje),
        })),
        lancamentos: lista,
      });
    } catch (error) {
      console.error("Erro ao listar férias:", error);
      res.status(500).json({ error: "Erro ao carregar as férias" });
    }
  },

  // Lançar férias. { usuarioId, calendario, tipo, dataInicio, dataFim (gozo),
  // dias (vendido), periodoInicio (contábil), observacao, confirmar }.
  // Com algo fora da CLT e sem `confirmar`, não salva: devolve
  // { precisaConfirmar, avisos } para o admin confirmar.
  async salvarFerias(req, res) {
    try {
      const { usuarioId, calendario, tipo, dataInicio, dataFim, periodoInicio } = req.body;
      const observacao = texto(req.body.observacao, 255);
      if (!CALENDARIOS_FERIAS.includes(calendario)) return res.status(400).json({ error: "Escolha o calendário." });
      if (!TIPOS_FERIAS.includes(tipo)) return res.status(400).json({ error: "Escolha se tirou ou vendeu." });
      if (tipo === "VENDIDO" && calendario !== "CONTABIL") {
        return res.status(400).json({ error: "Venda de férias só no calendário da contabilidade." });
      }
      const usuario = await Usuario.findOne({
        where: { id: usuarioId, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] },
        attributes: ATRIBUTOS_USUARIO,
      });
      if (!usuario) return res.status(404).json({ error: "Funcionário não encontrado" });

      const novo = { usuarioId, calendario, tipo, observacao, criadoPorId: req.usuario.id };
      if (tipo === "GOZO") {
        if (!DIA_VALIDO.test(dataInicio || "") || !DIA_VALIDO.test(dataFim || "")) {
          return res.status(400).json({ error: "Informe o primeiro e o último dia." });
        }
        if (dataFim < dataInicio) return res.status(400).json({ error: "O último dia vem antes do primeiro." });
        Object.assign(novo, { dataInicio, dataFim, dias: diasEntre(dataInicio, dataFim) });
        if (novo.dias > 60) return res.status(400).json({ error: "Período longo demais. Confira as datas." });
      } else {
        const dias = Math.round(Number(req.body.dias));
        if (!Number.isFinite(dias) || dias < 1) return res.status(400).json({ error: "Informe quantos dias vendeu." });
        Object.assign(novo, { dataInicio: null, dataFim: null, dias });
      }
      if (calendario === "CONTABIL") {
        if (!DIA_VALIDO.test(periodoInicio || "")) return res.status(400).json({ error: "Escolha o período aquisitivo." });
        novo.periodoInicio = periodoInicio;
      }

      const hoje = diaEmBrasilia();
      const outros = await FeriasPonto.findAll({ where: { usuarioId }, raw: true });
      const feriados = novo.dataInicio
        ? await carregarFeriados(novo.dataInicio, somarDias(novo.dataInicio, 2))
        : new Map();
      const conferencia = conferirLancamento({
        novo,
        outros,
        admissao: usuario.dataAdmissao,
        hoje,
        feriados,
        diasTrabalho: configPonto(usuario).diasTrabalho,
      });
      if (conferencia.erro) return res.status(400).json({ error: conferencia.erro });
      if (conferencia.avisos.length && req.body.confirmar !== true) {
        return res.json({ precisaConfirmar: true, avisos: conferencia.avisos });
      }

      const transaction = await FeriasPonto.sequelize.transaction();
      try {
        const ferias = await FeriasPonto.create(novo, { transaction });
        // Férias contábeis tiradas: por padrão o informal (ponto) fica igual.
        // Se já tem informal nesses dias, não duplica.
        let copiaInformal = false;
        if (calendario === "CONTABIL" && tipo === "GOZO" && req.body.copiarInformal !== false) {
          const choque = outros.some(
            (o) => o.calendario === "INFORMAL" && o.tipo === "GOZO" && o.dataInicio <= novo.dataFim && o.dataFim >= novo.dataInicio,
          );
          if (!choque) {
            await FeriasPonto.create(
              { ...novo, calendario: "INFORMAL", periodoInicio: null, contabilId: ferias.id },
              { transaction },
            );
            copiaInformal = true;
          }
        }
        await transaction.commit();
        res.status(201).json({
          ferias: { ...ferias.toJSON(), ...datasDaContabilidade(ferias) },
          avisos: conferencia.avisos,
          copiaInformal,
        });
      } catch (error) {
        if (!transaction.finished) await transaction.rollback();
        throw error;
      }
    } catch (error) {
      console.error("Erro ao salvar férias:", error);
      res.status(500).json({ error: "Erro ao salvar as férias" });
    }
  },

  // Recesso da empresa (férias coletivas): os mesmos dias para todos (ou
  // para os escolhidos em usuarioIds), descontando das férias contábeis de
  // cada um, com a cópia no informal (ponto). Quem não dá (sem admissão,
  // sem saldo, já tem férias nesses dias) fica de fora e volta na resposta.
  // { dataInicio, dataFim, observacao, usuarioIds? }
  async lancarRecesso(req, res) {
    try {
      const { dataInicio, dataFim } = req.body;
      const observacao = texto(req.body.observacao, 255) || "Recesso da empresa";
      if (!DIA_VALIDO.test(dataInicio || "") || !DIA_VALIDO.test(dataFim || "")) {
        return res.status(400).json({ error: "Informe o primeiro e o último dia do recesso." });
      }
      if (dataFim < dataInicio) return res.status(400).json({ error: "O último dia vem antes do primeiro." });
      const dias = diasEntre(dataInicio, dataFim);
      if (dias > 30) return res.status(400).json({ error: "O recesso não pode passar de 30 dias." });

      const escolhidos = Array.isArray(req.body.usuarioIds) ? new Set(req.body.usuarioIds.map(String)) : null;
      const funcionarios = (await funcionariosDoPonto()).filter((f) => !escolhidos || escolhidos.has(String(f.id)));
      if (!funcionarios.length) return res.status(400).json({ error: "Escolha pelo menos um funcionário." });

      const hoje = diaEmBrasilia();
      const feriados = await carregarFeriados(dataInicio, somarDias(dataInicio, 2));
      const recessoId = randomUUID();
      const criados = [];
      const pulados = [];

      await FeriasPonto.sequelize.transaction(async (transaction) => {
        for (const f of funcionarios) {
          if (!f.dataAdmissao) {
            pulados.push({ nome: f.nome, motivo: "sem data de admissão no cadastro" });
            continue;
          }
          const outros = await FeriasPonto.findAll({ where: { usuarioId: f.id }, raw: true, transaction });
          const periodos = saldoDosPeriodos(f.dataAdmissao, outros, hoje);
          const periodo = periodoParaRecesso(periodos, dias, dataInicio);
          if (!periodo) {
            const saldo = periodos.reduce((t, p) => Math.max(t, p.saldo), 0);
            pulados.push({ nome: f.nome, motivo: `sem saldo para ${dias} dias (maior saldo: ${saldo})` });
            continue;
          }
          const novo = {
            usuarioId: f.id,
            calendario: "CONTABIL",
            tipo: "GOZO",
            dataInicio,
            dataFim,
            dias,
            periodoInicio: periodo.inicio,
            observacao,
            recessoId,
            criadoPorId: req.usuario.id,
          };
          const conferencia = conferirLancamento({
            novo,
            outros,
            admissao: f.dataAdmissao,
            hoje,
            feriados,
            diasTrabalho: configPonto(f).diasTrabalho,
          });
          if (conferencia.erro) {
            pulados.push({ nome: f.nome, motivo: conferencia.erro });
            continue;
          }
          const contabil = await FeriasPonto.create(novo, { transaction });
          const choqueInformal = outros.some(
            (o) => o.calendario === "INFORMAL" && o.tipo === "GOZO" && o.dataInicio <= dataFim && o.dataFim >= dataInicio,
          );
          if (!choqueInformal) {
            await FeriasPonto.create(
              { ...novo, calendario: "INFORMAL", periodoInicio: null, contabilId: contabil.id },
              { transaction },
            );
          }
          criados.push({ nome: f.nome, periodoInicio: periodo.inicio, avisos: conferencia.avisos });
        }
      });

      if (!criados.length) {
        return res.status(400).json({ error: "Ninguém recebeu o recesso.", pulados });
      }
      res.status(201).json({ recessoId, dias, criados, pulados });
    } catch (error) {
      console.error("Erro ao lançar recesso:", error);
      res.status(500).json({ error: "Erro ao lançar o recesso" });
    }
  },

  // Remove o recesso de todo mundo (contábil e informal)
  async removerRecesso(req, res) {
    try {
      const removidos = await FeriasPonto.destroy({ where: { recessoId: req.params.recessoId } });
      if (!removidos) return res.status(404).json({ error: "Recesso não encontrado" });
      res.json({ ok: true, removidos });
    } catch (error) {
      console.error("Erro ao remover recesso:", error);
      res.status(500).json({ error: "Erro ao remover o recesso" });
    }
  },

  // Marcar períodos como já usados antes do sistema: quita o saldo que
  // sobra de cada um. { usuarioId, periodos: ["AAAA-MM-DD" (início), ...] }
  async marcarFeriasJaUsadas(req, res) {
    try {
      const { usuarioId } = req.body;
      const pedidos = [...new Set(Array.isArray(req.body.periodos) ? req.body.periodos : [])];
      if (!pedidos.length) return res.status(400).json({ error: "Escolha o período." });
      const usuario = await Usuario.findOne({
        where: { id: usuarioId, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] },
        attributes: ATRIBUTOS_USUARIO,
      });
      if (!usuario) return res.status(404).json({ error: "Funcionário não encontrado" });
      if (!usuario.dataAdmissao) return res.status(400).json({ error: "Cadastre a data de admissão do funcionário." });

      const outros = await FeriasPonto.findAll({ where: { usuarioId }, raw: true });
      const periodos = saldoDosPeriodos(usuario.dataAdmissao, outros, diaEmBrasilia());
      const novos = [];
      for (const inicio of pedidos) {
        const p = periodos.find((x) => x.inicio === inicio);
        if (!p) return res.status(400).json({ error: "Período não encontrado." });
        if (p.situacao === "ADQUIRINDO") return res.status(400).json({ error: "Esse período ainda está sendo adquirido." });
        if (p.saldo <= 0) continue;
        novos.push({
          usuarioId,
          calendario: "CONTABIL",
          tipo: TIPO_JA_USADO,
          dataInicio: null,
          dataFim: null,
          dias: p.saldo,
          periodoInicio: p.inicio,
          observacao: "Já usadas antes do sistema",
          criadoPorId: req.usuario.id,
        });
      }
      if (novos.length) await FeriasPonto.bulkCreate(novos);
      res.status(201).json({ marcados: novos.length });
    } catch (error) {
      console.error("Erro ao marcar férias já usadas:", error);
      res.status(500).json({ error: "Erro ao marcar as férias" });
    }
  },

  async removerFerias(req, res) {
    try {
      const ferias = await FeriasPonto.findByPk(req.params.id);
      if (!ferias) return res.status(404).json({ error: "Férias não encontradas" });
      // Remover as contábeis leva junto a cópia informal (se ainda existir)
      await FeriasPonto.sequelize.transaction(async (transaction) => {
        await FeriasPonto.destroy({ where: { contabilId: ferias.id }, transaction });
        await ferias.destroy({ transaction });
      });
      res.json({ ok: true });
    } catch (error) {
      console.error("Erro ao remover férias:", error);
      res.status(500).json({ error: "Erro ao remover as férias" });
    }
  },

  // ---------- Locais (lojas) ----------

  async listarLocais(req, res) {
    try {
      const locais = await LocalPonto.findAll({ order: [["ativo", "DESC"], ["nome", "ASC"]] });
      res.json(locais.map(formatarLocal));
    } catch (error) {
      console.error("Erro ao listar locais de ponto:", error);
      res.status(500).json({ error: "Erro ao listar os locais" });
    }
  },

  async salvarLocal(req, res) {
    try {
      const nome = texto(req.body.nome, 100);
      const latitude = numero(req.body.latitude);
      const longitude = numero(req.body.longitude);
      const raioMetros = Math.round(numero(req.body.raioMetros) ?? 150);
      if (!nome) return res.status(400).json({ error: "Informe o nome do local." });
      if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        return res.status(400).json({ error: "Informe a localização da loja." });
      }
      if (raioMetros < 20 || raioMetros > 5000) {
        return res.status(400).json({ error: "O raio precisa ficar entre 20 e 5000 metros." });
      }
      const dados = { nome, latitude, longitude, raioMetros, ativo: req.body.ativo !== false };
      let local;
      if (req.params.id) {
        local = await LocalPonto.findByPk(req.params.id);
        if (!local) return res.status(404).json({ error: "Local não encontrado" });
        await local.update(dados);
      } else {
        local = await LocalPonto.create(dados);
      }
      res.status(req.params.id ? 200 : 201).json(formatarLocal(local));
    } catch (error) {
      console.error("Erro ao salvar local de ponto:", error);
      res.status(500).json({ error: "Erro ao salvar o local" });
    }
  },

  // Link do Google Maps -> coordenadas. Link curto (maps.app.goo.gl) não tem
  // as coordenadas: segue os redirecionamentos aqui (o navegador não pode,
  // por CORS). Só vai a domínios do Google, para não virar proxy aberto.
  async resolverLinkMapa(req, res) {
    try {
      const texto = String(req.query.url || "").trim().slice(0, 2000);
      const direto = extrairCoordenadas(texto);
      if (direto) return res.json(direto);

      let url;
      try {
        url = new URL(texto);
      } catch {
        return res.status(400).json({ error: "Cole o link do Google Maps ou “latitude, longitude”." });
      }
      for (let salto = 0; salto < 6; salto += 1) {
        if (url.protocol !== "https:" || !hostDoGoogleMaps(url.hostname)) {
          return res.status(400).json({ error: "Esse link não é do Google Maps." });
        }
        const resposta = await fetch(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(8000),
          headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "pt-BR" },
        });
        const destino = resposta.headers.get("location");
        if (resposta.status >= 300 && resposta.status < 400 && destino) {
          url = new URL(destino, url);
          const achou = extrairCoordenadas(url.href);
          if (achou) return res.json(achou);
          continue;
        }
        // Página final: as coordenadas costumam vir no HTML
        const achou = extrairCoordenadas(url.href) || extrairCoordenadas((await resposta.text()).slice(0, 500000));
        if (achou) return res.json(achou);
        break;
      }
      res.status(422).json({
        error: "Não achei as coordenadas nesse link. No Maps, toque no pino da loja e copie as coordenadas (ex.: -23.55, -46.63).",
      });
    } catch (error) {
      console.error("Erro ao ler link do mapa:", error);
      res.status(422).json({ error: "Não consegui abrir esse link. Tente de novo ou cole as coordenadas." });
    }
  },

  // Batidas antigas apontam para o local: só desativa
  async desativarLocal(req, res) {
    try {
      const local = await LocalPonto.findByPk(req.params.id);
      if (!local) return res.status(404).json({ error: "Local não encontrado" });
      await local.update({ ativo: false });
      res.json(formatarLocal(local));
    } catch (error) {
      console.error("Erro ao desativar local de ponto:", error);
      res.status(500).json({ error: "Erro ao desativar o local" });
    }
  },
};

export default pontoController;
