import express from "express";
import {
  listarEstoqueLoja,
  atualizarEstoqueLoja,
  atualizarVariosEstoques,
  deletarEstoqueLoja,
  alertasEstoqueLoja,
  alertasEstoqueTodasLojas,
  criarOuAtualizarProdutoEstoque,
} from "../controllers/estoqueLojaController.js";
import { analisarEstoqueLoja } from "../controllers/estoqueAnaliseController.js";
// Edição manual do estoque é da gestão (admin e operador chefe); entrada/saída
// vai por /movimentacao-estoque-loja, que qualquer um da operação pode lançar.
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";
import { ROLES_GESTAO } from "../constants/roles.js";

const router = express.Router();

// Debug middleware - registra todas as requisições para esta rota
router.use((req, res, next) => {
  console.log("🔍 [estoqueLoja.routes] Requisição recebida:", {
    method: req.method,
    url: req.url,
    params: req.params,
    body: req.body,
  });
  next();
});

// IMPORTANTE: Rotas específicas DEVEM vir ANTES de rotas com parâmetros dinâmicos
// Caso contrário, Express pode confundir 'alertas' ou 'varios' com um produtoId

// Rotas GET específicas primeiro
router.get("/alertas", autenticar, alertasEstoqueTodasLojas);
router.get("/:lojaId/alertas", autenticar, alertasEstoqueLoja);
router.get("/:lojaId/analise", autenticar, analisarEstoqueLoja);
router.get("/:lojaId", autenticar, listarEstoqueLoja);

// Rotas POST específicas
router.post(
  "/:lojaId/varios",
  autenticar,
  autorizarRole(...ROLES_GESTAO),
  registrarLog("ATUALIZAR_VARIOS_ESTOQUES", "EstoqueLoja"),
  atualizarVariosEstoques
);

router.post(
  "/:lojaId",
  autenticar,
  autorizarRole(...ROLES_GESTAO),
  registrarLog("CRIAR_ATUALIZAR_ESTOQUE", "EstoqueLoja"),
  criarOuAtualizarProdutoEstoque
);

// Rotas PUT específicas
router.put(
  "/:lojaId/varios",
  autenticar,
  autorizarRole(...ROLES_GESTAO),
  registrarLog("ATUALIZAR_VARIOS_ESTOQUES", "EstoqueLoja"),
  atualizarVariosEstoques
);

router.put(
  "/:lojaId/:produtoId",
  autenticar,
  autorizarRole(...ROLES_GESTAO),
  registrarLog("ATUALIZAR_ESTOQUE_LOJA", "EstoqueLoja"),
  atualizarEstoqueLoja
);

// Rota DELETE por último
router.delete(
  "/:lojaId/:produtoId",
  autenticar,
  autorizarRole(...ROLES_GESTAO),
  registrarLog("DELETAR_ESTOQUE_LOJA", "EstoqueLoja"),
  deletarEstoqueLoja
);

export default router;
