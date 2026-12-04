import { Loja, LogAtividade } from "../models/index.js";
import {
  ALVOS_REINICIO,
  BlynkServiceError,
  LIMITE_FICHAS_POR_ENVIO,
  fichasPorValor,
  pacotesTrocadora,
  reiniciarTrocadoraBlynk,
  statusTrocadora,
  ultimasVendasBlynk,
  acharDispositivoPorNome,
  lerDatastreamsBlynk,
  liberarFichasBlynk,
  listarDispositivosBlynk,
  resumoAtualBlynk,
  resumoMesBlynk,
} from "../services/blynkService.js";

const responderErro = (res, err, contexto) => {
  console.error(`[Blynk] ${contexto}:`, err.message);
  const status = err instanceof BlynkServiceError ? err.status : 500;
  return res.status(status).json({
    error: err.message || `Não foi possível ${contexto.toLowerCase()} no Blynk.`,
  });
};

// Trocadora da loja: a cadastrada na loja (blynkDeviceId) ou a que casa pelo
// nome. Devolve { loja, dispositivo, vinculo }.
const resolverTrocadora = async (lojaId) => {
  const loja = await Loja.findByPk(lojaId, {
    attributes: ["id", "nome", "blynkDeviceId"],
  });
  if (!loja) throw new BlynkServiceError("Loja não encontrada.", 404);

  const dispositivos = await listarDispositivosBlynk();
  if (loja.blynkDeviceId) {
    const dispositivo = dispositivos.find(
      (d) => String(d.id) === String(loja.blynkDeviceId),
    );
    if (!dispositivo) {
      throw new BlynkServiceError(
        `A trocadora ${loja.blynkDeviceId} cadastrada na loja não aparece na conta do Blynk.`,
        404,
      );
    }
    return { loja, dispositivo, vinculo: "cadastrado" };
  }

  const dispositivo = acharDispositivoPorNome(loja.nome, dispositivos);
  if (!dispositivo) {
    throw new BlynkServiceError(
      `Não achei a trocadora da loja "${loja.nome}" no Blynk. Vincule em PUT /blynk/lojas/${loja.id}/trocadora com o deviceId (veja GET /blynk/dispositivos).`,
      404,
    );
  }
  return { loja, dispositivo, vinculo: "pelo_nome" };
};

const lerMesReferencia = (req) => {
  const texto = String(req.query.mes || "");
  if (texto) {
    const m = texto.match(/^(\d{4})-(\d{2})$/);
    if (!m) throw new BlynkServiceError("Use mes=AAAA-MM.", 400);
    return { ano: Number(m[1]), mes: Number(m[2]) };
  }
  // Também aceita inicio/fim (como a tela de Registrar Dinheiro manda): vale
  // o mês do início.
  const inicio = String(req.query.inicio || "");
  const m = inicio.match(/^(\d{4})-(\d{2})/);
  return m ? { ano: Number(m[1]), mes: Number(m[2]) } : null;
};

const blynkController = {
  // GET /blynk/dispositivos: trocadoras da conta + a loja de cada uma
  async listarDispositivos(req, res) {
    try {
      const [dispositivos, lojas] = await Promise.all([
        listarDispositivosBlynk(),
        Loja.findAll({
          where: { ativo: true },
          attributes: ["id", "nome", "blynkDeviceId"],
        }),
      ]);
      const resultado = dispositivos.map((d) => {
        const cadastrada = lojas.find(
          (l) => String(l.blynkDeviceId || "") === String(d.id),
        );
        const pelonome = cadastrada
          ? null
          : lojas.find(
              (l) =>
                !l.blynkDeviceId &&
                acharDispositivoPorNome(l.nome, dispositivos)?.id === d.id,
            );
        const loja = cadastrada || pelonome;
        return {
          ...d,
          loja: loja ? { id: loja.id, nome: loja.nome } : null,
          vinculo: cadastrada ? "cadastrado" : pelonome ? "pelo_nome" : null,
        };
      });
      return res.json(resultado);
    } catch (err) {
      return responderErro(res, err, "Listar trocadoras");
    }
  },

  // GET /blynk/lojas/:lojaId/resumo?mes=AAAA-MM
  // Valores da trocadora agora (dia, mês, ano, crédito) e, se pedir o mês,
  // o fechamento daquele mês (cartão/pix e dinheiro).
  async resumoLoja(req, res) {
    try {
      const mesRef = lerMesReferencia(req);
      const { loja, dispositivo, vinculo } = await resolverTrocadora(
        req.params.lojaId,
      );
      const pinos = await lerDatastreamsBlynk(dispositivo.id);
      return res.json({
        fonte: "blynk",
        loja: { id: loja.id, nome: loja.nome },
        trocadora: { ...dispositivo, vinculo },
        agora: resumoAtualBlynk(pinos),
        mesReferencia: mesRef ? resumoMesBlynk(pinos, mesRef) : null,
      });
    } catch (err) {
      return responderErro(res, err, "Consultar a trocadora");
    }
  },

  // GET /blynk/lojas/:lojaId/pinos: todos os datastreams (diagnóstico)
  async pinosLoja(req, res) {
    try {
      const { dispositivo } = await resolverTrocadora(req.params.lojaId);
      const pinos = await lerDatastreamsBlynk(dispositivo.id);
      return res.json({ trocadora: dispositivo, pinos: Object.values(pinos) });
    } catch (err) {
      return responderErro(res, err, "Ler os pinos da trocadora");
    }
  },

  // PUT /blynk/lojas/:lojaId/trocadora { deviceId } (null desvincula)
  async vincularTrocadora(req, res) {
    try {
      const loja = await Loja.findByPk(req.params.lojaId);
      if (!loja) return res.status(404).json({ error: "Loja não encontrada." });

      const deviceId = req.body?.deviceId;
      if (deviceId === null || deviceId === "") {
        await loja.update({ blynkDeviceId: null });
        return res.json({ loja: { id: loja.id, nome: loja.nome }, trocadora: null });
      }

      const dispositivos = await listarDispositivosBlynk();
      const dispositivo = dispositivos.find((d) => String(d.id) === String(deviceId));
      if (!dispositivo) {
        return res
          .status(404)
          .json({ error: "Esse deviceId não está na conta do Blynk." });
      }
      await loja.update({ blynkDeviceId: String(dispositivo.id) });
      return res.json({ loja: { id: loja.id, nome: loja.nome }, trocadora: dispositivo });
    } catch (err) {
      return responderErro(res, err, "Vincular a trocadora");
    }
  },

  // GET /blynk/lojas/:lojaId/ultimas-vendas: o mesmo que "i > Fat > Últimas
  // Vendas" no app, mais o estado da trocadora (PRONTA = funcionando) e os
  // pacotes (preço -> fichas) para saber quantas fichas cada venda soltaria.
  async ultimasVendas(req, res) {
    try {
      const { loja, dispositivo } = await resolverTrocadora(req.params.lojaId);
      const pinos = await lerDatastreamsBlynk(dispositivo.id);
      const status = statusTrocadora(pinos, dispositivo);
      const vendas = dispositivo.status && dispositivo.status !== "ONLINE"
        ? []
        : await ultimasVendasBlynk(dispositivo.id);
      return res.json({
        loja: { id: loja.id, nome: loja.nome },
        trocadora: dispositivo,
        status,
        precoFicha: Number(pinos[84]?.valor ?? 0) / 100,
        pacotes: pacotesTrocadora(pinos),
        vendas: vendas.map((v) => ({ ...v, fichas: fichasPorValor(pinos, v.valor) })),
      });
    } catch (err) {
      return responderErro(res, err, "Ler as últimas vendas da trocadora");
    }
  },

  // POST /blynk/lojas/:lojaId/reiniciar { alvo: "maquina" | "hopper" | "noteiro", motivo }
  async reiniciar(req, res) {
    try {
      const alvo = String(req.body?.alvo || "maquina").toLowerCase();
      if (!ALVOS_REINICIO[alvo]) {
        return res.status(400).json({ error: `alvo deve ser: ${Object.keys(ALVOS_REINICIO).join(", ")}` });
      }
      const motivo = String(req.body?.motivo || "").slice(0, 500) || null;
      const { loja, dispositivo } = await resolverTrocadora(req.params.lojaId);
      if (dispositivo.status && dispositivo.status !== "ONLINE") {
        return res.status(409).json({ error: `A trocadora da loja ${loja.nome} está ${dispositivo.status}. Não dá para reiniciar remoto.` });
      }
      const resultado = await reiniciarTrocadoraBlynk({ deviceId: dispositivo.id, alvo });
      await LogAtividade.create({
        usuarioId: req.usuario?.id,
        acao: "BLYNK_REINICIAR",
        entidade: "Loja",
        entidadeId: loja.id,
        detalhes: { loja: loja.nome, trocadora: dispositivo.nome, deviceId: dispositivo.id, alvo, motivo, viaChaveIa: Boolean(req.viaChaveIa), resultado },
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      }).catch((err) => console.error("[Blynk] Erro ao gravar log:", err.message));
      return res.json({ ok: true, loja: { id: loja.id, nome: loja.nome }, trocadora: dispositivo, ...resultado });
    } catch (err) {
      return responderErro(res, err, "Reiniciar a trocadora");
    }
  },

  // POST /blynk/lojas/:lojaId/liberar-fichas { quantidade, motivo }
  async liberarFichas(req, res) {
    try {
      const quantidade = Number(req.body?.quantidade);
      if (
        !Number.isInteger(quantidade) ||
        quantidade < 1 ||
        quantidade > LIMITE_FICHAS_POR_ENVIO
      ) {
        return res.status(400).json({
          error: `Informe a quantidade de fichas (1 a ${LIMITE_FICHAS_POR_ENVIO}).`,
        });
      }
      const motivo = String(req.body?.motivo || "").slice(0, 500) || null;

      const { loja, dispositivo } = await resolverTrocadora(req.params.lojaId);
      if (dispositivo.status && dispositivo.status !== "ONLINE") {
        return res.status(409).json({
          error: `A trocadora da loja ${loja.nome} está ${dispositivo.status}. Não enviei nada.`,
        });
      }

      const resultado = await liberarFichasBlynk({
        deviceId: dispositivo.id,
        quantidade,
      });

      await LogAtividade.create({
        usuarioId: req.usuario?.id,
        acao: "BLYNK_LIBERAR_FICHAS",
        entidade: "Loja",
        entidadeId: loja.id,
        detalhes: {
          loja: loja.nome,
          trocadora: dispositivo.nome,
          deviceId: dispositivo.id,
          quantidade,
          motivo,
          viaChaveIa: Boolean(req.viaChaveIa),
          resultado,
        },
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
      }).catch((err) => console.error("[Blynk] Erro ao gravar log:", err.message));

      return res.json({
        ok: true,
        loja: { id: loja.id, nome: loja.nome },
        trocadora: dispositivo,
        ...resultado,
      });
    } catch (err) {
      return responderErro(res, err, "Liberar fichas");
    }
  },
};

export default blynkController;
