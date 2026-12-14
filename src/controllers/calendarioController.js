import { Op } from "sequelize";
import {
  Tarefa,
  PeriodoCalendario,
  Usuario,
  Loja,
  FeriasPonto,
  FeriadoPonto,
  RegistroDinheiro,
  Sangria,
  GastoVariavel,
  Manutencao,
  PedidoNotaFiscal,
} from "../models/index.js";
import { ROLE_PONTO } from "../constants/roles.js";
import { diaBrasilia } from "../utils/dataBrasilia.js";
import { somarDias, feriadosEntre, configPonto, ehDiaDeTrabalho } from "../utils/ponto.js";
import {
  sincronizarTarefasAutomaticas,
  gerarRepeticoes,
  filtroPeriodoTarefa,
  nomesDosUsuarios,
  formatarTarefa,
} from "./tarefaController.js";

// Calendário (admin): junta tudo o que tem data no sistema num formato só:
//   { id, categoria, titulo, detalhe, data, dataFim, hora, link, tarefa? }
// Tarefas e períodos são daqui; o resto vem de cada área (só leitura: o
// clique leva para a tela de origem).

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const CORES = ["vermelho", "verde", "azul", "amarelo", "roxo", "laranja", "rosa"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const reais = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const inicioDoDia = (dia) => new Date(`${dia}T00:00:00.000-03:00`);
const fimDoDia = (dia) => new Date(`${dia}T23:59:59.999-03:00`);
const curtoLoja = (nome) => String(nome || "").replace(/^AgarraMais (shopping )?/i, "");

const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });
const responder = (res, e, padrao) => {
  if (e.status) return res.status(e.status).json({ error: e.message });
  console.error(`[Calendário] ${padrao}:`, e);
  return res.status(500).json({ error: padrao });
};

const lerIntervalo = ({ inicio, fim }) => {
  if (!DIA.test(inicio || "") || !DIA.test(fim || "") || inicio > fim) throw erro(400, "Informe o período (inicio e fim).");
  if ((new Date(fim) - new Date(inicio)) / 86400000 > 120) throw erro(400, "Período máximo: 120 dias.");
  return { inicio, fim };
};

// Mês de referência de um registro de dinheiro (meio do período)
const mesDoRegistro = (r) => {
  const meio = new Date((new Date(r.inicio).getTime() + new Date(r.fim).getTime()) / 2);
  return `${MESES[meio.getUTCMonth()]}/${meio.getUTCFullYear()}`;
};

// Quem trabalha e quem folga em cada dia (escala do ponto + feriados + férias)
const eventosDaEscala = (funcionarios, feriasInformais, feriados, inicio, fim) => {
  const eventos = [];
  const configs = funcionarios.map((u) => ({ u, config: configPonto(u) }));
  for (let dia = inicio; dia <= fim; dia = somarDias(dia, 1)) {
    const trabalham = [];
    const folga = [];
    const deFerias = [];
    for (const { u, config } of configs) {
      if (config.desde && dia < config.desde) continue;
      if (feriasInformais.some((f) => f.usuarioId === u.id && f.dataInicio <= dia && f.dataFim >= dia)) deFerias.push(u.nome);
      else if (feriados.has(dia) || !ehDiaDeTrabalho(config, dia)) folga.push(u.nome);
      else trabalham.push(u.nome);
    }
    if (!trabalham.length && !folga.length && !deFerias.length) continue;
    eventos.push({
      id: `escala-${dia}`,
      categoria: "escala",
      titulo: `${trabalham.length} trabalha${trabalham.length === 1 ? "" : "m"}`,
      detalhe: [folga.length ? `Folga: ${folga.join(", ")}` : null, deFerias.length ? `Férias: ${deFerias.join(", ")}` : null]
        .filter(Boolean)
        .join(" · ") || "Ninguém de folga",
      data: dia,
      dataFim: null,
      pessoas: { trabalham, folga, ferias: deFerias },
      link: "/controle-ponto",
    });
  }
  return eventos;
};

const calendarioController = {
  // GET /calendario?inicio&fim
  async listar(req, res) {
    try {
      const { inicio, fim } = lerIntervalo(req.query);
      await sincronizarTarefasAutomaticas();
      await gerarRepeticoes(fim);
      const entreDias = { [Op.between]: [inicio, fim] };
      const entreMomentos = { [Op.between]: [inicioDoDia(inicio), fimDoDia(fim)] };

      const [tarefas, periodos, funcionarios, ferias, feriadosLocais, registros, sangrias, gastos, manutencoes, pedidos, lojas] =
        await Promise.all([
          Tarefa.findAll({
            where: { [Op.and]: [filtroPeriodoTarefa(inicio, fim)], status: { [Op.ne]: "CANCELADA" } },
            include: [{ model: Loja, as: "loja", attributes: ["id", "nome"], required: false }],
            order: [["data", "ASC"], ["hora", "ASC"], ["id", "ASC"]],
          }),
          PeriodoCalendario.findAll({ where: { dataInicio: { [Op.lte]: fim }, dataFim: { [Op.gte]: inicio } }, raw: true }),
          Usuario.findAll({
            where: { ativo: true, [Op.or]: [{ role: ROLE_PONTO }, { batePonto: true }] },
            attributes: ["id", "nome", "diasTrabalho", "pontoDesde", "createdAt", "jornadaDiariaMinutos", "almocoMinutos"],
            order: [["nome", "ASC"]],
            raw: true,
          }),
          FeriasPonto.findAll({
            where: { calendario: "INFORMAL", tipo: "GOZO", dataInicio: { [Op.lte]: fim }, dataFim: { [Op.gte]: inicio } },
            include: [{ model: Usuario, as: "usuario", attributes: ["id", "nome"] }],
          }),
          FeriadoPonto.findAll({ where: { data: entreDias }, attributes: ["data", "nome"], raw: true }),
          RegistroDinheiro.findAll({
            where: { createdAt: entreMomentos },
            attributes: ["lojaId", "maquinaId", "registrarTotalLoja", "inicio", "fim", "valorDinheiro", "valorCartaoPix", "createdAt"],
            raw: true,
          }),
          Sangria.findAll({
            where: { dataContagem: entreMomentos },
            include: [{ model: Loja, as: "loja", attributes: ["nome"], required: false }],
          }),
          GastoVariavel.findAll({ where: { dataInicio: entreMomentos }, raw: true }),
          Manutencao.findAll({
            where: { status: "RESOLVIDA", resolvidoEm: entreMomentos },
            include: [{ model: Loja, as: "loja", attributes: ["nome"], required: false }],
          }),
          PedidoNotaFiscal.findAll({
            where: { [Op.or]: [{ dataPedido: entreDias }, { dataNota: entreDias }] },
            raw: true,
          }),
          Loja.findAll({ attributes: ["id", "nome", "teste"], raw: true }),
        ]);

      const nomeLoja = new Map(lojas.map((l) => [String(l.id), l.nome]));
      const lojasTeste = new Set(lojas.filter((l) => l.teste).map((l) => String(l.id)));
      const nomes = await nomesDosUsuarios(tarefas);
      const feriados = feriadosEntre(inicio, fim, feriadosLocais);
      const eventos = [];

      for (const t of tarefas) {
        const tarefa = formatarTarefa(t, nomes, req.usuario);
        eventos.push({
          id: `tarefa-${t.id}`,
          categoria: "tarefa",
          titulo: tarefa.titulo,
          detalhe: [tarefa.loja?.nome, tarefa.pessoas.map((p) => p.nome).join(", ")].filter(Boolean).join(" · ") || null,
          data: t.data,
          dataFim: t.dataFim,
          hora: t.hora,
          tarefa,
        });
      }

      for (const p of periodos) {
        eventos.push({
          id: `periodo-${p.id}`,
          categoria: "periodo",
          titulo: p.titulo,
          detalhe: p.descricao,
          data: p.dataInicio,
          dataFim: p.dataFim === p.dataInicio ? null : p.dataFim,
          cor: p.cor,
          periodo: p,
        });
      }

      for (const [dia, nome] of feriados) {
        eventos.push({ id: `feriado-${dia}`, categoria: "feriado", titulo: nome, data: dia, dataFim: null, link: "/controle-ponto?aba=feriados" });
      }

      for (const f of ferias) {
        eventos.push({
          id: `ferias-${f.id}`,
          categoria: "ferias",
          titulo: `Férias: ${f.usuario?.nome || "funcionário"}`,
          detalhe: `${f.dias} dia(s)${f.observacao ? ` · ${f.observacao}` : ""}`,
          data: f.dataInicio,
          dataFim: f.dataFim === f.dataInicio ? null : f.dataFim,
          link: "/controle-ponto?aba=ferias",
        });
      }

      const feriasPlanas = ferias.map((f) => ({ usuarioId: f.usuarioId, dataInicio: f.dataInicio, dataFim: f.dataFim }));
      eventos.push(...eventosDaEscala(funcionarios, feriasPlanas, feriados, inicio, fim));

      // Registros de dinheiro: um evento por loja por dia em que foi lançado
      const porLojaDia = new Map();
      for (const r of registros) {
        if (lojasTeste.has(String(r.lojaId))) continue;
        const dia = diaBrasilia(r.createdAt);
        const chave = `${r.lojaId}|${dia}`;
        const g = porLojaDia.get(chave) || { lojaId: r.lojaId, dia, total: 0, loja: false, maquinas: 0, meses: new Set() };
        g.total += Number(r.valorDinheiro || 0) + Number(r.valorCartaoPix || 0);
        if (r.registrarTotalLoja) g.loja = true;
        else g.maquinas += 1;
        g.meses.add(mesDoRegistro(r));
        porLojaDia.set(chave, g);
      }
      for (const g of porLojaDia.values()) {
        eventos.push({
          id: `dinheiro-${g.lojaId}-${g.dia}`,
          categoria: "dinheiro",
          titulo: `Dinheiro registrado: ${curtoLoja(nomeLoja.get(String(g.lojaId)))}`,
          detalhe: [
            [...g.meses].join(", "),
            g.loja ? "total da loja" : null,
            g.maquinas ? `${g.maquinas} máquina${g.maquinas > 1 ? "s" : ""}` : null,
            reais(g.total),
          ]
            .filter(Boolean)
            .join(" · "),
          data: g.dia,
          dataFim: null,
          link: "/registrar-dinheiro",
        });
      }

      for (const s of sangrias) {
        if (lojasTeste.has(String(s.lojaId))) continue;
        eventos.push({
          id: `sangria-${s.id}`,
          categoria: "sangria",
          titulo: `Sangria: ${curtoLoja(s.loja?.nome)}`,
          detalhe: reais(s.valorCalculadoNotas),
          data: diaBrasilia(s.dataContagem),
          dataFim: null,
          link: "/sangrias",
        });
      }

      for (const g of gastos) {
        if (g.lojaId && lojasTeste.has(String(g.lojaId))) continue;
        eventos.push({
          id: `gasto-${g.id}`,
          categoria: "gasto",
          titulo: `Gasto: ${g.nome}`,
          detalhe: [g.lojaId ? curtoLoja(nomeLoja.get(String(g.lojaId))) : null, reais(g.valor)].filter(Boolean).join(" · "),
          data: diaBrasilia(g.dataInicio),
          dataFim: null,
          link: "/gastos-variaveis",
        });
      }

      for (const m of manutencoes) {
        eventos.push({
          id: `manutencao-${m.id}`,
          categoria: "manutencao",
          titulo: `Manutenção resolvida: ${m.titulo}`,
          detalhe: [curtoLoja(m.loja?.nome), m.solucao].filter(Boolean).join(" · ") || null,
          data: diaBrasilia(m.resolvidoEm),
          dataFim: null,
          link: "/manutencao",
        });
      }

      for (const p of pedidos) {
        const diaPedido = p.dataPedido || null;
        const diaNota = p.dataNota || null;
        if (diaPedido && diaPedido >= inicio && diaPedido <= fim) {
          eventos.push({
            id: `pedido-${p.id}`,
            categoria: "compra",
            titulo: `Pedido ${p.numeroPedido || ""}: ${p.clienteNome || ""}`.trim(),
            detalhe: p.valorNota ? reais(p.valorNota) : null,
            data: diaPedido,
            dataFim: null,
            link: "/pedidos-notas-fiscais",
          });
        }
        if (diaNota && diaNota !== diaPedido && diaNota >= inicio && diaNota <= fim) {
          eventos.push({
            id: `nota-${p.id}`,
            categoria: "compra",
            titulo: `Nota ${p.numeroNota || ""}: ${p.clienteNome || ""}`.trim(),
            detalhe: p.valorNota ? reais(p.valorNota) : null,
            data: diaNota,
            dataFim: null,
            link: "/pedidos-notas-fiscais",
          });
        }
      }

      return res.json({ inicio, fim, eventos });
    } catch (e) {
      return responder(res, e, "Erro ao carregar o calendário");
    }
  },

  // POST /calendario/periodos, PUT /calendario/periodos/:id
  async salvarPeriodo(req, res) {
    try {
      const titulo = String(req.body.titulo || "").trim();
      const { dataInicio, dataFim } = req.body;
      if (!titulo) throw erro(400, "Dê um nome para o período.");
      if (!DIA.test(dataInicio || "") || !DIA.test(dataFim || "")) throw erro(400, "Informe o primeiro e o último dia.");
      if (dataFim < dataInicio) throw erro(400, "O último dia não pode ser antes do primeiro.");
      const dados = {
        titulo: titulo.slice(0, 120),
        descricao: String(req.body.descricao || "").trim() || null,
        dataInicio,
        dataFim,
        cor: CORES.includes(req.body.cor) ? req.body.cor : "vermelho",
      };
      if (req.params.id) {
        const periodo = await PeriodoCalendario.findByPk(req.params.id);
        if (!periodo) throw erro(404, "Período não encontrado.");
        await periodo.update(dados);
        return res.json(periodo);
      }
      const periodo = await PeriodoCalendario.create({ ...dados, criadoPorId: req.usuario.id });
      return res.status(201).json(periodo);
    } catch (e) {
      return responder(res, e, "Erro ao salvar o período");
    }
  },

  async excluirPeriodo(req, res) {
    try {
      const apagados = await PeriodoCalendario.destroy({ where: { id: req.params.id } });
      if (!apagados) throw erro(404, "Período não encontrado.");
      return res.json({ ok: true });
    } catch (e) {
      return responder(res, e, "Erro ao apagar o período");
    }
  },
};

export default calendarioController;
