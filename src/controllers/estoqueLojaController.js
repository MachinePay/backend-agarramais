import { EstoqueLoja, Loja, Produto } from "../models/index.js";
import { registrarAuditoriaEstoque } from "../utils/auditoriaEstoque.js";

// Listar estoque de uma loja
export const listarEstoqueLoja = async (req, res) => {
  try {
    const { lojaId } = req.params;

    const estoque = await EstoqueLoja.findAll({
      where: { lojaId },
      include: [
        {
          model: Produto,
          as: "produto",
          attributes: ["id", "nome", "codigo", "emoji", "estoqueMinimo"],
        },
      ],
      order: [["createdAt", "DESC"]],
    });

    res.json(estoque);
  } catch (error) {
    console.error("Erro ao listar estoque da loja:", error);
    res.status(500).json({ error: "Erro ao listar estoque da loja" });
  }
};

// Atualizar estoque de um produto na loja
export const atualizarEstoqueLoja = async (req, res) => {
  try {
    const { lojaId, produtoId } = req.params;
    const { quantidade, estoqueMinimo } = req.body;

    console.log("🔄 [atualizarEstoqueLoja] Recebendo atualização:", {
      lojaId,
      produtoId,
      quantidade,
      estoqueMinimo,
    });

    if (quantidade === undefined) {
      return res.status(400).json({ error: "Quantidade é obrigatória" });
    }

    if (quantidade < 0) {
      console.log(
        "❌ [atualizarEstoqueLoja] Quantidade negativa rejeitada:",
        quantidade
      );
      return res
        .status(400)
        .json({ error: "Quantidade não pode ser negativa" });
    }

    // Verificar se loja e produto existem
    const loja = await Loja.findByPk(lojaId);
    if (!loja) {
      console.log("❌ [atualizarEstoqueLoja] Loja não encontrada:", lojaId);
      return res.status(404).json({ error: "Loja não encontrada" });
    }

    const produto = await Produto.findByPk(produtoId);
    if (!produto) {
      console.log(
        "❌ [atualizarEstoqueLoja] Produto não encontrado:",
        produtoId
      );
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    // Buscar ou criar registro de estoque
    const [estoque, created] = await EstoqueLoja.findOrCreate({
      where: { lojaId, produtoId },
      defaults: {
        quantidade,
        estoqueMinimo: estoqueMinimo !== undefined ? estoqueMinimo : 0,
      },
    });

    console.log("📦 [atualizarEstoqueLoja] Estoque atual:", {
      id: estoque.id,
      quantidadeAtual: estoque.quantidade,
      created,
    });

    if (!created) {
      const quantidadeAnterior = estoque.quantidade;
      const estoqueMinimoAnterior = estoque.estoqueMinimo;
      // Atualizar se já existe
      estoque.quantidade = quantidade;
      if (estoqueMinimo !== undefined) {
        estoque.estoqueMinimo = estoqueMinimo;
      }
      await estoque.save();
      await registrarAuditoriaEstoque({
        req,
        lojaId,
        produtoId,
        quantidadeAnterior,
        quantidadeNova: quantidade,
        estoqueMinimoAnterior,
        estoqueMinimoNovo: estoque.estoqueMinimo,
        entidadeId: estoque.id,
      });

      console.log("✅ [atualizarEstoqueLoja] Estoque atualizado:", {
        quantidadeAnterior,
        quantidadeNova: quantidade,
        diferenca: quantidade - quantidadeAnterior,
      });
    } else {
      await registrarAuditoriaEstoque({
        req,
        lojaId,
        produtoId,
        quantidadeAnterior: 0,
        quantidadeNova: quantidade,
        estoqueMinimoAnterior: 0,
        estoqueMinimoNovo: estoque.estoqueMinimo,
        entidadeId: estoque.id,
        observacao: "Criacao manual do estoque",
      });
      console.log("✨ [atualizarEstoqueLoja] Novo estoque criado:", {
        quantidade,
        estoqueMinimo,
      });
    }

    // Retornar com dados do produto
    const estoqueAtualizado = await EstoqueLoja.findByPk(estoque.id, {
      include: [
        {
          model: Produto,
          as: "produto",
          attributes: ["id", "nome", "codigo", "emoji", "estoqueMinimo"],
        },
      ],
    });

    res.json({
      message: created
        ? "Estoque criado com sucesso"
        : "Estoque atualizado com sucesso",
      estoque: estoqueAtualizado,
    });
  } catch (error) {
    console.error("Erro ao atualizar estoque da loja:", error);
    res.status(500).json({ error: "Erro ao atualizar estoque da loja" });
  }
};

// Criar ou atualizar produto único (usado pelo Dashboard)
export const criarOuAtualizarProdutoEstoque = async (req, res) => {
  try {
    const { lojaId } = req.params;
    const { produtoId, quantidade, estoqueMinimo } = req.body;

    console.log("🔄 [criarOuAtualizarProdutoEstoque] Recebendo requisição:", {
      lojaId,
      produtoId,
      quantidade,
      estoqueMinimo,
    });

    if (!produtoId) {
      return res.status(400).json({ error: "produtoId é obrigatório" });
    }

    if (quantidade === undefined) {
      return res.status(400).json({ error: "quantidade é obrigatória" });
    }

    if (quantidade < 0) {
      console.log(
        "❌ [criarOuAtualizarProdutoEstoque] Quantidade negativa rejeitada:",
        quantidade
      );
      return res
        .status(400)
        .json({ error: "Quantidade não pode ser negativa" });
    }

    // Verificar se loja existe
    const loja = await Loja.findByPk(lojaId);
    if (!loja) {
      console.log(
        "❌ [criarOuAtualizarProdutoEstoque] Loja não encontrada:",
        lojaId
      );
      return res.status(404).json({ error: "Loja não encontrada" });
    }

    // Verificar se produto existe
    const produto = await Produto.findByPk(produtoId);
    if (!produto) {
      console.log(
        "❌ [criarOuAtualizarProdutoEstoque] Produto não encontrado:",
        produtoId
      );
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    // Buscar ou criar registro de estoque
    const [estoque, created] = await EstoqueLoja.findOrCreate({
      where: { lojaId, produtoId },
      defaults: {
        quantidade,
        estoqueMinimo: estoqueMinimo !== undefined ? estoqueMinimo : 0,
      },
    });

    console.log("📦 [criarOuAtualizarProdutoEstoque] Estoque encontrado:", {
      id: estoque.id,
      quantidadeAtual: estoque.quantidade,
      created,
    });

    if (!created) {
      const quantidadeAnterior = estoque.quantidade;
      const estoqueMinimoAnterior = estoque.estoqueMinimo;
      // Atualizar se já existe
      estoque.quantidade = quantidade;
      if (estoqueMinimo !== undefined) {
        estoque.estoqueMinimo = estoqueMinimo;
      }
      await estoque.save();
      await registrarAuditoriaEstoque({
        req,
        lojaId,
        produtoId,
        quantidadeAnterior,
        quantidadeNova: quantidade,
        estoqueMinimoAnterior,
        estoqueMinimoNovo: estoque.estoqueMinimo,
        entidadeId: estoque.id,
      });

      console.log("✅ [criarOuAtualizarProdutoEstoque] Estoque atualizado:", {
        quantidadeAnterior,
        quantidadeNova: quantidade,
        diferenca: quantidade - quantidadeAnterior,
      });
    } else {
      await registrarAuditoriaEstoque({
        req,
        lojaId,
        produtoId,
        quantidadeAnterior: 0,
        quantidadeNova: quantidade,
        estoqueMinimoAnterior: 0,
        estoqueMinimoNovo: estoque.estoqueMinimo,
        entidadeId: estoque.id,
        observacao: "Criacao manual do estoque",
      });
      console.log("✨ [criarOuAtualizarProdutoEstoque] Novo estoque criado:", {
        quantidade,
        estoqueMinimo,
      });
    }

    // Retornar com dados do produto
    const estoqueAtualizado = await EstoqueLoja.findByPk(estoque.id, {
      include: [
        {
          model: Produto,
          as: "produto",
          attributes: ["id", "nome", "codigo", "emoji", "estoqueMinimo"],
        },
      ],
    });

    res.json({
      message: created
        ? "Estoque criado com sucesso"
        : "Estoque atualizado com sucesso",
      estoque: estoqueAtualizado,
    });
  } catch (error) {
    console.error("Erro ao criar/atualizar produto no estoque:", error);
    res.status(500).json({ error: "Erro ao processar estoque" });
  }
};

// Atualizar múltiplos produtos de uma vez
export const atualizarVariosEstoques = async (req, res) => {
  try {
    const { lojaId } = req.params;

    console.log("=== ATUALIZAR VÁRIOS ESTOQUES ===");
    console.log("LojaId:", lojaId);
    console.log("req.body completo:", JSON.stringify(req.body, null, 2));

    const { estoques } = req.body; // Array de { produtoId, quantidade, estoqueMinimo }
    console.log("Estoques recebidos:", JSON.stringify(estoques, null, 2));

    if (!Array.isArray(estoques) || estoques.length === 0) {
      return res.status(400).json({ error: "Array de estoques é obrigatório" });
    }

    // Verificar se loja existe
    const loja = await Loja.findByPk(lojaId);
    if (!loja) {
      return res.status(404).json({ error: "Loja não encontrada" });
    }

    const resultados = [];
    const erros = [];

    for (const item of estoques) {
      const { produtoId, quantidade, estoqueMinimo } = item;

      if (!produtoId || quantidade === undefined) {
        console.log("Item inválido ignorado:", item);
        continue; // Pular itens inválidos
      }

      try {
        // Verificar se produto existe
        const produto = await Produto.findByPk(produtoId);
        if (!produto) {
          console.log(`Produto ${produtoId} não encontrado`);
          erros.push({ produtoId, erro: "Produto não encontrado" });
          continue;
        }

        const [estoque, created] = await EstoqueLoja.findOrCreate({
          where: { lojaId, produtoId },
          defaults: {
            quantidade,
            estoqueMinimo: estoqueMinimo !== undefined ? estoqueMinimo : 0,
          },
        });

        if (!created) {
          const quantidadeAnterior = estoque.quantidade;
          const estoqueMinimoAnterior = estoque.estoqueMinimo;
          estoque.quantidade = quantidade;
          if (estoqueMinimo !== undefined) {
            estoque.estoqueMinimo = estoqueMinimo;
          }
          await estoque.save();
          await registrarAuditoriaEstoque({
            req,
            lojaId,
            produtoId,
            quantidadeAnterior,
            quantidadeNova: quantidade,
            estoqueMinimoAnterior,
            estoqueMinimoNovo: estoque.estoqueMinimo,
            entidadeId: estoque.id,
          });
        } else {
          await registrarAuditoriaEstoque({
            req,
            lojaId,
            produtoId,
            quantidadeAnterior: 0,
            quantidadeNova: quantidade,
            estoqueMinimoAnterior: 0,
            estoqueMinimoNovo: estoque.estoqueMinimo,
            entidadeId: estoque.id,
            observacao: "Criacao manual do estoque",
          });
        }

        console.log(`Estoque ${created ? "criado" : "atualizado"}:`, {
          produtoId,
          quantidade: estoque.quantidade,
          estoqueMinimo: estoque.estoqueMinimo,
        });

        resultados.push(estoque);
      } catch (itemError) {
        console.error(`Erro ao processar produto ${produtoId}:`, itemError);
        erros.push({
          produtoId,
          erro: itemError.message || "Erro desconhecido",
        });
      }
    }

    console.log(
      `Processados: ${resultados.length} sucessos, ${erros.length} erros`
    );

    res.json({
      message: `${resultados.length} estoques atualizados com sucesso`,
      estoques: resultados,
      erros: erros.length > 0 ? erros : undefined,
    });
  } catch (error) {
    console.error("Erro ao atualizar vários estoques:", error);
    res.status(500).json({
      error: "Erro ao atualizar estoques",
      details: error.message,
    });
  }
};

// Deletar item do estoque
export const deletarEstoqueLoja = async (req, res) => {
  try {
    const { lojaId, produtoId } = req.params;

    const estoque = await EstoqueLoja.findOne({
      where: { lojaId, produtoId },
    });

    if (!estoque) {
      return res.status(404).json({ error: "Estoque não encontrado" });
    }

    await registrarAuditoriaEstoque({
      req,
      lojaId,
      produtoId,
      acao: "REMOCAO_MANUAL_ESTOQUE",
      quantidadeAnterior: estoque.quantidade,
      quantidadeNova: 0,
      estoqueMinimoAnterior: estoque.estoqueMinimo,
      estoqueMinimoNovo: 0,
      entidadeId: estoque.id,
      observacao: "Remocao manual do item de estoque",
    });

    await estoque.destroy();

    res.json({ message: "Estoque removido com sucesso" });
  } catch (error) {
    console.error("Erro ao deletar estoque:", error);
    res.status(500).json({ error: "Erro ao deletar estoque" });
  }
};

// Obter alertas de estoque baixo
// Alertas de estoque baixo. Mínimo: o da loja ou, sem ele, o do produto.
// Só gera alerta quando há mínimo definido e a quantidade chegou nele (sem
// mínimo, estoque zerado não é alerta). Mais críticos primeiro.
const montarAlertasEstoque = (estoques) =>
  estoques
    .map((est) => {
      const minimo = Number(est.estoqueMinimo) > 0 ? Number(est.estoqueMinimo) : Number(est.produto?.estoqueMinimo) || 0;
      return { est, minimo };
    })
    .filter(({ est, minimo }) => est.produto && minimo > 0 && Number(est.quantidade) <= minimo)
    .map(({ est, minimo }) => ({
      lojaId: est.lojaId,
      lojaNome: est.loja?.nome || null,
      produtoId: est.produtoId,
      produto: { id: est.produto.id, nome: est.produto.nome, codigo: est.produto.codigo, emoji: est.produto.emoji },
      quantidade: Number(est.quantidade),
      estoqueMinimo: minimo,
      loja: est.loja ? { id: est.loja.id, nome: est.loja.nome } : null,
    }))
    .sort((a, b) => a.quantidade / a.estoqueMinimo - b.quantidade / b.estoqueMinimo);

const incluirAlerta = [
  { model: Produto, as: "produto", attributes: ["id", "nome", "codigo", "emoji", "estoqueMinimo"] },
  { model: Loja, as: "loja", attributes: ["id", "nome"] },
];

export const alertasEstoqueLoja = async (req, res) => {
  try {
    const estoques = await EstoqueLoja.findAll({
      where: { lojaId: req.params.lojaId, ativo: true },
      include: incluirAlerta,
    });
    const alertas = montarAlertasEstoque(estoques);
    res.json({ total: alertas.length, alertas });
  } catch (error) {
    console.error("Erro ao buscar alertas de estoque:", error);
    res.status(500).json({ error: "Erro ao buscar alertas" });
  }
};

// Alertas de todas as lojas ativas (sem as de teste) numa consulta só: o
// Dashboard fazia uma requisição por loja
export const alertasEstoqueTodasLojas = async (req, res) => {
  try {
    const estoques = await EstoqueLoja.findAll({
      where: { ativo: true },
      include: [
        incluirAlerta[0],
        { ...incluirAlerta[1], where: { ativo: true, teste: false }, required: true },
      ],
    });
    res.json(montarAlertasEstoque(estoques));
  } catch (error) {
    console.error("Erro ao buscar alertas de estoque das lojas:", error);
    res.status(500).json({ error: "Erro ao buscar alertas" });
  }
};
