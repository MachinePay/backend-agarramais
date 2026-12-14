import express from "express";
import pontoController from "../controllers/pontoController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

const router = express.Router();

// Funcionário (perfil GIRAKIDS)
router.get("/meu", autenticar, pontoController.meu);
router.post("/batidas", autenticar, pontoController.bater);

// Administrador
const admin = [autenticar, autorizarRole("ADMIN")];
router.get("/admin/agora", ...admin, pontoController.agora);
router.get("/admin/mes", ...admin, pontoController.mes);
router.get("/admin/funcionarios/:id", ...admin, pontoController.funcionario);
router.post("/admin/batidas", ...admin, registrarLog("PONTO_LANCAR_BATIDA", "RegistroPonto"), pontoController.adicionarBatida);
router.put("/admin/batidas/:id", ...admin, registrarLog("PONTO_CORRIGIR_BATIDA", "RegistroPonto"), pontoController.corrigirBatida);
router.delete("/admin/batidas/:id", ...admin, registrarLog("PONTO_REMOVER_BATIDA", "RegistroPonto"), pontoController.removerBatida);
router.get("/admin/pagamento", ...admin, pontoController.pagamento);
router.put("/admin/pagamento", ...admin, registrarLog("PONTO_PAGAMENTO_PADRAO", "ConfigPonto"), pontoController.salvarPagamento);
router.put("/admin/funcionarios/:id", ...admin, registrarLog("PONTO_EDITAR_FUNCIONARIO", "Usuario"), pontoController.salvarFuncionario);
router.get("/admin/feriados", ...admin, pontoController.listarFeriados);
router.post("/admin/feriados", ...admin, pontoController.salvarFeriado);
router.delete("/admin/feriados/:id", ...admin, pontoController.removerFeriado);
router.get("/admin/ferias", ...admin, pontoController.listarFerias);
router.post("/admin/ferias", ...admin, registrarLog("PONTO_LANCAR_FERIAS", "FeriasPonto"), pontoController.salvarFerias);
router.post("/admin/ferias/ja-usadas", ...admin, registrarLog("PONTO_FERIAS_JA_USADAS", "FeriasPonto"), pontoController.marcarFeriasJaUsadas);
router.post("/admin/ferias/recesso", ...admin, registrarLog("PONTO_LANCAR_RECESSO", "FeriasPonto"), pontoController.lancarRecesso);
router.delete("/admin/ferias/recesso/:recessoId", ...admin, registrarLog("PONTO_REMOVER_RECESSO", "FeriasPonto"), pontoController.removerRecesso);
router.delete("/admin/ferias/:id", ...admin, registrarLog("PONTO_REMOVER_FERIAS", "FeriasPonto"), pontoController.removerFerias);
router.get("/admin/locais", ...admin, pontoController.listarLocais);
router.get("/admin/resolver-link", ...admin, pontoController.resolverLinkMapa);
router.post("/admin/locais", ...admin, pontoController.salvarLocal);
router.put("/admin/locais/:id", ...admin, pontoController.salvarLocal);
router.delete("/admin/locais/:id", ...admin, pontoController.desativarLocal);

export default router;
