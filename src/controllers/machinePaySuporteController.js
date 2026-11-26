// Página Machine Pay do usuário SUPORTE: só os leitores que o admin liberou no
// cadastro dele, da Machine Pay (POS ID) ou da CompactPay (ID da placa). Pode
// ver se está online, enviar crédito e ver as transações das últimas 24h com o
// status do pulso. Os endpoints /admin/* são usados pelo cadastro do usuário.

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
  consultarStatusCompactPay,
  consultarTransacoesCompactPay,
  enviarCreditoCompactPay,
} from "../services/compactPayService.js";
import {
  SISTEMAS,
  buscarLeitor,
  idValido,
  normalizarPosId,
} from "../services/machinePaySuporteService.js";
import { montarPeriodoUltimas24h } from "./machinePayController.js";

// Máximo de crédito por envio do suporte (R$).
const CREDITO_MAXIMO_SUPORTE = 100;
const UM_DIA_MS = 24 * 60 * 60 * 1000;

const erroHttp = (status, mensagem) => {
  const error = new Error(mensagem);
  error.status = status;
  return error;
};

const lerSistema = (valor) => {
  const sistema = String(valor || "").toUpperCase();
  if (!SISTEMAS.includes(sistema)) throw erroHttp(400, "Sistema inválido.");
  return sistema;
};

async function buscarPermissao(req) {
  const sistema = lerSistema(req.params.sistema);
  const posId = normalizarPosId(req.params.posId);
  const permissao = await UsuarioMachinePay.findOne({
    where: { usuarioId: req.usuario.id, sistema, posId },
  });
  const maquina = permissao && (await maquinasPorId(sistema, [posId])).get(posId);
  if (!permissao || !visivel(permissao, maquina)) {
    throw erroHttp(403, "Você não tem acesso a esta máquina.");
  }
  return permissao;
}

const campoId = (sistema) => (sistema === "COMPACT_PAY" ? "compactPayId" : "machinePayPosId");

// Máquina em uso = ativa e numa loja ativa. Desativada (ou de loja
// desativada) não aparece para o suporte.
const emUso = (maquina) => Boolean(maquina.ativo) && maquina.loja?.ativo !== false;

// Liberação visível para o suporte: ID de máquina em uso, ou ID avulso (de
// outro cliente) que não é de nenhuma máquina. ID de máquina desativada ou
// excluída não aparece.
const visivel = (permissao, maquina) =>
  maquina ? emUso(maquina) : permissao.origem !== "MAQUINA";

// Máquinas do sistema com o mesmo ID (para mostrar código e loja). Se duas
// máquinas usam o mesmo ID, vale a que está em uso.
async function maquinasPorId(sistema, ids) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  const campo = campoId(sistema);
  const maquinas = await Maquina.findAll({
    where: { [campo]: { [Op.in]: ids } },
    attributes: ["id", "codigo", "nome", "machinePayPosId", "machinePayUsrId", "compactPayId", "ativo"],
    include: [{ model: Loja, as: "loja", attributes: ["id", "nome", "ativo"] }],
  });
  for (const maquina of maquinas) {
    const id = normalizarPosId(maquina[campo]);
    if (!mapa.has(id) || emUso(maquina)) mapa.set(id, maquina);
  }
  return mapa;
}

const responderErro = (res, error, padrao) => {
  if (!error.status) console.error(`[MachinePay suporte] ${padrao}:`, error);
  res.status(error.status || 502).json({ error: error.message || padrao });
};

// Pulso normalizado para a tela: ok / aguardando / falha / teste.
const pulsoMachinePay = (t) => {
  if (t.pulsoConsultado) return "ok";
  if (/aguard/i.test(t.pulsoStatus || "")) return "aguardando";
  return "falha";
};

const pulsoCompactPay = (pulsoStatus) => {
  const texto = String(pulsoStatus || "");
  if (/^(liberado|pulso_confirmado|fisico)$/.test(texto)) return "ok";
  if (texto.startsWith("falha")) return "falha";
  if (texto === "teste") return "teste";
  return "aguardando";
};

const dataBrasilia = (data) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(data);

// ---- Suporte ----

export const listarMeusLeitores = async (req, res) => {
  try {
    const permitidos = await UsuarioMachinePay.findAll({
      where: { usuarioId: req.usuario.id },
      order: [
        ["favorito", "DESC"],
        ["nome", "ASC"],
      ],
      raw: true,
    });

    const maquinas = {};
    for (const sistema of SISTEMAS) {
      maquinas[sistema] = await maquinasPorId(
        sistema,
        permitidos.filter((p) => p.sistema === sistema).map((p) => p.posId),
      );
    }

    // ID de máquina desativada fica de fora. ID que não é de nenhuma máquina
    // do sistema (adicionado avulso) continua aparecendo.
    const visiveis = permitidos.filter((p) => visivel(p, maquinas[p.sistema]?.get(p.posId)));

    res.json(
      visiveis.map((p) => {
        const maquina = maquinas[p.sistema]?.get(p.posId);
        return {
          sistema: p.sistema,
          posId: p.posId,
          nome: p.nome,
          favorito: Boolean(p.favorito),
          maquina: maquina
            ? { codigo: maquina.codigo, nome: maquina.nome, lojaNome: maquina.loja?.nome || null }
            : null,
        };
      }),
    );
  } catch (error) {
    responderErro(res, error, "Erro ao listar máquinas");
  }
};

// O status da Machine Pay só sai certo com a conta (usr) dona do leitor: com
// outra conta o painel não acha o POS ID e o resultado vira "desconhecido".
// Sem conta conhecida (ou com a conta errada), procura o leitor em todos os
// clientes e guarda a conta achada para as próximas consultas.
async function statusMachinePay(permissao) {
  const posId = permissao.posId;
  let usrId = permissao.usrId;
  if (!usrId) {
    const maquinas = await maquinasPorId("MACHINE_PAY", [posId]);
    const salvo = await MachinePayStatus.findByPk(posId, { attributes: ["usrId"], raw: true });
    usrId = maquinas.get(posId)?.machinePayUsrId || salvo?.usrId || null;
  }

  let status = usrId ? await consultarStatusMachinePay({ posId, usrId }) : null;
  if (!status || status.status === "desconhecido") {
    const leitor = await buscarLeitor("MACHINE_PAY", posId);
    if (leitor?.usrId && leitor.usrId !== usrId) {
      usrId = leitor.usrId;
      status = await consultarStatusMachinePay({ posId, usrId });
    }
  }
  if (usrId && usrId !== permissao.usrId) await permissao.update({ usrId });

  return (
    status || {
      online: false,
      status: "desconhecido",
      consultadoEm: new Date().toISOString(),
    }
  );
}

export const consultarStatusLeitor = async (req, res) => {
  try {
    const permissao = await buscarPermissao(req);
    let status;
    if (permissao.sistema === "COMPACT_PAY") {
      status = await consultarStatusCompactPay({ compactPayId: permissao.posId });
    } else {
      status = await statusMachinePay(permissao);
    }
    res.json({
      sistema: permissao.sistema,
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

    let sucesso;
    if (permissao.sistema === "COMPACT_PAY") {
      const resultado = await enviarCreditoCompactPay({
        compactPayId: permissao.posId,
        valor: creditos,
      });
      sucesso = resultado.sucesso;
    } else {
      const resultado = await enviarCreditosMqttMachinePay({
        posId: permissao.posId,
        creditos,
      });
      sucesso = resultado.sucesso;
    }

    res.locals.entityId = permissao.id;
    res.json({ sistema: permissao.sistema, posId: permissao.posId, sucesso, creditos });
  } catch (error) {
    responderErro(res, error, "Não foi possível enviar o crédito");
  }
};

// Favoritar / desfavoritar: favoritos aparecem no topo e destacados.
export const favoritarLeitor = async (req, res) => {
  try {
    const permissao = await buscarPermissao(req);
    await permissao.update({ favorito: Boolean(req.body?.favorito) });
    res.json({ sistema: permissao.sistema, posId: permissao.posId, favorito: permissao.favorito });
  } catch (error) {
    responderErro(res, error, "Não foi possível favoritar");
  }
};

// Transações das últimas 24h com o status do pulso. Sem devolução: isso
// continua só com o admin.
export const consultarTransacoesLeitor = async (req, res) => {
  try {
    const permissao = await buscarPermissao(req);
    let transacoes;

    if (permissao.sistema === "COMPACT_PAY") {
      const agora = new Date();
      const limite = agora.getTime() - UM_DIA_MS;
      const dados = await consultarTransacoesCompactPay({
        compactPayId: permissao.posId,
        inicio: dataBrasilia(new Date(limite)),
        fim: dataBrasilia(agora),
      });
      transacoes = dados.transacoes
        .filter((t) => !t.data || new Date(t.data).getTime() >= limite)
        .map((t) => ({
          id: t.id,
          data: t.data,
          tipo: t.tipo,
          valor: t.valor,
          pulso: pulsoCompactPay(t.pulsoStatus),
          pulsoStatus: t.pulsoStatus,
          jaDevolvido: t.jaDevolvido,
        }));
    } else {
      const dados = await consultarTransacoesMachinePay({
        posId: permissao.posId,
        ...montarPeriodoUltimas24h(),
      });
      transacoes = dados.transacoes.map((t) => ({
        id: t.id,
        data: t.data,
        tipo: t.tipo,
        valor: t.valor,
        pulso: pulsoMachinePay(t),
        pulsoStatus: t.pulsoStatus,
        jaDevolvido: t.jaDevolvido,
      }));
    }

    transacoes.sort((a, b) => new Date(b.data || 0) - new Date(a.data || 0));
    res.json({
      sistema: permissao.sistema,
      posId: permissao.posId,
      quantidade: transacoes.length,
      transacoes,
    });
  } catch (error) {
    responderErro(res, error, "Não foi possível consultar as transações");
  }
};

// ---- Admin (cadastro do usuário SUPORTE) ----

// Máquinas em uso (ativas, em loja ativa) com POS ID da Machine Pay ou ID da
// CompactPay. O nome da Machine Pay vem da última leitura do monitoramento.
// "desativados" = IDs que só existem em máquinas desativadas: o cadastro tira
// esses IDs da seleção do suporte.
export const listarMaquinasCadastradasParaSuporte = async (req, res) => {
  try {
    const maquinas = await Maquina.findAll({
      where: {
        [Op.or]: [
          { machinePayPosId: { [Op.ne]: null } },
          { compactPayId: { [Op.ne]: null } },
        ],
      },
      attributes: ["id", "codigo", "nome", "machinePayPosId", "machinePayUsrId", "compactPayId", "ativo"],
      include: [{ model: Loja, as: "loja", attributes: ["id", "nome", "ativo"] }],
      order: [["codigo", "ASC"]],
    });

    const chavesDaMaquina = (m) =>
      [
        normalizarPosId(m.machinePayPosId) && `MACHINE_PAY:${normalizarPosId(m.machinePayPosId)}`,
        normalizarPosId(m.compactPayId) && `COMPACT_PAY:${normalizarPosId(m.compactPayId)}`,
      ].filter(Boolean);
    const chavesEmUso = new Set(maquinas.filter(emUso).flatMap(chavesDaMaquina));
    const desativados = [
      ...new Set(
        maquinas
          .filter((m) => !emUso(m))
          .flatMap(chavesDaMaquina)
          .filter((chave) => !chavesEmUso.has(chave)),
      ),
    ];

    const posIdsMachinePay = maquinas
      .map((m) => normalizarPosId(m.machinePayPosId))
      .filter(Boolean);
    const status = await MachinePayStatus.findAll({
      where: { posId: posIdsMachinePay },
      attributes: ["posId", "nomePonto", "usrId"],
      raw: true,
    });
    const statusPorPosId = new Map(status.map((s) => [s.posId, s]));

    // Uma entrada por sistema + ID (se duas máquinas usam o mesmo, vale a ativa).
    const itens = new Map();
    const adicionar = (item, ativo) => {
      const chave = `${item.sistema}:${item.posId}`;
      if (!itens.has(chave) || (ativo && !itens.get(chave).ativo)) itens.set(chave, item);
    };

    for (const m of maquinas.filter(emUso)) {
      const base = {
        maquinaId: m.id,
        codigo: m.codigo,
        nomeMaquina: m.nome,
        lojaNome: m.loja?.nome || null,
        ativo: m.ativo,
      };
      const posId = normalizarPosId(m.machinePayPosId);
      if (posId) {
        const s = statusPorPosId.get(posId);
        adicionar(
          {
            ...base,
            sistema: "MACHINE_PAY",
            posId,
            nomeExterno: s?.nomePonto || null,
            usrId: m.machinePayUsrId || s?.usrId || null,
          },
          m.ativo,
        );
      }
      const compactPayId = normalizarPosId(m.compactPayId);
      if (compactPayId) {
        adicionar(
          { ...base, sistema: "COMPACT_PAY", posId: compactPayId, nomeExterno: null, usrId: null },
          m.ativo,
        );
      }
    }

    res.json({ maquinas: [...itens.values()], desativados });
  } catch (error) {
    responderErro(res, error, "Erro ao listar máquinas");
  }
};

export const buscarLeitorParaSuporte = async (req, res) => {
  try {
    const sistema = lerSistema(req.params.sistema);
    const id = normalizarPosId(req.params.posId);
    if (!idValido(sistema, id)) {
      throw erroHttp(
        400,
        sistema === "COMPACT_PAY" ? "ID da CompactPay inválido." : "O POS ID deve conter só números.",
      );
    }
    const leitor = await buscarLeitor(sistema, id);
    if (!leitor) {
      throw erroHttp(
        404,
        sistema === "COMPACT_PAY"
          ? "ID não encontrado na CompactPay."
          : "POS ID não encontrado em nenhum cliente da Machine Pay.",
      );
    }
    res.json(leitor);
  } catch (error) {
    responderErro(res, error, "Não foi possível buscar o ID");
  }
};
