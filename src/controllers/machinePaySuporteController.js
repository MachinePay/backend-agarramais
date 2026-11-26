// Página Machine Pay do usuário SUPORTE: só os leitores (POS ID) que o admin
// liberou no cadastro dele. Pode ver se está online, enviar crédito e ver as
// transações das últimas 24h com o status do pulso. Os endpoints /admin/* são
// usados pelo cadastro do usuário.

import { Op } from "sequelize";
import {
  Loja,
  Maquina,
  MachinePayStatus,
  UsuarioMachinePay,
} from "../models/index.js";
import {
  consultarStatusMachinePay,
  consultarTransacoesMachinePay,
  enviarCreditosMqttMachinePay,
} from "../services/machinePayService.js";
import {
  buscarLeitorNaMachinePay,
  normalizarPosId,
} from "../services/machinePaySuporteService.js";
import { montarPeriodoUltimas24h } from "./machinePayController.js";

// Máximo de crédito por envio do suporte (R$).
const CREDITO_MAXIMO_SUPORTE = 100;

const erroHttp = (status, mensagem) => {
  const error = new Error(mensagem);
  error.status = status;
  return error;
};

async function buscarPermissao(req) {
  const posId = normalizarPosId(req.params.posId);
  const permissao = await UsuarioMachinePay.findOne({
    where: { usuarioId: req.usuario.id, posId },
  });
  if (!permissao) {
    throw erroHttp(403, "Você não tem acesso a este leitor Machine Pay.");
  }
  return permissao;
}

// Máquinas do sistema com o mesmo POS ID (para mostrar código e loja).
async function maquinasPorPosId(posIds) {
  if (!posIds.length) return new Map();
  const maquinas = await Maquina.findAll({
    where: { machinePayPosId: { [Op.in]: posIds } },
    attributes: ["id", "codigo", "nome", "machinePayPosId", "machinePayUsrId", "ativo"],
    include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
  });
  const mapa = new Map();
  for (const maquina of maquinas) {
    const posId = normalizarPosId(maquina.machinePayPosId);
    if (!mapa.has(posId) || maquina.ativo) mapa.set(posId, maquina);
  }
  return mapa;
}

const responderErro = (res, error, padrao) => {
  if (!error.status) console.error(`[MachinePay suporte] ${padrao}:`, error);
  res.status(error.status || 502).json({ error: error.message || padrao });
};

// ---- Suporte ----

export const listarMeusLeitores = async (req, res) => {
  try {
    const permitidos = await UsuarioMachinePay.findAll({
      where: { usuarioId: req.usuario.id },
      order: [["nome", "ASC"]],
      raw: true,
    });
    const maquinas = await maquinasPorPosId(permitidos.map((p) => p.posId));

    res.json(
      permitidos.map((p) => {
        const maquina = maquinas.get(p.posId);
        return {
          posId: p.posId,
          nome: p.nome,
          maquina: maquina
            ? {
                codigo: maquina.codigo,
                nome: maquina.nome,
                lojaNome: maquina.loja?.nome || null,
              }
            : null,
        };
      }),
    );
  } catch (error) {
    responderErro(res, error, "Erro ao listar leitores");
  }
};

export const consultarStatusLeitor = async (req, res) => {
  try {
    const permissao = await buscarPermissao(req);
    const maquinas = await maquinasPorPosId([permissao.posId]);
    const usrId =
      permissao.usrId || maquinas.get(permissao.posId)?.machinePayUsrId || undefined;
    const status = await consultarStatusMachinePay({ posId: permissao.posId, usrId });
    res.json({
      posId: permissao.posId,
      online: Boolean(status.online),
      status: status.status,
      consultadoEm: status.consultadoEm,
    });
  } catch (error) {
    responderErro(res, error, "Erro ao consultar status");
  }
};

export const enviarCreditoLeitor = async (req, res) => {
  try {
    const permissao = await buscarPermissao(req);
    const creditos = Number(req.body?.creditos);
    if (!Number.isFinite(creditos) || creditos <= 0) {
      throw erroHttp(400, "Informe um valor de crédito maior que zero.");
    }
    if (creditos > CREDITO_MAXIMO_SUPORTE) {
      throw erroHttp(400, `O crédito máximo por envio é R$ ${CREDITO_MAXIMO_SUPORTE}.`);
    }

    const resultado = await enviarCreditosMqttMachinePay({
      posId: permissao.posId,
      creditos,
    });
    res.locals.entityId = permissao.id;
    res.json({
      posId: permissao.posId,
      sucesso: resultado.sucesso,
      wsOk: resultado.wsOk,
      creditos: resultado.creditos,
      online: resultado.online,
      idwebhook: resultado.idwebhook,
    });
  } catch (error) {
    responderErro(res, error, "Não foi possível enviar o crédito");
  }
};

// Transações das últimas 24h com o status do pulso (se a máquina consultou o
// pagamento). Sem devolução: isso continua só com o admin.
export const consultarTransacoesLeitor = async (req, res) => {
  try {
    const permissao = await buscarPermissao(req);
    const dados = await consultarTransacoesMachinePay({
      posId: permissao.posId,
      ...montarPeriodoUltimas24h(),
    });
    res.json({
      posId: permissao.posId,
      inicio: dados.inicio,
      fim: dados.fim,
      quantidade: dados.quantidade,
      total: dados.total,
      transacoes: dados.transacoes.map((t) => ({
        id: t.id,
        data: t.data,
        tipo: t.tipo,
        status: t.status,
        valor: t.valor,
        pulsoConsultado: t.pulsoConsultado,
        pulsoStatus: t.pulsoStatus,
        pagamentoReal: t.pagamentoReal,
        jaDevolvido: t.jaDevolvido,
      })),
    });
  } catch (error) {
    responderErro(res, error, "Não foi possível consultar as transações");
  }
};

// ---- Admin (cadastro do usuário SUPORTE) ----

// Todas as máquinas do sistema com POS ID, com o nome do ponto que o
// monitoramento já leu do painel Machine Pay.
export const listarMaquinasCadastradasParaSuporte = async (req, res) => {
  try {
    const maquinas = await Maquina.findAll({
      where: { machinePayPosId: { [Op.ne]: null } },
      attributes: ["id", "codigo", "nome", "machinePayPosId", "machinePayUsrId", "ativo"],
      include: [{ model: Loja, as: "loja", attributes: ["id", "nome"] }],
      order: [["codigo", "ASC"]],
    });
    // Um POS ID aparece uma vez só (se duas máquinas usam o mesmo, vale a ativa).
    const porPosId = new Map();
    for (const m of maquinas) {
      const posId = normalizarPosId(m.machinePayPosId);
      if (posId && (!porPosId.has(posId) || (m.ativo && !porPosId.get(posId).ativo))) {
        porPosId.set(posId, m);
      }
    }
    const comPosId = [...porPosId.values()];
    const status = await MachinePayStatus.findAll({
      where: { posId: comPosId.map((m) => normalizarPosId(m.machinePayPosId)) },
      attributes: ["posId", "nomePonto", "usrId"],
      raw: true,
    });
    const statusPorPosId = new Map(status.map((s) => [s.posId, s]));

    res.json(
      comPosId.map((m) => {
        const posId = normalizarPosId(m.machinePayPosId);
        const s = statusPorPosId.get(posId);
        return {
          maquinaId: m.id,
          posId,
          codigo: m.codigo,
          nomeMaquina: m.nome,
          lojaNome: m.loja?.nome || null,
          ativo: m.ativo,
          nomeMachinePay: s?.nomePonto || null,
          usrId: m.machinePayUsrId || s?.usrId || null,
        };
      }),
    );
  } catch (error) {
    responderErro(res, error, "Erro ao listar máquinas");
  }
};

export const buscarLeitorParaSuporte = async (req, res) => {
  try {
    const posId = normalizarPosId(req.params.posId);
    if (!/^\d{1,50}$/.test(posId)) {
      throw erroHttp(400, "O POS ID deve conter só números.");
    }
    const leitor = await buscarLeitorNaMachinePay(posId);
    if (!leitor) {
      throw erroHttp(404, "POS ID não encontrado na Machine Pay.");
    }
    res.json(leitor);
  } catch (error) {
    responderErro(res, error, "Não foi possível buscar o POS ID na Machine Pay");
  }
};
