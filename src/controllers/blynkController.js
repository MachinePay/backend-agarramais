import { randomUUID } from "node:crypto";
import { Op } from "sequelize";
import { sequelize } from "../database/connection.js";
import { BlynkLeituraDiaria, Loja, LogAtividade } from "../models/index.js";
import {
  ALVOS_REINICIO,
  BlynkServiceError,
  LIMITE_FICHAS_POR_ENVIO,
  PINOS,
  acharDispositivoPorNome,
  blynkConfigurado,
  blynkSimulado,
  fichasPorValor,
  lerPinos,
  liberarFichas,
  limparCacheBlynk,
  listarDispositivos,
  mesesDoAnoBlynk,
  pacotesTrocadora,
  reiniciarTrocadora,
  resumoAtualBlynk,
  resumoMesBlynk,
  statusTrocadora,
  ultimasVendas,
} from "../services/blynk.js";
import { faturamentoDiaSimulado } from "../services/blynkSimulador.js";
import { diaBrasilia, hojeBrasilia } from "../utils/dataBrasilia.js";
import { obterIdsLojasTeste, pedeSemLojasTeste } from "../utils/lojasTeste.js";

// Trocadoras de ficha das lojas no Blynk. Cada trocadora fica ligada a UMA
// loja: a gravada na loja (lojas.blynk_device_id) ou, se não tiver, a que
// casa pelo nome ("Aricanduva" ↔ "Shopping Aricanduva").

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const n = (v) => Number(v) || 0;
const p2 = (v) => String(v).padStart(2, "0");
const ultimoDiaDoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();

const responderErro = (res, err, contexto) => {
  console.error(`[Blynk] ${contexto}:`, err.message);
  const status = err instanceof BlynkServiceError ? err.status : 500;
  return res.status(status).json({
    error: err.message || `Não foi possível ${contexto.toLowerCase()} no Blynk.`,
  });
};

const naoConfigurado = () =>
  new BlynkServiceError(
    "O Blynk ainda não está configurado no servidor (faltam BLYNK_EMAIL e BLYNK_PASSWORD no Render).",
    503,
  );

const resumoLojaInfo = (loja) => ({ id: loja.id, nome: loja.nome, cidade: loja.cidade || null });

const lojasAtivas = () =>
  Loja.findAll({
    where: { ativo: true },
    attributes: ["id", "nome", "cidade", "blynkDeviceId"],
    order: [["nome", "ASC"]],
  });

// Liga cada loja a uma trocadora do Blynk. Devolve
// { porLoja: Map(lojaId -> { dispositivo, vinculo }), semLoja: [dispositivos] }
const ligarLojas = (lojas, dispositivos) => {
  const porId = new Map(dispositivos.map((d) => [String(d.id), d]));
  const porLoja = new Map();
  const usados = new Set();
  for (const l of lojas) {
    if (!l.blynkDeviceId) continue;
    const d = porId.get(String(l.blynkDeviceId));
    porLoja.set(l.id, d ? { dispositivo: d, vinculo: "cadastrado" } : { dispositivo: null, vinculo: "sumiu" });
    if (d) usados.add(String(d.id));
  }
  const livres = dispositivos.filter((d) => !usados.has(String(d.id)));
  for (const l of lojas) {
    if (l.blynkDeviceId) continue;
    const d = acharDispositivoPorNome(l.nome, livres);
    if (d && !usados.has(String(d.id))) {
      porLoja.set(l.id, { dispositivo: d, vinculo: "pelo_nome" });
      usados.add(String(d.id));
    }
  }
  return { porLoja, semLoja: dispositivos.filter((d) => !usados.has(String(d.id))) };
};

const carregarLigacoes = async () => {
  const lojas = await lojasAtivas();
  const dispositivos = await listarDispositivos(lojas.map((l) => ({ id: l.id, nome: l.nome })));
  return { lojas, dispositivos, ...ligarLojas(lojas, dispositivos) };
};

// Trocadora de uma loja: { loja, dispositivo, vinculo }
const resolverTrocadora = async (lojaId) => {
  if (!blynkConfigurado()) throw naoConfigurado();
  const { lojas, porLoja } = await carregarLigacoes();
  const loja = lojas.find((l) => l.id === lojaId) || (await Loja.findByPk(lojaId, { attributes: ["id", "nome", "cidade", "blynkDeviceId"] }));
  if (!loja) throw new BlynkServiceError("Loja não encontrada.", 404);
  const v = porLoja.get(loja.id);
  if (!v?.dispositivo) {
    throw new BlynkServiceError(
      v?.vinculo === "sumiu"
        ? `A trocadora ${loja.blynkDeviceId} cadastrada na loja ${loja.nome} não aparece mais na conta do Blynk.`
        : `A loja ${loja.nome} não está ligada a nenhuma trocadora do Blynk.`,
      404,
    );
  }
  return { loja, dispositivo: v.dispositivo, vinculo: v.vinculo };
};

// Grava (ou sobe) o dia da trocadora. O dia é o da última atualização do
// "Total do dia" (V10), não o do relógio: logo depois da meia-noite a placa
// ainda pode estar com o dia anterior.
const gravarLeitura = async (loja, deviceId, pinos) => {
  const agora = resumoAtualBlynk(pinos);
  const data = diaBrasilia(agora.atualizadoEm || new Date()) || hojeBrasilia();
  await sequelize.query(
    `INSERT INTO blynk_leituras_diarias
       (id, loja_id, device_id, data, total, cartao_pix, dinheiro, qtd_pix, fichas_contador, simulado, "createdAt", "updatedAt")
     VALUES (:id, :lojaId, :deviceId, :data, :total, :cartaoPix, :dinheiro, :qtdPix, :fichas, :simulado, now(), now())
     ON CONFLICT (device_id, data) DO UPDATE SET
       loja_id = EXCLUDED.loja_id,
       total = GREATEST(blynk_leituras_diarias.total, EXCLUDED.total),
       cartao_pix = GREATEST(blynk_leituras_diarias.cartao_pix, EXCLUDED.cartao_pix),
       dinheiro = GREATEST(blynk_leituras_diarias.dinheiro, EXCLUDED.dinheiro),
       qtd_pix = GREATEST(blynk_leituras_diarias.qtd_pix, EXCLUDED.qtd_pix),
       fichas_contador = EXCLUDED.fichas_contador,
       "updatedAt" = now()`,
    {
      replacements: {
        id: randomUUID(),
        lojaId: loja.id,
        deviceId: String(deviceId),
        data,
        total: agora.dia.total,
        cartaoPix: agora.dia.cartaoPix,
        dinheiro: agora.dia.dinheiro,
        qtdPix: Math.round(agora.dia.qtdPix),
        fichas: Math.round(agora.dia.fichasLiberadas),
        simulado: blynkSimulado(),
      },
    },
  );
};

// Teste local: inventa os dias que faltam no período (só com BLYNK_SIMULADO=1)
const preencherHistoricoSimulado = async (itens, inicio, fim) => {
  if (!blynkSimulado()) return;
  const hoje = hojeBrasilia();
  const linhas = [];
  for (const { loja, dispositivo } of itens) {
    for (let d = new Date(`${inicio}T12:00:00Z`); d.toISOString().slice(0, 10) <= fim && d.toISOString().slice(0, 10) < hoje; d.setUTCDate(d.getUTCDate() + 1)) {
      const [a, m, dia] = d.toISOString().slice(0, 10).split("-").map(Number);
      const f = faturamentoDiaSimulado(dispositivo.id, a, m, dia);
      linhas.push({
        lojaId: loja.id,
        deviceId: String(dispositivo.id),
        data: d.toISOString().slice(0, 10),
        total: f.total,
        cartaoPix: f.cartaoPix,
        dinheiro: f.dinheiro,
        qtdPix: f.qtdPix,
        fichasContador: Math.round((f.total / 2.5) * 1.08),
        simulado: true,
      });
    }
  }
  if (linhas.length) await BlynkLeituraDiaria.bulkCreate(linhas, { ignoreDuplicates: true });
};

const lerPeriodo = (req) => {
  const hoje = hojeBrasilia();
  let inicio = String(req.query.inicio || "");
  let fim = String(req.query.fim || "");
  if (!DATA_RE.test(inicio)) inicio = `${hoje.slice(0, 8)}01`;
  if (!DATA_RE.test(fim)) fim = hoje;
  if (fim < inicio) [inicio, fim] = [fim, inicio];
  const dias = (new Date(`${fim}T00:00:00Z`) - new Date(`${inicio}T00:00:00Z`)) / 86400000;
  if (dias > 800) throw new BlynkServiceError("Período grande demais (máximo ~2 anos).", 400);
  return { inicio, fim, hoje };
};

// Faturamento da trocadora no período. Mês inteiro (ou do dia 1 até hoje no
// mês atual) vem do fechamento mensal da placa, que é exato; pedaço de mês
// vem da soma dos dias gravados pelo sistema.
const calcularPeriodo = ({ pinos, leituras, inicio, fim, hoje, precoFicha }) => {
  const [anoAtual, mesAtual] = hoje.split("-").map(Number);
  const meses = mesesDoAnoBlynk(pinos);
  const soma = { total: 0, cartaoPix: 0, dinheiro: 0 };
  const partes = [];
  let diasSemLeitura = 0;

  let [a, m] = inicio.split("-").map(Number);
  const [aFim, mFim] = fim.split("-").map(Number);
  while (a < aFim || (a === aFim && m <= mFim)) {
    const primeiro = `${a}-${p2(m)}-01`;
    const ultimo = `${a}-${p2(m)}-${p2(ultimoDiaDoMes(a, m))}`;
    const de = inicio > primeiro ? inicio : primeiro;
    const ate = fim < ultimo ? fim : ultimo;
    const ehMesAtual = a === anoAtual && m === mesAtual;
    const inteiro = de === primeiro && (ate === ultimo || (ehMesAtual && ate >= hoje));
    const temPino = a === anoAtual && m <= mesAtual;

    let parte;
    if (inteiro && temPino) {
      const mes = meses[m - 1];
      parte = { mes: `${a}-${p2(m)}`, fonte: "mes", total: n(mes.total), cartaoPix: n(mes.cartaoPix), dinheiro: n(mes.dinheiro) };
    } else {
      const doMes = leituras.filter((l) => l.data >= de && l.data <= ate);
      parte = {
        mes: `${a}-${p2(m)}`,
        fonte: "dias",
        total: doMes.reduce((s, l) => s + n(l.total), 0),
        cartaoPix: doMes.reduce((s, l) => s + n(l.cartaoPix), 0),
        dinheiro: doMes.reduce((s, l) => s + n(l.dinheiro), 0),
      };
      const limite = ate < hoje ? ate : hoje;
      if (de <= limite) {
        const diasNoTrecho = Math.round((new Date(`${limite}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000) + 1;
        diasSemLeitura += Math.max(0, diasNoTrecho - doMes.length);
      }
    }
    partes.push(parte);
    soma.total += parte.total;
    soma.cartaoPix += parte.cartaoPix;
    soma.dinheiro += parte.dinheiro;
    m += 1;
    if (m > 12) {
      m = 1;
      a += 1;
    }
  }

  return {
    ...soma,
    fichasAprox: precoFicha > 0 ? Math.round(soma.total / precoFicha) : null,
    partes,
    diasSemLeitura,
    dias: leituras.map((l) => ({
      data: l.data,
      total: n(l.total),
      cartaoPix: n(l.cartaoPix),
      dinheiro: n(l.dinheiro),
      fichasAprox: precoFicha > 0 ? Math.round(n(l.total) / precoFicha) : null,
    })),
  };
};

// Uma rodada de leitura das trocadoras ligadas (painel e leitura automática)
const lerTrocadoras = async (itens) =>
  Promise.all(
    itens.map(async ({ loja, dispositivo, vinculo }) => {
      const base = {
        id: loja.id,
        loja: resumoLojaInfo(loja),
        trocadora: dispositivo
          ? { id: dispositivo.id, nome: dispositivo.nome, status: dispositivo.status, ultimoReporte: dispositivo.ultimoReporte, vinculo }
          : null,
      };
      if (!dispositivo) return { ...base, erro: "A trocadora do Blynk gravada nesta loja não aparece mais na conta do Blynk." };
      try {
        const pinos = await lerPinos(dispositivo.id);
        await gravarLeitura(loja, dispositivo.id, pinos).catch((e) => console.error("[Blynk] gravar leitura:", e.message));
        return { ...base, pinos };
      } catch (err) {
        return { ...base, erro: err.message };
      }
    }),
  );

const itensLigados = (lojas, porLoja) =>
  lojas.filter((l) => porLoja.has(l.id)).map((loja) => ({ loja, ...porLoja.get(loja.id) }));

// Leitura automática (a cada 20 min, ver server.js): guarda o dia de cada
// trocadora para o faturamento por dia em qualquer período.
export const registrarLeiturasBlynk = async () => {
  if (!blynkConfigurado() || blynkSimulado()) return;
  const { lojas, porLoja } = await carregarLigacoes();
  const lidas = await lerTrocadoras(itensLigados(lojas, porLoja).filter((i) => i.dispositivo));
  const falhas = lidas.filter((l) => l.erro).length;
  if (falhas) console.warn(`[Blynk] leitura automática: ${falhas} de ${lidas.length} trocadoras falharam`);
};

// Reinícios em andamento/terminados por loja (memória do servidor): a tela
// acompanha o display da trocadora ao vivo
const reinicios = new Map();

const registrarLog = (req, acao, loja, detalhes) =>
  LogAtividade.create({
    usuarioId: req.usuario?.id,
    acao,
    entidade: "Loja",
    entidadeId: loja.id,
    detalhes: { loja: loja.nome, viaChaveIa: Boolean(req.viaChaveIa), ...detalhes },
    ipAddress: req.ip,
    userAgent: req.get("user-agent"),
  }).catch((err) => console.error("[Blynk] Erro ao gravar log:", err.message));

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
  // GET /blynk/painel?lojaId=&inicio=AAAA-MM-DD&fim=AAAA-MM-DD
  async painel(req, res) {
    try {
      const { inicio, fim, hoje } = lerPeriodo(req);
      if (!blynkConfigurado()) {
        return res.json({
          configurado: false,
          simulado: false,
          periodo: { inicio, fim, hoje },
          trocadoras: [],
          lojasSemTrocadora: [],
          dispositivosSemLoja: [],
          dispositivos: [],
          opcoes: { lojas: [] },
        });
      }

      const { lojas, dispositivos, porLoja, semLoja } = await carregarLigacoes();
      // Dashboard (soma de todas as lojas): lojas de teste ficam de fora
      const lojasTeste = pedeSemLojasTeste(req) ? new Set(await obterIdsLojasTeste()) : new Set();
      const filtradas = lojas.filter(
        (l) => (!req.query.lojaId || l.id === req.query.lojaId) && !lojasTeste.has(String(l.id)),
      );
      const itens = itensLigados(filtradas, porLoja);

      await preencherHistoricoSimulado(itens.filter((i) => i.dispositivo), inicio, fim);
      const lidas = await lerTrocadoras(itens);

      const devices = itens.filter((i) => i.dispositivo).map((i) => String(i.dispositivo.id));
      const leituras = devices.length
        ? await BlynkLeituraDiaria.findAll({
            where: { deviceId: { [Op.in]: devices }, data: { [Op.between]: [inicio, fim] } },
            order: [["data", "ASC"]],
            raw: true,
          })
        : [];

      const trocadoras = lidas.map(({ pinos, ...item }) => {
        const extra = { reinicio: reinicios.get(item.id)?.emAndamento ? { emAndamento: true } : null };
        if (!pinos) return { ...item, ...extra };
        const agora = resumoAtualBlynk(pinos);
        return {
          ...item,
          ...extra,
          estado: statusTrocadora(pinos, item.trocadora),
          agora,
          meses: mesesDoAnoBlynk(pinos),
          pacotes: pacotesTrocadora(pinos),
          precoFicha: agora.precoFicha,
          periodo: calcularPeriodo({
            pinos,
            leituras: leituras.filter((l) => l.deviceId === String(item.trocadora.id)),
            inicio,
            fim,
            hoje,
            precoFicha: agora.precoFicha,
          }),
        };
      });

      const comTrocadora = lojas.filter((l) => porLoja.get(l.id)?.dispositivo);
      return res.json({
        configurado: true,
        simulado: blynkSimulado(),
        periodo: { inicio, fim, hoje },
        trocadoras,
        // Lojas sem trocadora ligada (para ligar na tela, se tiverem)
        lojasSemTrocadora: req.query.lojaId
          ? []
          : lojas.filter((l) => !porLoja.get(l.id)?.dispositivo).map(resumoLojaInfo),
        dispositivosSemLoja: semLoja.map((d) => ({ id: d.id, nome: d.nome, status: d.status })),
        // Todas as trocadoras do Blynk (para trocar a ligação de uma loja)
        dispositivos: dispositivos.map((d) => ({ id: d.id, nome: d.nome, status: d.status })),
        opcoes: { lojas: comTrocadora.map(resumoLojaInfo) },
        lidoEm: new Date(),
      });
    } catch (err) {
      return responderErro(res, err, "Montar o painel do Blynk");
    }
  },

  // GET /blynk/dispositivos: trocadoras da conta + a loja de cada uma
  async listarDispositivos(req, res) {
    try {
      if (!blynkConfigurado()) throw naoConfigurado();
      const { lojas, dispositivos, porLoja } = await carregarLigacoes();
      const lojaDo = new Map();
      for (const l of lojas) {
        const v = porLoja.get(l.id);
        if (v?.dispositivo) lojaDo.set(String(v.dispositivo.id), { loja: l, vinculo: v.vinculo });
      }
      return res.json(
        dispositivos.map((d) => {
          const v = lojaDo.get(String(d.id));
          return { ...d, loja: v ? { id: v.loja.id, nome: v.loja.nome } : null, vinculo: v?.vinculo || null };
        }),
      );
    } catch (err) {
      return responderErro(res, err, "Listar trocadoras");
    }
  },

  // GET /blynk/lojas/:lojaId/resumo?mes=AAAA-MM
  // Valores da trocadora agora (dia, mês, ano, crédito) e, se pedir o mês,
  // o fechamento daquele mês (cartão/pix e dinheiro). Usado no Registrar Dinheiro.
  async resumoLoja(req, res) {
    try {
      const mesRef = lerMesReferencia(req);
      const { loja, dispositivo, vinculo } = await resolverTrocadora(req.params.lojaId);
      const pinos = await lerPinos(dispositivo.id);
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
      const pinos = await lerPinos(dispositivo.id);
      return res.json({ trocadora: dispositivo, pinos: Object.values(pinos) });
    } catch (err) {
      return responderErro(res, err, "Ler os pinos da trocadora");
    }
  },

  // PUT /blynk/lojas/:lojaId/trocadora { deviceId } (null = volta a casar pelo nome)
  // Uma trocadora do Blynk fica em uma loja só: sai de onde estava.
  async vincularTrocadora(req, res) {
    try {
      if (!blynkConfigurado()) throw naoConfigurado();
      const loja = await Loja.findByPk(req.params.lojaId);
      if (!loja) return res.status(404).json({ error: "Loja não encontrada." });

      const deviceId = req.body?.deviceId;
      if (deviceId === null || deviceId === undefined || deviceId === "") {
        await loja.update({ blynkDeviceId: null });
        limparCacheBlynk();
        return res.json({ loja: { id: loja.id, nome: loja.nome }, trocadora: null });
      }

      const { dispositivos } = await carregarLigacoes();
      const dispositivo = dispositivos.find((d) => String(d.id) === String(deviceId));
      if (!dispositivo) {
        return res.status(404).json({ error: "Essa trocadora não está na conta do Blynk." });
      }
      await Loja.update(
        { blynkDeviceId: null },
        { where: { blynkDeviceId: String(dispositivo.id), id: { [Op.ne]: loja.id } } },
      );
      await loja.update({ blynkDeviceId: String(dispositivo.id) });
      limparCacheBlynk();
      registrarLog(req, "BLYNK_LIGAR_TROCADORA", loja, { deviceId: dispositivo.id, nomeNoBlynk: dispositivo.nome });
      return res.json({ loja: { id: loja.id, nome: loja.nome }, trocadora: dispositivo });
    } catch (err) {
      return responderErro(res, err, "Vincular a trocadora");
    }
  },

  // GET /blynk/lojas/:lojaId/ultimas-vendas: o mesmo que "i > Fat > Últimas
  // Vendas" no app, com quantas fichas cada venda soltou
  async ultimasVendas(req, res) {
    try {
      const { loja, dispositivo } = await resolverTrocadora(req.params.lojaId);
      const pinos = await lerPinos(dispositivo.id);
      const offline = Boolean(dispositivo.status && dispositivo.status !== "ONLINE");
      const vendas = offline ? [] : await ultimasVendas(dispositivo.id);
      return res.json({
        loja: { id: loja.id, nome: loja.nome },
        trocadora: dispositivo,
        offline,
        status: statusTrocadora(pinos, dispositivo),
        precoFicha: Number(pinos[PINOS.precoFicha]?.valor ?? 0) / 100,
        pacotes: pacotesTrocadora(pinos),
        vendas: vendas.map((v) => ({ ...v, fichas: fichasPorValor(pinos, v.valor) })),
      });
    } catch (err) {
      return responderErro(res, err, "Ler as últimas vendas da trocadora");
    }
  },

  // POST /blynk/lojas/:lojaId/reiniciar { alvo: maquina|hopper|noteiro, motivo, esperar }
  // Começa o reinício e responde na hora (202); a tela acompanha em GET
  // .../reinicio. Com esperar=true (chave da IA Central) espera terminar.
  async reiniciar(req, res) {
    try {
      const alvo = String(req.body?.alvo || "maquina").toLowerCase();
      if (!ALVOS_REINICIO[alvo]) {
        return res.status(400).json({ error: `Escolha o que reiniciar: ${Object.keys(ALVOS_REINICIO).join(", ")}.` });
      }
      const motivo = String(req.body?.motivo || "").trim().slice(0, 500) || null;
      const { loja, dispositivo } = await resolverTrocadora(req.params.lojaId);
      if (dispositivo.status && dispositivo.status !== "ONLINE") {
        return res.status(409).json({ error: `A trocadora da loja ${loja.nome} está ${dispositivo.status} no Blynk. Não dá para reiniciar remoto.` });
      }
      if (reinicios.get(loja.id)?.emAndamento) {
        return res.status(409).json({ error: "Já tem um reinício em andamento nessa trocadora. Espere terminar." });
      }

      const estado = {
        lojaId: loja.id,
        loja: loja.nome,
        nomeNoBlynk: dispositivo.nome,
        alvo,
        emAndamento: true,
        inicio: new Date(),
        fim: null,
        por: req.usuario?.nome || null,
        simulado: blynkSimulado(),
        linhaDoTempo: [],
        resultado: null,
        erro: null,
      };
      reinicios.set(loja.id, estado);
      const onLcd = (lcd) => {
        const ultima = estado.linhaDoTempo[estado.linhaDoTempo.length - 1];
        if (ultima?.lcd !== lcd) estado.linhaDoTempo.push({ lcd, em: new Date() });
      };

      const tarefa = reiniciarTrocadora({ deviceId: dispositivo.id, alvo, onLcd })
        .then((resultado) => {
          estado.resultado = resultado;
        })
        .catch((err) => {
          estado.erro = err.message;
        })
        .finally(() => {
          estado.emAndamento = false;
          estado.fim = new Date();
          limparCacheBlynk(dispositivo.id);
          registrarLog(req, "BLYNK_REINICIAR", loja, {
            trocadora: dispositivo.nome,
            deviceId: dispositivo.id,
            alvo,
            motivo,
            simulado: estado.simulado,
            erro: estado.erro,
            voltouPronta: estado.resultado?.voltouPronta ?? null,
            linhaDoTempo: estado.linhaDoTempo,
          });
        });

      // A IA Central (chave X-API-Key) sempre esperou a resposta final
      if (req.body?.esperar === true || req.viaChaveIa) {
        await tarefa;
        if (estado.erro) return res.status(502).json({ error: estado.erro, ...estado });
        return res.json({ ok: true, loja: { id: loja.id, nome: loja.nome }, trocadora: dispositivo, ...estado, ...estado.resultado });
      }
      return res.status(202).json(estado);
    } catch (err) {
      return responderErro(res, err, "Reiniciar a trocadora");
    }
  },

  // GET /blynk/lojas/:lojaId/reinicio: como está o último reinício
  async statusReinicio(req, res) {
    return res.json(reinicios.get(req.params.lojaId) || null);
  },

  // POST /blynk/lojas/:lojaId/liberar-fichas { quantidade, motivo }
  async liberarFichas(req, res) {
    try {
      const quantidade = Number(req.body?.quantidade);
      if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > LIMITE_FICHAS_POR_ENVIO) {
        return res.status(400).json({ error: `Informe a quantidade de fichas (1 a ${LIMITE_FICHAS_POR_ENVIO}).` });
      }
      const motivo = String(req.body?.motivo || "").slice(0, 500) || null;

      const { loja, dispositivo } = await resolverTrocadora(req.params.lojaId);
      if (dispositivo.status && dispositivo.status !== "ONLINE") {
        return res.status(409).json({ error: `A trocadora da loja ${loja.nome} está ${dispositivo.status}. Não enviei nada.` });
      }

      const resultado = await liberarFichas({ deviceId: dispositivo.id, quantidade });
      limparCacheBlynk(dispositivo.id);
      registrarLog(req, "BLYNK_LIBERAR_FICHAS", loja, {
        trocadora: dispositivo.nome,
        deviceId: dispositivo.id,
        quantidade,
        motivo,
        resultado,
      });
      return res.json({ ok: true, loja: { id: loja.id, nome: loja.nome }, trocadora: dispositivo, ...resultado });
    } catch (err) {
      return responderErro(res, err, "Liberar fichas");
    }
  },
};

export default blynkController;
