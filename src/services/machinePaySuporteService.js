// Busca de um leitor de pagamento para o cadastro do usuário SUPORTE, puxando o
// nome direto da Machine Pay (POS ID) ou da CompactPay (ID da placa). O ID pode
// ser de qualquer cliente, não só dos que têm máquina cadastrada no sistema.

import { Op } from "sequelize";
import {
  Maquina,
  MachinePayConta,
  MachinePayStatus,
} from "../models/index.js";
import {
  descobrirUsrPorExtrato,
  listarMaquinasCadastradas,
} from "./machinePayService.js";
import { listarClientesPainel } from "./machinePayCaixasService.js";
import { parsearPainelMaquinas } from "./machinePayPainelParser.js";
import { consultarMaquinaCompactPay } from "./compactPayService.js";

export const SISTEMAS = ["MACHINE_PAY", "COMPACT_PAY"];

export const normalizarPosId = (valor) => String(valor ?? "").trim();

// POS ID da Machine Pay é numérico; o ID da placa CompactPay pode ter letras.
export const idValido = (sistema, id) =>
  sistema === "COMPACT_PAY"
    ? /^[A-Za-z0-9_:.-]{1,50}$/.test(id)
    : /^\d{1,50}$/.test(id);

// Quantas contas da Machine Pay são lidas ao mesmo tempo na busca.
const CONTAS_EM_PARALELO = 10;
// A listagem de cada conta fica guardada um pouco: o admin costuma adicionar
// vários IDs seguidos.
const CACHE_CONTA_MS = 5 * 60 * 1000;
const cacheContas = new Map();

const usrsDoEnv = () =>
  String(process.env.MACHINE_PAY_USR || "")
    .split(",")
    .map((valor) => valor.trim())
    .filter(Boolean);

// Contas que o sistema já conhece (lidas primeiro, são as mais prováveis).
async function contasConhecidas() {
  const [contas, maquinas, status] = await Promise.all([
    MachinePayConta.findAll({ attributes: ["usrId"], raw: true }),
    Maquina.findAll({
      where: { machinePayUsrId: { [Op.ne]: null } },
      attributes: ["machinePayUsrId"],
      raw: true,
    }),
    MachinePayStatus.findAll({
      where: { usrId: { [Op.ne]: null } },
      attributes: ["usrId"],
      raw: true,
    }),
  ]);
  return [
    ...new Set([
      ...usrsDoEnv(),
      ...contas.map((c) => c.usrId),
      ...maquinas.map((m) => m.machinePayUsrId),
      ...status.map((s) => s.usrId),
    ]),
  ].filter(Boolean);
}

// Guarda a promessa (não só o resultado): buscas ao mesmo tempo (ex.: status
// de várias máquinas abrindo a página) reaproveitam a mesma leitura da conta.
function leiturasDaConta(usrId) {
  const cache = cacheContas.get(usrId);
  if (cache && cache.expiraEm > Date.now()) return cache.leituras;
  const leituras = listarMaquinasCadastradas({ usrId }).then(parsearPainelMaquinas);
  cacheContas.set(usrId, { leituras, expiraEm: Date.now() + CACHE_CONTA_MS });
  leituras.catch(() => cacheContas.delete(usrId));
  return leituras;
}

// Lê as contas em paralelo (de CONTAS_EM_PARALELO em CONTAS_EM_PARALELO) e
// para assim que alguma tiver o POS ID.
async function procurarNasContas(posId, usrIds) {
  let achado = null;
  let ultimoErro = null;
  let proxima = 0;

  const trabalhar = async () => {
    while (!achado && proxima < usrIds.length) {
      const usrId = usrIds[proxima++];
      try {
        const leitura = (await leiturasDaConta(usrId)).find((l) => l.posId === posId);
        if (leitura && !achado) achado = { leitura, usrId };
      } catch (error) {
        ultimoErro = error;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONTAS_EM_PARALELO, usrIds.length) }, trabalhar),
  );
  return { achado, ultimoErro };
}

const resultadoMachinePay = (leitura, usrId) => ({
  sistema: "MACHINE_PAY",
  posId: leitura.posId,
  nome: leitura.nomePonto?.slice(0, 255) || null,
  cliente: leitura.cliente || null,
  // A conta em que o leitor foi achado; o usr da linha do painel pode vir
  // com valor genérico.
  usrId: usrId || leitura.usrId || null,
  online: Boolean(leitura.online),
});

// Procura o POS ID nas contas já conhecidas e depois em todos os clientes do
// painel (lista "Cliente" da tela de Equipamentos). Se ainda assim não achar,
// tenta descobrir o dono pelo extrato do caixa.
async function buscarNaMachinePay(posId) {
  const conhecidas = await contasConhecidas();
  let { achado, ultimoErro } = await procurarNasContas(posId, conhecidas);

  if (!achado) {
    try {
      const jaLidas = new Set(conhecidas);
      const todas = (await listarClientesPainel())
        .map((cliente) => cliente.id)
        .filter((usrId) => !jaLidas.has(usrId));
      const busca = await procurarNasContas(posId, todas);
      achado = busca.achado;
      ultimoErro = busca.ultimoErro || ultimoErro;
    } catch (error) {
      ultimoErro = error;
    }
  }

  if (!achado) {
    try {
      const usrId = await descobrirUsrPorExtrato(posId);
      if (usrId) {
        cacheContas.delete(usrId);
        ({ achado } = await procurarNasContas(posId, [usrId]));
      }
    } catch (error) {
      ultimoErro = error;
    }
  }

  if (achado) return resultadoMachinePay(achado.leitura, achado.usrId);

  const salvo = await MachinePayStatus.findByPk(posId, { raw: true });
  if (salvo) {
    return {
      sistema: "MACHINE_PAY",
      posId,
      nome: salvo.nomePonto || null,
      cliente: salvo.cliente || null,
      usrId: salvo.usrId || null,
      online: Boolean(salvo.online),
    };
  }

  if (ultimoErro) throw ultimoErro;
  return null;
}

async function buscarNaCompactPay(compactPayId) {
  try {
    const maquina = await consultarMaquinaCompactPay({ compactPayId });
    return {
      sistema: "COMPACT_PAY",
      posId: String(maquina.id_hardware || compactPayId),
      nome: maquina.nome || null,
      cliente: maquina.cliente_nome || null,
      usrId: null,
      online: Boolean(maquina.status_online),
    };
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function buscarLeitor(sistema, idBruto) {
  const id = normalizarPosId(idBruto);
  if (!id) return null;
  return sistema === "COMPACT_PAY" ? buscarNaCompactPay(id) : buscarNaMachinePay(id);
}
