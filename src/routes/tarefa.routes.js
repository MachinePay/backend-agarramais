import express from "express";
import tarefaController from "../controllers/tarefaController.js";
import { autenticar, autorizarRole, registrarLog } from "../middlewares/auth.js";

const router = express.Router();
const admin = [autenticar, autorizarRole("ADMIN")];

// Qualquer usuário: as próprias tarefas (o admin vê todas)
router.get("/", autenticar, tarefaController.listar);
router.get("/opcoes", ...admin, tarefaController.opcoes);
router.post("/", ...admin, registrarLog("TAREFA_CRIAR", "Tarefa"), tarefaController.criar);
router.post("/repeticoes/:id/parar", ...admin, registrarLog("TAREFA_PARAR_REPETICAO", "TarefaRepeticao"), tarefaController.pararRepeticao);
router.put("/:id", ...admin, registrarLog("TAREFA_EDITAR", "Tarefa"), tarefaController.editar);
router.patch("/:id/mover", ...admin, registrarLog("TAREFA_MOVER", "Tarefa"), tarefaController.mover);
router.post("/:id/aceitar", autenticar, tarefaController.aceitar);
router.post("/:id/recusar", autenticar, tarefaController.recusar);
router.post("/:id/feito", autenticar, tarefaController.feito);
router.post("/:id/reabrir", ...admin, tarefaController.reabrir);
router.post("/:id/cancelar", ...admin, registrarLog("TAREFA_CANCELAR", "Tarefa"), tarefaController.cancelar);
router.delete("/:id", ...admin, registrarLog("TAREFA_APAGAR", "Tarefa"), tarefaController.excluir);

export default router;
