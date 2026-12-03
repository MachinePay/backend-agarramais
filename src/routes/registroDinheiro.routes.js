import express from "express";
import registroDinheiroController from "../controllers/registroDinheiroController.js";
import { autenticar, autorizarRole } from "../middlewares/auth.js";
const router = express.Router();

// Quem pode registrar/corrigir dinheiro (mesmos cargos que veem a página
// Registrar Dinheiro no frontend).
const podeGerenciarDinheiro = autorizarRole("ADMIN", "MACHINEPAY");

router.get(
  "/machine-pay",
  autenticar,
  registroDinheiroController.consultarMachinePay,
);

router.get(
  "/machine-pay-total",
  autenticar,
  registroDinheiroController.consultarMachinePayTotal,
);

// POST /registro-dinheiro (registra e dispara o fechamento na Machine
// Pay/CompactPay: só com login ou com a chave da IA Central)
router.post("/", autenticar, registroDinheiroController.criar);

// GET /registro-dinheiro
router.get("/", autenticar, registroDinheiroController.listar);

// PUT /registro-dinheiro/:id (corrige valores e observações)
router.put(
  "/:id",
  autenticar,
  podeGerenciarDinheiro,
  registroDinheiroController.atualizar,
);

// DELETE /registro-dinheiro/:id (apaga o registro e os gastos lançados junto;
// só admin)
router.delete(
  "/:id",
  autenticar,
  autorizarRole("ADMIN"),
  registroDinheiroController.excluir,
);

export default router;
