// Férias: períodos aquisitivos (CLT) e conferência de cada lançamento.
//
// Dois calendários:
// - CONTABIL: o que vai para a contabilidade. 30 dias por período aquisitivo
//   (cada 12 meses desde a admissão), podendo vender até 1/3 (10 dias).
// - INFORMAL: os dias que a pessoa tira de verdade. É ele que vale para o
//   ponto (dia de férias não conta falta). Férias contábeis lançadas viram
//   uma cópia no informal, que pode ser mudada sem mexer na contabilidade.
//   Não desconta do saldo contábil.
import { diaDaSemana, somarDias } from "./ponto.js";

export const CALENDARIOS_FERIAS = ["CONTABIL", "INFORMAL"];
export const TIPOS_FERIAS = ["GOZO", "VENDIDO"];
// Período que já foi usado antes de o sistema existir: quita o saldo, mas
// não tem datas, não vai para o ponto nem para a exportação.
export const TIPO_JA_USADO = "JA_USADO";
// "2026-12-09" -> "09/12/2026" (para as mensagens)
const dataBr = (dia) => (dia ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}` : "");

export const DIAS_POR_PERIODO = 30;
export const MAX_VENDIDOS = 10;

// Dias corridos entre duas datas, contando as duas pontas
export const diasEntre = (inicio, fim) =>
  Math.round((new Date(`${fim}T12:00:00Z`) - new Date(`${inicio}T12:00:00Z`)) / 86400000) + 1;

// Mesmo dia `anos` depois (29/02 vira 28/02 em ano que não é bissexto)
export const somarAnos = (dia, anos) => {
  const [a, m, d] = dia.split("-").map(Number);
  const ano = a + anos;
  const ultimoDoMes = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  return `${ano}-${String(m).padStart(2, "0")}-${String(Math.min(d, ultimoDoMes)).padStart(2, "0")}`;
};

// Períodos aquisitivos desde a admissão até o que está correndo em `hoje`.
// Cada um: { numero, inicio, fim,
// limite } — `limite` é o último dia do período concessivo (até quando as
// férias precisam ser tiradas, senão pagam em dobro).
export const periodosAquisitivos = (admissao, hoje) => {
  if (!admissao) return [];
  const periodos = [];
  for (let numero = 1; numero <= 60; numero += 1) {
    const inicio = somarAnos(admissao, numero - 1);
    if (inicio > hoje) break;
    const fim = somarDias(somarAnos(admissao, numero), -1);
    periodos.push({ numero, inicio, fim, limite: somarAnos(fim, 1) });
  }
  return periodos;
};

// Saldo de cada período com os lançamentos contábeis do funcionário
export const saldoDosPeriodos = (admissao, lancamentos, hoje) =>
  periodosAquisitivos(admissao, hoje).map((p) => {
    const doPeriodo = lancamentos.filter((l) => l.calendario === "CONTABIL" && l.periodoInicio === p.inicio);
    const gozados = doPeriodo.filter((l) => l.tipo === "GOZO").reduce((t, l) => t + l.dias, 0);
    const vendidos = doPeriodo.filter((l) => l.tipo === "VENDIDO").reduce((t, l) => t + l.dias, 0);
    const jaUsados = doPeriodo.filter((l) => l.tipo === TIPO_JA_USADO).reduce((t, l) => t + l.dias, 0);
    const saldo = Math.max(0, DIAS_POR_PERIODO - gozados - vendidos - jaUsados);
    let situacao;
    if (hoje <= p.fim) situacao = "ADQUIRINDO";
    else if (saldo === 0) situacao = "QUITADO";
    else if (hoje > p.limite) situacao = "VENCIDO";
    else situacao = "DISPONIVEL";
    return { ...p, gozados, vendidos, jaUsados, saldo, fracoes: doPeriodo.filter((l) => l.tipo === "GOZO").length, situacao };
  });

// Os dois dias antes de feriado ou do descanso semanal não podem ser o
// início das férias (CLT art. 134 §3º)
const inicioProibido = (inicio, feriados, diasTrabalho) => {
  for (const dias of [1, 2]) {
    const depois = somarDias(inicio, dias);
    if (feriados.has(depois)) return `antes do feriado (${feriados.get(depois)})`;
    if (!diasTrabalho.includes(diaDaSemana(depois))) return "antes do descanso semanal";
  }
  return null;
};

// Confere um lançamento novo. `outros`: os lançamentos que o funcionário já
// tem. Devolve { erro } (não deixa salvar) ou { avisos } (salva, mas avisa
// o que a contabilidade vai questionar).
export const conferirLancamento = ({ novo, outros, admissao, hoje, feriados = new Map(), diasTrabalho = [1, 2, 3, 4, 5, 6] }) => {
  const avisos = [];

  if (novo.tipo === "GOZO") {
    const choque = outros.find((o) => o.tipo === "GOZO" && o.calendario === novo.calendario && o.dataInicio <= novo.dataFim && o.dataFim >= novo.dataInicio);
    if (choque) {
      const qual = choque.calendario === "CONTABIL" ? "contábeis" : "informais";
      return { erro: `Já tem férias ${qual} de ${dataBr(choque.dataInicio)} a ${dataBr(choque.dataFim)} nesses dias.` };
    }
  }
  if (novo.calendario === "INFORMAL") return { avisos };

  if (!admissao) return { erro: "Cadastre a data de admissão do funcionário para lançar férias na contabilidade." };
  const periodos = saldoDosPeriodos(admissao, outros, hoje);
  const periodo = periodos.find((p) => p.inicio === novo.periodoInicio);
  if (!periodo) return { erro: "Escolha o período aquisitivo das férias." };

  if (novo.dias > periodo.saldo) {
    return {
      erro: `Esse período só tem ${periodo.saldo} dia(s) de saldo (${periodo.gozados} tirados, ${periodo.vendidos} vendidos).`,
    };
  }
  if (novo.tipo === "VENDIDO") {
    if (periodo.vendidos + novo.dias > MAX_VENDIDOS) {
      return { erro: `Dá para vender no máximo ${MAX_VENDIDOS} dias (1/3) por período. Já vendeu ${periodo.vendidos}.` };
    }
    return { avisos };
  }

  // Férias tiradas
  if (novo.dataInicio <= periodo.fim) {
    avisos.push(`Começa antes de completar o período aquisitivo (completa em ${dataBr(periodo.fim)}).`);
  }
  if (novo.dataInicio > periodo.limite) {
    avisos.push(`Passou do prazo para tirar as férias desse período (era até ${dataBr(periodo.limite)}): a CLT manda pagar em dobro.`);
  }
  const fracoes = periodo.fracoes + 1;
  if (fracoes > 3) avisos.push("A CLT permite dividir as férias em no máximo 3 partes.");
  if (novo.dias < 5) avisos.push("Cada parte das férias precisa ter pelo menos 5 dias corridos.");
  const partes = [...outros.filter((o) => o.calendario === "CONTABIL" && o.tipo === "GOZO" && o.periodoInicio === periodo.inicio).map((o) => o.dias), novo.dias];
  const sobra = periodo.saldo - novo.dias;
  if (!partes.some((d) => d >= 14) && sobra < 14) {
    avisos.push("Uma das partes precisa ter pelo menos 14 dias corridos.");
  }
  const proibido = inicioProibido(novo.dataInicio, feriados, diasTrabalho);
  if (proibido) avisos.push(`As férias não podem começar nos 2 dias ${proibido}.`);
  const diasAteInicio = diasEntre(hoje, novo.dataInicio) - 1;
  if (diasAteInicio < 30 && novo.dataInicio >= hoje) {
    avisos.push(`O aviso de férias precisa ser dado 30 dias antes (faltam ${diasAteInicio}).`);
  }
  return { avisos };
};

// Período de onde sai o recesso da empresa: o período atual (o que está
// correndo no primeiro dia do recesso, ou o que está sendo adquirido hoje).
// Sem saldo nele, o mais recente que tiver. null se nenhum tiver saldo.
export const periodoParaRecesso = (periodos, dias, dataInicio) =>
  periodos.find((p) => dataInicio && p.inicio <= dataInicio && p.fim >= dataInicio && p.saldo >= dias) ||
  periodos.find((p) => p.situacao === "ADQUIRINDO" && p.saldo >= dias) ||
  [...periodos].reverse().find((p) => p.saldo >= dias) ||
  null;

// Datas que a contabilidade precisa de cada férias tiradas
export const datasDaContabilidade = (lancamento) =>
  lancamento.tipo === "GOZO"
    ? {
        retorno: somarDias(lancamento.dataFim, 1),
        avisoAte: somarDias(lancamento.dataInicio, -30),
        pagamentoAte: somarDias(lancamento.dataInicio, -2),
      }
    : {};
