// Busca de um leitor (POS ID) direto no painel Machine Pay, usada no cadastro
// do usuário SUPORTE para puxar o nome do ponto. O POS ID pode ser de um
// leitor que não está cadastrado em nenhuma máquina do sistema.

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
import { parsearPainelMaquinas } from "./machinePayPainelParser.js";

export const normalizarPosId = (valor) => String(valor ?? "").trim();

const usrsDoEnv = () =>
  String(process.env.MACHINE_PAY_USR || "")
    .split(",")
    .map((valor) => valor.trim())
    .filter(Boolean);

// Todas as contas (usr) da Machine Pay que o sistema já conhece.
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

async function procurarNaConta(posId, usrId) {
  const html = await listarMaquinasCadastradas({ usrId });
  return parsearPainelMaquinas(html).find((leitura) => leitura.posId === posId) || null;
}

const montarResultado = (leitura, usrId) => ({
  posId: leitura.posId,
  nome: leitura.nomePonto?.slice(0, 255) || null,
  cliente: leitura.cliente || null,
  usrId: leitura.usrId || usrId || null,
  online: Boolean(leitura.online),
  origem: "machine_pay",
});

// Procura o POS ID nas listagens do painel, conta por conta. Se não achar em
// nenhuma conta conhecida, descobre o dono pelo extrato do caixa. Como último
// recurso usa a última leitura salva pelo monitoramento.
export async function buscarLeitorNaMachinePay(posIdBruto) {
  const posId = normalizarPosId(posIdBruto);
  if (!posId) return null;

  const tentadas = new Set();
  let ultimoErro = null;

  for (const usrId of await contasConhecidas()) {
    tentadas.add(usrId);
    try {
      const leitura = await procurarNaConta(posId, usrId);
      if (leitura) return montarResultado(leitura, usrId);
    } catch (error) {
      ultimoErro = error;
    }
  }

  try {
    const usrId = await descobrirUsrPorExtrato(posId);
    if (usrId && !tentadas.has(usrId)) {
      const leitura = await procurarNaConta(posId, usrId);
      if (leitura) {
        await MachinePayConta.findOrCreate({ where: { usrId } });
        return montarResultado(leitura, usrId);
      }
    }
  } catch (error) {
    ultimoErro = error;
  }

  const salvo = await MachinePayStatus.findByPk(posId, { raw: true });
  if (salvo) {
    return {
      posId,
      nome: salvo.nomePonto || null,
      cliente: salvo.cliente || null,
      usrId: salvo.usrId || null,
      online: Boolean(salvo.online),
      origem: "monitoramento",
    };
  }

  if (ultimoErro) throw ultimoErro;
  return null;
}
